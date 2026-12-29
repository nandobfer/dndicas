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
        if (capabilities.every((c) => c === "collision")) return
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
const untouched: CheckedReport = { compared: 0, diverged: 0, failures: 0, fallbacks: 0 }
/**
 * Conferências e falhas de um recurso que é comparado com o clássico (colisão, DND-191, e luz, DND-195), à parte da régua e também só
 * neste aparelho. O desfecho oficial de cada soltura já é contado no servidor em `table.move`.
 */
export class CheckedUsage {
    private state = untouched
    private readonly listeners = new Set<() => void>()
    constructor(private readonly capability: Capability) {}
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
    }
    readonly failure = ({ capabilities, fallback }: { capabilities: Capability[]; fallback: boolean }) => {
        if (!capabilities.includes(this.capability)) return
        this.set({ ...this.state, failures: this.state.failures + 1, fallbacks: this.state.fallbacks + Number(fallback) })
    }
    readonly clear = () => this.set(untouched)
}
