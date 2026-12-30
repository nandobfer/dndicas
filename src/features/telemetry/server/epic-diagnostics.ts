import { randomUUID } from "node:crypto"
import { limits, operations, type Dimension } from "@/features/campaigns/engine/diagnostic-catalog"
import { AGE_MS, hourOf, type Interval, type Receipt } from "@/features/campaigns/engine/diagnostic-contract"
import { logger } from "@/lib/logger"
import { amountsOf, amountOf, SeriesSet, type Series } from "../series"
import { detailEnabled } from "./detail"
import { diagnosticTarget, type DiagnosticTarget } from "./diagnostic-target"
import { confirms, productionContract, testContract, type Contract } from "./production-diagnostics-contract"
import { telemetry } from "./telemetry"

/**
 * Envio dos agregados ao Opex: `opex.test-telemetry` v1 no ambiente de teste do épico (DND-207 e OPE-293) e `opex.production-telemetry` v1 em
 * produção (DND-208 e OPE-294). A soma, a fila e as janelas são as mesmas; o destino e o que cada recusa significa mudam. Cada processo tem no
 * máximo um emissor, o do ambiente dele.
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
/** Corpo que o Opex aceita. */
const MAX_BODY = 256 * 1024
/** Taxas de amostragem recentes: uma página aberta antes da mudança ainda envia com a dela. */
const RATES = 4
/** Desfechos lembrados para a página saber dos próprios dados. */
const REMEMBERED = 60

/** `last`: a coleta foi desligada com ele no ar. Religar não dá outra tentativa. */
type Batch = { id: string; from: number; body: string; bytes: number; amount: number; last?: boolean }
/** Séries que sairão juntas em um envio. */
type Pile = { id: string; from: number; /** Parte das aberturas da mesa que estas medições representam. */ sampling: number; series: SeriesSet; received: number; discarded: { invalid: number; limit: number; expired: number; transport: number } }
const pile = (from: number, sampling = telemetry.settings().sampleRate): Pile => ({ id: randomUUID(), from, sampling, series: new SeriesSet(), received: 0, discarded: { invalid: 0, limit: 0, expired: 0, transport: 0 } })
type Outcome = "accepted" | "lost" | "stop" | { retryAfter: number; pending?: boolean }
/** Último impedimento, para quem administra. */
export type DiagnosticIssue = "credential" | "contract" | "pending" | "offline" | "refused"

export class EpicDiagnostics {
    private open = pile(Date.now())
    /** O que não cabe na janela aberta: a hora anterior, depois da virada, e a amostragem anterior, depois da mudança. */
    private readonly late = new Map<string, Pile & { to: number; since: number }>()
    private rates: number[] = []
    private readonly contract: Contract
    /** Séries de cada hora, para o teto do contrato. */
    private readonly hours = new Map<number, Set<string>>()
    private queue: Batch[] = []
    private sequence = 0
    private readonly emitter = randomUUID()
    private sending?: Promise<void>
    /** Já saiu, e o desfecho ainda não é conhecido. */
    private flying?: Batch
    private failures = 0
    /** A última tentativa falhou. A espera pela comprovação do deploy não é falha. */
    private failing = false
    private issue: DiagnosticIssue | null = null
    private confirmedAt: number | null = null
    private retryAt = 0
    private stopped = false
    private period: number | null = null
    private lastPeriod = 0
    private readonly confirmed: string[] = []
    private readonly lost: string[] = []

    constructor(private readonly target: DiagnosticTarget) {
        this.contract = target.kind === "production" ? productionContract(target.commit) : testContract
        this.observe()
    }

    get enabled() {
        const { enabled, sampleRate } = telemetry.settings()
        return !this.stopped && enabled && sampleRate > 0 && (this.target.kind === "test" || detailEnabled())
    }
    /** Anota se a coleta está ligada. Chamado a cada mudança da configuração, para nenhuma pausa passar sem abrir outro período. */
    observe() {
        if (!this.enabled) {
            this.period = null
            this.rest()
        } else this.period ??= this.lastPeriod = Math.max(Date.now(), this.lastPeriod + 1)
        return this.period !== null
    }
    status() {
        this.observe()
        return { enabled: this.enabled, period: this.period, rates: [...new Set([...this.rates, telemetry.settings().sampleRate])], publication: this.target.publication, available: !this.failing, confirmed: [...this.confirmed], lost: [...this.lost] }
    }
    /** Para o teste da integração: sem endereço, credencial nem identificador de lote. */
    diagnosis() {
        return { stopped: this.stopped, issue: this.issue, waiting: this.queue.length, confirmedAt: this.confirmedAt }
    }
    /**
     * Soma as séries de um lote já validado na hora em que foram observadas. `sampling`: a taxa com que a página foi sorteada. Devolve quantas
     * entraram e o envio que as levará.
     */
    accept(all: readonly Series[], window: Interval, sampling: number): Receipt {
        this.turn()
        const now = Date.now(),
            total = amountsOf(all)
        if (now - window.from > AGE_MS || !this.rates.includes(sampling)) {
            this.outdated(total)
            return { batch: null, accepted: 0, discarded: total }
        }
        const hour = hourOf(Math.min(window.from, now)),
            target = hour < hourOf(this.open.from) || sampling !== this.open.sampling ? this.aside(window, now, sampling) : this.open,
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
    /** Medições desta implantação que não podem mais entrar. */
    private outdated(amount: number) {
        this.open.received += amount
        this.open.discarded.expired += amount
    }
    tick() {
        if (!this.observe()) return
        this.turn()
        void this.flush()
    }
    /** Fecha a janela e tenta entregar tudo antes de o processo sair: depois da troca de versão, o Opex recusa o que é desta. */
    async close() {
        if (!this.enabled) return
        this.turn()
        this.cut(Date.now())
        for (const key of this.late.keys()) this.cutLate(key)
        this.retryAt = 0
        await this.sending
        await this.flush()
    }

    /** Coleta desligada: nada fica guardado para depois, e quem enviou fica sabendo. O envio no ar termina, sem nova tentativa. */
    private rest() {
        const { flying } = this
        for (const batch of this.queue) if (batch !== flying) this.remember(this.lost, batch.id)
        for (const each of [...this.late.values(), this.open]) if (each.series.size) this.remember(this.lost, each.id)
        if (flying) flying.last = true
        this.queue = flying ? [flying] : []
        this.late.clear()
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
        this.sampled(now)
        while (now >= this.hourEnd() || now - this.open.from >= (this.open.series.size ? ACTIVE_MS : QUIET_MS)) this.cut(now)
        for (const [key, { since }] of this.late) if (now - since >= ACTIVE_MS) this.cutLate(key)
    }
    /** Com outra taxa de amostragem começa outra janela: nenhuma medição sai declarada com uma fração que não é a dela. */
    private sampled(now: number) {
        const { sampleRate } = telemetry.settings()
        if (this.rates.at(-1) !== sampleRate) this.rates = [...this.rates.filter((rate) => rate !== sampleRate), sampleRate].slice(-RATES)
        if (this.open.sampling === sampleRate) return
        if (this.open.series.size) this.cut(Math.max(now, this.open.from + 1))
        this.open.sampling = sampleRate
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
    private aside({ from, to }: Interval, now: number, sampling: number) {
        from = Math.min(from, now)
        // Com um instante só, a janela ainda precisa de duração.
        to = Math.max(Math.min(to, now), from + 1)
        const key = `${hourOf(from)}|${sampling}`,
            known = this.late.get(key)
        if (known && Math.max(known.to, to) - Math.min(known.from, from) > WINDOW_MS) this.cutLate(key)
        const own = this.late.get(key) ?? { ...pile(from, sampling), to, since: now }
        own.from = Math.min(own.from, from)
        own.to = Math.max(own.to, to)
        this.late.set(key, own)
        return own
    }
    private cutLate(key: string) {
        const late = this.late.get(key)
        this.late.delete(key)
        if (late) this.seal(late, late.to)
    }
    private seal(sealed: Pile, to: number) {
        const all = sealed.series.take(),
            body = this.compose(sealed, all, to),
            bytes = Buffer.byteLength(body),
            amount = amountsOf(all)
        if (bytes > MAX_BODY) {
            this.open.discarded.limit += amount
            return this.remember(this.lost, sealed.id)
        }
        this.queue.push({ id: sealed.id, from: sealed.from, body, bytes, amount })
        const heavy = () => this.queue.length > MAX_BATCHES || this.queue.reduce((sum, { bytes }) => sum + bytes, 0) > MAX_BYTES
        // O primeiro pode estar no ar.
        while (this.queue.length > 1 && heavy()) this.lose(this.queue[this.sending ? 1 : 0])
    }
    private compose({ id: batch, from, sampling, received, discarded }: Pile, all: readonly Series[], to: number) {
        const used = new Set<string>(),
            named = new Set<Dimension>()
        const measurements = all.map(({ operation, metric, dimensions: by, ...value }) => {
            const { parent, metrics } = operations.get(operation)!,
                { unit } = metrics[metric]
            used.add(operation)
            if (parent) used.add(parent)
            for (const name of Object.keys(by)) named.add(name as Dimension)
            return { operation, metric, unit, dimensions: by, ...value, ...(value.kind === "distribution" ? { limits: limits[unit as keyof typeof limits] } : {}) }
        })
        return JSON.stringify({
            ...this.contract.head,
            batch,
            emitter: this.emitter,
            sequence: ++this.sequence,
            window: { from: new Date(from).toISOString(), to: new Date(to).toISOString() },
            collection: { received, discarded, sampling },
            dimensions: this.contract.declare([...named]),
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
                this.failing = !outcome.pending
                this.issue = outcome.pending ? "pending" : "offline"
                if (batch.last) this.lose(batch)
                const wait = WAITS[Math.min(this.failures++, WAITS.length - 1)]
                this.retryAt = Date.now() + Math.max(wait * (0.8 + Math.random() * 0.4), outcome.retryAfter)
                return
            }
            this.failures = 0
            this.failing = false
            if (outcome === "stop") {
                this.stopped = true
                return this.rest()
            }
            if (outcome === "accepted") {
                this.queue.shift()
                this.issue = null
                this.confirmedAt = Date.now()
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
                answer = (await response.json().catch(() => null)) as { code?: unknown } | null
            if (response.ok) return confirms(answer, id) ? "accepted" : later
            const code = typeof answer?.code === "string" && /^[A-Z_]{1,40}$/.test(answer.code) ? answer.code : null,
                verdict = this.contract.judge(status, code)
            if (verdict === "retry" || verdict === "pending") {
                const seconds = Number(response.headers.get("retry-after"))
                return { retryAfter: Number.isFinite(seconds) ? Math.min(Math.max(seconds, 0) * 1000, HOUR_MS) : 0, pending: verdict === "pending" }
            }
            logger.warn({ status, code, environment: this.target.kind }, "[telemetria] O Opex recusou os agregados do motor da mesa")
            this.issue = verdict === "stop" ? "credential" : code === "UNSUPPORTED_VERSION" ? "contract" : "refused"
            return verdict
        } catch {
            return later
        }
    }
}

const runtime = globalThis as typeof globalThis & { __dndicasEpicDiagnostics?: EpicDiagnostics | null }
/** Um por processo: a instrumentação e as rotas do Next dividem o mesmo. */
export function epicDiagnostics(): EpicDiagnostics | null {
    if (runtime.__dndicasEpicDiagnostics === undefined) {
        const target = diagnosticTarget()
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
