import { createHash, randomUUID } from "node:crypto"
import { dimensions, limits, operations, type Dimension } from "@/features/campaigns/engine/diagnostic-catalog"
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

type Batch = { id: string; from: number; body: string; bytes: number; amount: number }
type Outcome = "accepted" | "lost" | "stop" | { retryAfter: number }

export class EpicDiagnostics {
    private series = new SeriesSet()
    private hour = new Set<string>()
    private from = Date.now()
    private batch = randomUUID() as string
    private received = 0
    private discarded = { invalid: 0, limit: 0, expired: 0, transport: 0 }
    private queue: Batch[] = []
    private sequence = 0
    private readonly emitter = randomUUID()
    private sending?: Promise<void>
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
    /** Soma as séries de um lote já validado. Devolve o envio que as levará. */
    accept(all: readonly Series[]): string {
        this.turn()
        for (const each of all) {
            const amount = amountOf(each)
            this.received += amount
            const added = this.series.add(each, (key) => {
                if (this.series.size >= MAX_SERIES || (!this.hour.has(key) && this.hour.size >= MAX_HOUR_SERIES)) return false
                this.hour.add(key)
                return true
            })
            if (!added) this.discarded.limit += amount
        }
        return this.batch
    }
    /** Chegou um lote fora do esquema. Quantas medições havia nele não dá para saber. */
    refuse() {
        this.received++
        this.discarded.invalid++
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
        this.retryAt = 0
        await this.sending
        await this.flush()
    }

    /** Coleta desligada: nada fica guardado para depois. */
    private rest() {
        this.series.take()
        this.queue = []
        this.received = 0
        this.discarded = { invalid: 0, limit: 0, expired: 0, transport: 0 }
        this.from = Date.now()
    }
    /** Fecha as janelas vencidas. Antes de somar também, para nada depois da hora cheia entrar na janela anterior. */
    private turn() {
        const now = Date.now()
        // O processo ficou suspenso: não houve coleta nesse tempo.
        if (now - this.from > HOUR_MS) {
            this.cut(this.from + WINDOW_MS)
            this.from = now
        }
        while (now >= this.hourEnd() || now - this.from >= (this.series.size ? ACTIVE_MS : QUIET_MS)) this.cut(now)
    }
    private hourEnd() {
        return (Math.floor(this.from / HOUR_MS) + 1) * HOUR_MS
    }
    private cut(now: number) {
        const { from } = this,
            hourEnd = this.hourEnd(),
            to = Math.min(now, hourEnd, from + WINDOW_MS)
        if (to <= from) return
        const all = this.series.take(),
            body = this.compose(all, from, to),
            batch = { id: this.batch, from, body, bytes: Buffer.byteLength(body), amount: amountsOf(all) }
        this.queue.push(batch)
        this.batch = randomUUID()
        this.received = 0
        this.discarded = { invalid: 0, limit: 0, expired: 0, transport: 0 }
        this.from = to
        if (to === hourEnd) this.hour.clear()
        const heavy = () => this.queue.length > MAX_BATCHES || this.queue.reduce((sum, { bytes }) => sum + bytes, 0) > MAX_BYTES
        // O primeiro pode estar no ar.
        while (this.queue.length > 1 && heavy()) this.lose(this.queue[this.sending ? 1 : 0])
    }
    private compose(all: readonly Series[], from: number, to: number) {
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
            batch: this.batch,
            emitter: this.emitter,
            sequence: ++this.sequence,
            window: { from: new Date(from).toISOString(), to: new Date(to).toISOString() },
            collection: { received: this.received, discarded: this.discarded, sampling: telemetry.settings().sampleRate },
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
        this.discarded.transport += batch.amount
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
            const outcome = await this.post(batch)
            if (!this.queue.includes(batch)) continue
            if (typeof outcome === "object") {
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
