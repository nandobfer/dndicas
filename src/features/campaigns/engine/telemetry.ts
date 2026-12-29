import type { Capability, EngineKind } from "@/features/vtt-engine/contracts"

export type Usage = Readonly<{
    /** Gestos de régua ou trajetória iniciados. */
    started: number
    /** Encerrados com uma medida. */
    finished: number
    /** Interrompidos, abandonados ou soltos no mesmo ponto. */
    cancelled: number
}>
export type EngineUsageReport = Readonly<Record<EngineKind, Usage> & {
    /** Vezes em que o Rust não carregou ou parou de responder. */
    failures: number
    /** Vezes em que o Rust já respondia e a mesa voltou ao clássico. */
    fallbacks: number
}>
const none: Usage = { started: 0, finished: 0, cancelled: 0 }
const empty: EngineUsageReport = { classic: none, rust: none, failures: 0, fallbacks: 0 }

/**
 * Contagem do `engine.grid` (DND-190). Um gesto conta uma vez, com qualquer número de pontos, pelo motor que o abriu: a falha
 * recuperada no meio é um retorno ao clássico, e a medição segue bem-sucedida.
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
    begin(kind: EngineKind) {
        this.end(false)
        this.open = kind
        this.count(kind, "started")
    }
    end(done: boolean) {
        const kind = this.open
        this.open = undefined
        if (kind) this.count(kind, done ? "finished" : "cancelled")
    }
    readonly failure = ({ fallback }: { capabilities: Capability[]; fallback: boolean }) =>
        this.set({ ...this.state, failures: this.state.failures + 1, fallbacks: this.state.fallbacks + Number(fallback) })
    /** Zera a contagem. O gesto em curso sai dela. */
    readonly clear = () => {
        this.open = undefined
        this.set(empty)
    }
}
