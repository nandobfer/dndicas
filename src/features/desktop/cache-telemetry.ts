import { Sample, type Stats } from "@/features/vtt-engine/diagnostics"

/** Um por leitura, contado ao terminar: o acerto e a consulta dele entram juntos na taxa. */
export const mapOutcomes = ["hit", "miss", "refused", "failed", "cancelled"] as const
export type MapOutcome = (typeof mapOutcomes)[number]
/** O que o cache não conseguiu fazer. A abertura seguiu pela rede. */
export const cacheFaults = ["find", "read", "write", "forget"] as const
export type CacheFault = (typeof cacheFaults)[number]
export type NativeStop = "failure" | "divergence"
type Size = "small" | "medium" | "large"
/** Pares medidos antes de decidir entre os motores, e quantos dos últimos contam. */
const ENOUGH = 8
const KEPT = 64

export type DesktopUsageReport = {
    outcomes: Record<MapOutcome, number>
    faults: Record<CacheFault, number>
    /** Consultas que poderiam reaproveitar o cache, inclusive as que falharam. Recusadas e canceladas ficam de fora. */
    eligible: number
    /** Acertos sobre `eligible`. `null` sem nenhuma. */
    rate: number | null
    received: number
    reused: number
    reads: Stats | null
    engine: {
        /** Nativo e WASM nas mesmas contas. Do pedido à resposta conferida, com a comunicação. */
        native: Stats | null
        /** Só a conta, dentro do aplicativo, nesses mesmos pares. */
        compute: Stats | null
        wasm: Stats | null
        /** Toda resposta nativa, com ou sem par: não serve para comparar. */
        answers: Stats | null
        used: number
        late: number
        failed: number
        different: number
        stopped: NativeStop | null
    }
    /** Medições que não puderam ser contadas. */
    lost: number
}
const zeros = <K extends string>(names: readonly K[]) => Object.fromEntries(names.map((name) => [name, 0])) as Record<K, number>
const sizeOf = (pixels: number): Size => (pixels < 8_000_000 ? "small" : pixels < 32_000_000 ? "medium" : "large")
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]

/** Medições do cache e do motor nativo (`desktop.cache`), só nesta página: a cota de séries está cheia. Nada diz de quem é um mapa. */
export class DesktopUsage {
    private readonly outcomes = zeros(mapOutcomes)
    private readonly faults = zeros(cacheFaults)
    private eligible = 0
    private received = 0
    private reused = 0
    private readonly reads = new Sample()
    private readonly answers = new Sample()
    private readonly native = new Sample()
    private readonly compute = new Sample()
    private readonly wasm = new Sample()
    private readonly pairs: Record<Size, { native: number; wasm: number }[]> = { small: [], medium: [], large: [] }
    private readonly counts = { used: 0, late: 0, failed: 0, different: 0 }
    private stopped: NativeStop | null = null
    private lost = 0
    private report?: DesktopUsageReport
    private readonly listeners = new Set<() => void>()

    readonly subscribe = (notify: () => void) => {
        this.listeners.add(notify)
        return () => void this.listeners.delete(notify)
    }
    readonly snapshot = (): DesktopUsageReport => (this.report ??= this.build())
    private build(): DesktopUsageReport {
        const { eligible } = this
        return {
            outcomes: { ...this.outcomes },
            faults: { ...this.faults },
            eligible,
            rate: eligible ? this.outcomes.hit / eligible : null,
            received: this.received,
            reused: this.reused,
            reads: this.reads.stats(),
            engine: { native: this.native.stats(), compute: this.compute.stats(), wasm: this.wasm.stats(), answers: this.answers.stats(), ...this.counts, stopped: this.stopped },
            lost: this.lost,
        }
    }
    /** Medir não pode interromper a mesa. */
    private count(run: () => void) {
        try {
            run()
            this.report = undefined
            this.listeners.forEach((notify) => notify())
        } catch {
            this.lost++
        }
    }
    finished(outcome: MapOutcome, eligible: boolean) {
        this.count(() => {
            this.outcomes[outcome]++
            if (eligible && outcome !== "cancelled") this.eligible++
        })
    }
    fault(fault: CacheFault) {
        this.count(() => this.faults[fault]++)
    }
    downloaded(bytes: number) {
        this.count(() => (this.received += bytes))
    }
    recovered(bytes: number, ms: number) {
        this.count(() => {
            this.reused += bytes
            this.reads.add(ms)
        })
    }
    planned(totalMs: number) {
        this.count(() => this.answers.add(totalMs))
    }
    engine(event: keyof DesktopUsage["counts"]) {
        this.count(() => this.counts[event]++)
    }
    /** A mesma conta pelos dois motores. */
    compared(pixels: number, { native, compute, wasm }: { native: number; compute: number; wasm: number }) {
        this.count(() => {
            this.native.add(native)
            this.compute.add(compute)
            this.wasm.add(wasm)
            const pairs = this.pairs[sizeOf(pixels)]
            pairs.push({ native, wasm })
            if (pairs.length > KEPT) pairs.shift()
        })
    }
    stop(reason: NativeStop) {
        this.count(() => (this.stopped ??= reason))
    }
    get halted() {
        return this.stopped !== null
    }
    /** O nativo, com a comunicação, custou menos em mapas deste porte. Sem medições suficientes, não. */
    worth(pixels: number) {
        const pairs = this.pairs[sizeOf(pixels)]
        return !this.halted && pairs.length >= ENOUGH && median(pairs.map((pair) => pair.native)) < median(pairs.map((pair) => pair.wasm))
    }
}
export const desktopUsage = new DesktopUsage()
