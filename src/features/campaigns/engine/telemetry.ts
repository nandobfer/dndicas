import type { Capability, EngineKind } from "@/features/vtt-engine/contracts"

export type Usage = Readonly<{
    /** Gestos de régua ou trajetória iniciados. */
    started: number
    /** Encerrados com uma medida calculada pelo motor que abriu o gesto. */
    finished: number
    /** Encerrados com uma medida, mas calculada pelo clássico: o motor que abriu o gesto falhou no meio. */
    recovered: number
    /** Interrompidos, abandonados ou soltos no mesmo ponto. */
    cancelled: number
}>
export type EngineUsageReport = Readonly<Record<EngineKind, Usage> & {
    /** Vezes em que o Rust não carregou ou parou de responder. */
    failures: number
    /** Vezes em que o Rust já respondia e a mesa voltou ao clássico. */
    fallbacks: number
}>
const none: Usage = { started: 0, finished: 0, recovered: 0, cancelled: 0 }
const empty: EngineUsageReport = { classic: none, rust: none, failures: 0, fallbacks: 0 }

/**
 * Contagem do `engine.grid` (DND-190). Um gesto conta uma vez, com qualquer número de pontos, pelo motor que o abriu. Se
 * a medida final veio de outro, a conclusão entra em `recovered`: segue bem-sucedida, sem passar por conclusão do Rust.
 *
 * Fica só no aparelho: a cota de séries de Campanhas está cheia (`tests/backend/telemetry/budget.test.ts`). Quando houver espaço, é
 * daqui que os contadores saem.
 */
export class EngineUsage {
    private state = empty
    private open?: EngineKind
    private readonly listeners = new Set<() => void>()
    readonly snapshot = () => this.state
    readonly subscribe = (notify: () => void) => {
        this.listeners.add(notify)
        return () => void this.listeners.delete(notify)
    }
    private set(next: EngineUsageReport) {
        this.state = next
        this.listeners.forEach((notify) => notify())
    }
    private count(kind: EngineKind, what: keyof Usage) {
        this.set({ ...this.state, [kind]: { ...this.state[kind], [what]: this.state[kind][what] + 1 } })
    }
    /** Há um gesto contado em curso. */
    get counting() {
        return !!this.open
    }
    begin(kind: EngineKind) {
        this.end()
        this.open = kind
        this.count(kind, "started")
    }
    /** `by`: motor que calculou a medida final. Sem ele, nada foi medido: é cancelamento. */
    end(by?: EngineKind) {
        const kind = this.open
        this.open = undefined
        if (kind) this.count(kind, !by ? "cancelled" : by === kind ? "finished" : "recovered")
    }
    readonly failure = ({ capabilities, fallback }: { capabilities: Capability[]; fallback: boolean }) => {
        if (!capabilities.some((c) => c === "grid" || c === "measurement")) return
        this.set({ ...this.state, failures: this.state.failures + 1, fallbacks: this.state.fallbacks + Number(fallback) })
    }
    /** Zera a contagem. O gesto em curso sai dela. */
    readonly clear = () => {
        this.open = undefined
        this.set(empty)
    }
}

export type CheckedReport = Readonly<{
    /** Consultas do Rust refeitas no clássico para conferir, e quantas deram outra resposta. */
    compared: number
    diverged: number
    failures: number
    fallbacks: number
}>
/** Avisado de cada conferência com o clássico. */
type Checked = (capability: Capability, agreed: boolean) => void
const untouched: CheckedReport = { compared: 0, diverged: 0, failures: 0, fallbacks: 0 }
/**
 * Conferências e falhas de um recurso que é comparado com o clássico (colisão, DND-191, luz, DND-195, e visão, DND-199), à parte da régua e também só
 * neste aparelho. O desfecho oficial de cada soltura já é contado no servidor em `table.move`.
 */
export class CheckedUsage {
    private state = untouched
    private readonly listeners = new Set<() => void>()
    constructor(
        private readonly capability: Capability,
        private readonly checked?: Checked,
    ) {}
    readonly snapshot = () => this.state
    readonly subscribe = (notify: () => void) => {
        this.listeners.add(notify)
        return () => void this.listeners.delete(notify)
    }
    private set(next: CheckedReport) {
        this.state = next
        this.listeners.forEach((notify) => notify())
    }
    compared(agreed: boolean) {
        this.set({ ...this.state, compared: this.state.compared + 1, diverged: this.state.diverged + Number(!agreed) })
        this.checked?.(this.capability, agreed)
    }
    readonly failure = ({ capabilities, fallback }: { capabilities: Capability[]; fallback: boolean }) => {
        if (!capabilities.includes(this.capability)) return
        this.set({ ...this.state, failures: this.state.failures + 1, fallbacks: this.state.fallbacks + Number(fallback) })
    }
    readonly clear = () => this.set(untouched)
}

/** `uncertain`: a sala não respondeu a tempo e a mesa foi relida. `unchanged`: solto onde estava. */
export type MoveOutcome = "confirmed" | "refused" | "uncertain" | "failed" | "cancelled" | "unchanged"
export type MoveCounts = Readonly<Record<"started" | MoveOutcome, number>>
export type MovementReport = Readonly<Record<EngineKind, MoveCounts> & {
    /** Confirmados que começaram no Rust e terminaram no clássico. */
    recovered: number
    /** Solturas que o servidor confirmou em outro lugar. */
    adjusted: number
    /** Respostas do Rust refeitas no clássico para conferir, e quantas saíram diferentes. */
    compared: number
    diverged: number
    failures: number
    fallbacks: number
}>
const still: MoveCounts = { started: 0, confirmed: 0, refused: 0, uncertain: 0, failed: 0, cancelled: 0, unchanged: 0 }
const quiet: MovementReport = { classic: still, rust: still, recovered: 0, adjusted: 0, compared: 0, diverged: 0, failures: 0, fallbacks: 0 }
/**
 * Contagem do `engine.move` (DND-194), só neste aparelho. Um arraste conta uma vez, pelo motor que o abriu, e tem um único desfecho: o
 * comando enviado é a chave, então reenvio e resposta repetida não contam de novo. O resultado oficial continua em `table.move`.
 */
export class MovementUsage {
    constructor(private readonly checked?: Checked) {}
    private state = quiet
    private open?: EngineKind
    private waiting = new WeakMap<object, { kind: EngineKind; by: EngineKind }>()
    private readonly listeners = new Set<() => void>()
    readonly snapshot = () => this.state
    readonly subscribe = (notify: () => void) => {
        this.listeners.add(notify)
        return () => void this.listeners.delete(notify)
    }
    private set(patch: Partial<MovementReport>) {
        this.state = { ...this.state, ...patch }
        this.listeners.forEach((notify) => notify())
    }
    private count(kind: EngineKind, what: keyof MoveCounts, patch: Partial<MovementReport> = {}) {
        const counts: MoveCounts = { ...this.state[kind], [what]: this.state[kind][what] + 1 }
        this.set(kind === "rust" ? { ...patch, rust: counts } : { ...patch, classic: counts })
    }
    begin(kind: EngineKind) {
        this.end("cancelled")
        this.open = kind
        this.count(kind, "started")
    }
    /** Acabou sem enviar nada. Depois de `sent`, não faz nada. */
    end(outcome: "cancelled" | "unchanged") {
        const kind = this.open
        this.open = undefined
        if (kind) this.count(kind, outcome)
    }
    /** O arraste virou este comando. `by`: motor que calculou a soltura. */
    sent(cmd: object, by: EngineKind) {
        if (this.open) this.waiting.set(cmd, { kind: this.open, by })
        this.open = undefined
    }
    /** Desfecho do comando. Só o primeiro vale; comando que não veio de um arraste não conta. */
    readonly settle = (cmd: object, outcome: MoveOutcome, adjusted = false) => {
        const sent = this.waiting.get(cmd)
        if (!sent) return
        this.waiting.delete(cmd)
        const recovered = outcome === "confirmed" && sent.kind !== sent.by
        this.count(sent.kind, outcome, { recovered: this.state.recovered + Number(recovered), adjusted: this.state.adjusted + Number(adjusted) })
    }
    compared(agreed: boolean) {
        this.set({ compared: this.state.compared + 1, diverged: this.state.diverged + Number(!agreed) })
        this.checked?.("movement", agreed)
    }
    readonly failure = ({ capabilities, fallback }: { capabilities: Capability[]; fallback: boolean }) => {
        if (!capabilities.includes("movement")) return
        this.set({ failures: this.state.failures + 1, fallbacks: this.state.fallbacks + Number(fallback) })
    }
    /** Zera a contagem. O arraste em curso e os que esperam resposta saem dela. */
    readonly clear = () => {
        this.open = undefined
        this.waiting = new WeakMap()
        this.set(quiet)
    }
}
