import { createHash, randomUUID } from "node:crypto"
import { dimensions, limits, operations, type Dimension } from "@/features/campaigns/engine/diagnostic-catalog"
import { AGE_MS, hourOf, type Interval, type Receipt } from "@/features/campaigns/engine/diagnostic-contract"
import { deployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"
import { amountsOf, amountOf, SeriesSet, type Series } from "../series"
import { telemetry } from "./telemetry"

/**
 * Envio dos agregados ao Opex pelo contrato `opex.test-telemetry` v1 (DND-207 e OPE-293), só do ambiente de teste do épico. O Opex entrega
 * endereço e credencial no `.env` de cada publicação e sabe por eles de que versão são os dados: o corpo não declara nada disso.
 */
const HOUR_MS = 3_600_000
const TICK_MS = 5_000
/** Janela com dados e sem dados. O contrato pede um sinal a cada 5 minutos, mesmo vazio. */
const ACTIVE_MS = 60_000
const QUIET_MS = 4 * 60_000
const WINDOW_MS = 5 * 60_000
const MAX_SERIES = 200
const MAX_HOUR_SERIES = 500
const MAX_BATCHES = 60
const MAX_BYTES = 5 * 1024 * 1024
const EXPIRES_MS = 24 * HOUR_MS
const WAITS = [5_000, 15_000, 60_000, 300_000]
const TIMEOUT_MS = 10_000
/** Desfechos lembrados para a página saber dos próprios dados. */
const REMEMBERED = 60

export type EpicTarget = { url: string; token: string; publication: string }

/** Destino desta publicação. `null` fora do ambiente de teste do épico: o marcador comum de prévia não basta. */
export function epicTarget(env: Record<string, string | undefined> = process.env): EpicTarget | null {
    const { OPEX_TELEMETRY_URL: url, OPEX_TELEMETRY_TOKEN: token, OPEX_TELEMETRY_VERSION: version } = env
    try {
        if (deployment("hocuspocus", env).label !== "Prévia" || version !== "1" || !url || !token) return null
        const published = /^(mt_pub_[\w-]+)\.[\w-]+$/.exec(token)?.[1],
            { protocol, username, password } = new URL(url)
        if (!published || protocol !== "https:" || username || password) return null
        return { url, token, publication: createHash("sha256").update(published).digest("hex").slice(0, 16) }
    } catch {
        return null
    }
}

/** `last`: a coleta foi desligada com ele no ar. Religar não dá outra tentativa. */
type Batch = { id: string; from: number; body: string; bytes: number; amount: number; last?: boolean }
/** Séries que sairão juntas em um envio. */
type Pile = { id: string; from: number; series: SeriesSet; received: number; discarded: { invalid: number; limit: number; expired: number; transport: number } }
const pile = (from: number): Pile => ({ id: randomUUID(), from, series: new SeriesSet(), received: 0, discarded: { invalid: 0, limit: 0, expired: 0, transport: 0 } })
type Outcome = "accepted" | "lost" | "stop" | { retryAfter: number }

export class EpicDiagnostics {
    private open = pile(Date.now())
    /** O que foi observado na hora anterior e chegou depois da virada. */
    private late?: Pile & { to: number; since: number }
    /** Séries de cada hora, para o teto do contrato. */
    private readonly hours = new Map<number, Set<string>>()
    private queue: Batch[] = []
    private sequence = 0
    private readonly emitter = randomUUID()
    private sending?: Promise<void>
    /** Já saiu, e o desfecho ainda não é conhecido. */
    private flying?: Batch
    private failures = 0
    private retryAt = 0
    private stopped = false
    private readonly confirmed: string[] = []
    private readonly lost: string[] = []

    constructor(private readonly target: EpicTarget) {}

    get enabled() {
        const { enabled, sampleRate } = telemetry.settings()
        return !this.stopped && enabled && sampleRate > 0
    }
    status() {
        return { enabled: this.enabled, publication: this.target.publication, available: !this.failures, confirmed: [...this.confirmed], lost: [...this.lost] }
    }
    /** Soma as séries de um lote já validado na hora em que foram observadas. Devolve quantas entraram e o envio que as levará. */
    accept(all: readonly Series[], window: Interval): Receipt {
        this.turn()
        const now = Date.now(),
            total = amountsOf(all)
        if (now - window.from > AGE_MS) {
            this.open.received += total
            this.open.discarded.expired += total
            return { batch: null, accepted: 0, discarded: total }
        }
        const hour = hourOf(Math.min(window.from, now)),
            target = hour < hourOf(this.open.from) ? this.past(window, now) : this.open,
            known = this.hours.get(hour) ?? new Set<string>()
        this.hours.set(hour, known)
        let discarded = 0
        for (const each of all) {
            const added = target.series.add(each, (key) => {
                if (target.series.size >= MAX_SERIES || (!known.has(key) && known.size >= MAX_HOUR_SERIES)) return false
                known.add(key)
                return true
            })
            if (!added) discarded += amountOf(each)
        }
        target.received += total
        target.discarded.limit += discarded
        const accepted = total - discarded
        return { batch: accepted ? target.id : null, accepted, discarded }
    }
    /** Chegou um lote fora do esquema. Quantas medições havia nele não dá para saber. */
    refuse() {
        this.open.received++
        this.open.discarded.invalid++
    }
    tick() {
        if (!this.enabled) return this.rest()
        this.turn()
        void this.flush()
    }
    /** Fecha a janela e tenta entregar tudo antes de o processo sair: depois da troca de versão, o Opex recusa o que é desta. */
    async close() {
        if (!this.enabled) return
        this.cut(Date.now())
        this.cutLate()
        this.retryAt = 0
        await this.sending
        await this.flush()
    }

    /** Coleta desligada: nada fica guardado para depois, e quem enviou fica sabendo. O envio no ar termina, sem nova tentativa. */
    private rest() {
        const { flying } = this
        for (const batch of this.queue) if (batch !== flying) this.remember(this.lost, batch.id)
        for (const each of [this.late, this.open]) if (each?.series.size) this.remember(this.lost, each.id)
        if (flying) flying.last = true
        this.queue = flying ? [flying] : []
        this.late = undefined
        this.open = pile(Date.now())
    }
    /** Fecha as janelas vencidas. Antes de somar também, para nada depois da hora cheia entrar na janela anterior. */
    private turn() {
        const now = Date.now()
        // O processo ficou suspenso: não houve coleta nesse tempo.
        if (now - this.open.from > HOUR_MS) {
            this.cut(this.open.from + WINDOW_MS)
            this.open.from = now
        }
        while (now >= this.hourEnd() || now - this.open.from >= (this.open.series.size ? ACTIVE_MS : QUIET_MS)) this.cut(now)
        if (this.late && now - this.late.since >= ACTIVE_MS) this.cutLate()
    }
    private hourEnd() {
        return (hourOf(this.open.from) + 1) * HOUR_MS
    }
    private cut(now: number) {
        const { open } = this,
            to = Math.min(now, this.hourEnd(), open.from + WINDOW_MS)
        if (to <= open.from) return
        this.open = pile(to)
        this.seal(open, to)
        // A hora anterior ainda pode receber atrasados.
        for (const hour of this.hours.keys()) if (hour < hourOf(to) - 1) this.hours.delete(hour)
    }
    private past({ from, to }: Interval, now: number) {
        // Com um instante só, a janela ainda precisa de duração.
        to = Math.max(to, from + 1)
        const { late } = this
        if (late && (hourOf(late.from) !== hourOf(from) || Math.max(late.to, to) - Math.min(late.from, from) > WINDOW_MS)) this.cutLate()
        this.late ??= { ...pile(from), to, since: now }
        this.late.from = Math.min(this.late.from, from)
        this.late.to = Math.max(this.late.to, to)
        return this.late
    }
    private cutLate() {
        const { late } = this
        this.late = undefined
        if (late) this.seal(late, late.to)
    }
    private seal(sealed: Pile, to: number) {
        const all = sealed.series.take(),
            body = this.compose(sealed, all, to)
        this.queue.push({ id: sealed.id, from: sealed.from, body, bytes: Buffer.byteLength(body), amount: amountsOf(all) })
        const heavy = () => this.queue.length > MAX_BATCHES || this.queue.reduce((sum, { bytes }) => sum + bytes, 0) > MAX_BYTES
        // O primeiro pode estar no ar.
        while (this.queue.length > 1 && heavy()) this.lose(this.queue[this.sending ? 1 : 0])
    }
    private compose({ id: batch, from, received, discarded }: Pile, all: readonly Series[], to: number) {
        const used = new Set<string>(),
            named = new Set<string>()
        const measurements = all.map(({ operation, metric, dimensions: by, ...value }) => {
            const { parent, metrics } = operations.get(operation)!,
                { unit } = metrics[metric]
            used.add(operation)
            if (parent) used.add(parent)
            for (const name of Object.keys(by)) named.add(name)
            return { operation, metric, unit, dimensions: by, ...value, ...(value.kind === "distribution" ? { limits: limits[unit as keyof typeof limits] } : {}) }
        })
        return JSON.stringify({
            schema: "opex.test-telemetry",
            version: 1,
            batch,
            emitter: this.emitter,
            sequence: ++this.sequence,
            window: { from: new Date(from).toISOString(), to: new Date(to).toISOString() },
            collection: { received, discarded, sampling: telemetry.settings().sampleRate },
            dimensions: [...named].map((id) => ({ id, label: dimensions[id as Dimension].label, comparable: dimensions[id as Dimension].comparable })),
            operations: [...used].map((id) => ({ id, feature: "campaigns", label: operations.get(id)!.label, parent: operations.get(id)!.parent })),
            measurements,
        })
    }
    private remember(list: string[], id: string) {
        list.push(id)
        if (list.length > REMEMBERED) list.shift()
    }
    private lose(batch: Batch) {
        this.queue = this.queue.filter((each) => each !== batch)
        this.open.discarded.transport += batch.amount
        this.remember(this.lost, batch.id)
    }
    /** Um envio por vez, na ordem. */
    private flush() {
        return (this.sending ??= this.deliver().finally(() => (this.sending = undefined)))
    }
    private async deliver() {
        while (this.enabled && this.queue.length && Date.now() >= this.retryAt) {
            const [batch] = this.queue
            if (Date.now() - batch.from > EXPIRES_MS) {
                this.lose(batch)
                continue
            }
            this.flying = batch
            const outcome = await this.post(batch)
            this.flying = undefined
            if (typeof outcome === "object" && !this.enabled) return this.rest()
            if (typeof outcome === "object") {
                if (batch.last) this.lose(batch)
                const wait = WAITS[Math.min(this.failures++, WAITS.length - 1)]
                this.retryAt = Date.now() + Math.max(wait * (0.8 + Math.random() * 0.4), outcome.retryAfter)
                return
            }
            this.failures = 0
            if (outcome === "stop") {
                this.stopped = true
                return this.rest()
            }
            if (outcome === "accepted") {
                this.queue.shift()
                this.remember(this.confirmed, batch.id)
            } else this.lose(batch)
        }
    }
    private async post({ id, body }: Batch): Promise<Outcome> {
        const later = { retryAfter: 0 }
        try {
            const response = await fetch(this.target.url, {
                    method: "POST",
                    headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.target.token}` },
                    body,
                    redirect: "error",
                    cache: "no-store",
                    signal: AbortSignal.timeout(TIMEOUT_MS),
                }),
                { status } = response,
                answer = (await response.json().catch(() => null)) as { success?: boolean; code?: unknown; data?: { batch?: unknown } } | null
            // Só a resposta do próprio Opex sobre este envio vale como confirmação.
            if (response.ok) return answer?.success === true && answer.data?.batch === id ? "accepted" : later
            if (status === 429 || status >= 500 || (status === 409 && answer?.code === "PUBLICATION_PENDING")) {
                const seconds = Number(response.headers.get("retry-after"))
                return { retryAfter: Number.isFinite(seconds) ? Math.min(Math.max(seconds, 0) * 1000, HOUR_MS) : 0 }
            }
            const code = typeof answer?.code === "string" && /^[A-Z_]{1,40}$/.test(answer.code) ? answer.code : null
            logger.warn({ status, code }, "[telemetria] O Opex recusou os agregados do ambiente de teste")
            return [401, 403, 410].includes(status) ? "stop" : "lost"
        } catch {
            return later
        }
    }
}

const runtime = globalThis as typeof globalThis & { __dndicasEpicDiagnostics?: EpicDiagnostics | null }
/** Um por processo: a instrumentação e as rotas do Next dividem o mesmo. */
export function epicDiagnostics(): EpicDiagnostics | null {
    if (runtime.__dndicasEpicDiagnostics === undefined) {
        const target = epicTarget()
        runtime.__dndicasEpicDiagnostics = target && new EpicDiagnostics(target)
    }
    return runtime.__dndicasEpicDiagnostics
}
export function startEpicDiagnostics() {
    const emitter = epicDiagnostics()
    if (!emitter) return
    setInterval(() => emitter.tick(), TICK_MS).unref()
    // O Next encerra o processo por conta própria: aqui só se aproveita o tempo que ele leva.
    for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => void emitter.close())
}
