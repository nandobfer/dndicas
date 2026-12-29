import type { EngineKind } from "@/features/vtt-engine/contracts"
import { Feed, Sample, type Stats } from "@/features/vtt-engine/diagnostics"

/**
 * Como um resultado oficial apareceu. `animated`: 3D até o fim. `none`: sem dados a animar. `preference`: qualidade Baixa ou movimento
 * reduzido. `capacity`: faltou lugar, memória ou fluidez. `failure`: o 3D não concluiu. `interrupted`: o palco saiu antes.
 */
export const diceOutcomes = ["animated", "none", "preference", "capacity", "failure", "interrupted"] as const
export type DiceOutcome = (typeof diceOutcomes)[number]
/** Quadros mínimos de cada lado para estimar o custo dos dados. */
export const DICE_MIN_SAMPLE = 20

/** Tempo do pedido ao fim de quadros comparáveis, com e sem dados rolando. */
class Pair {
    readonly rolling = new Sample()
    readonly still = new Sample()
    report() {
        const rolling = this.rolling.stats(),
            still = this.still.stats(),
            enough = !!rolling && !!still && Math.min(rolling.count, still.count) >= DICE_MIN_SAMPLE
        return { rolling, still, /** Diferença das medianas. `null`: amostra insuficiente. */ extra: enough ? rolling.median - still.median : null }
    }
}
export type DiceCost = { rolling: Stats | null; still: Stats | null; extra: number | null }
/** `full`: quadros refeitos inteiros. `partial`: os que aproveitaram o anterior. */
type Costs<T> = Record<EngineKind, Record<"full" | "partial", T>>
export type DiceReport = {
    eligible: number
    outcomes: Record<DiceOutcome, number>
    groups: number
    dice: number
    peakGroups: number
    peakDice: number
    reductions: number
    recoveries: number
    /** Registros perdidos por falha da própria contagem. */
    lost: number
    frames: Costs<DiceCost>
}

const pairs = (): Costs<Pair> => ({ classic: { full: new Pair(), partial: new Pair() }, rust: { full: new Pair(), partial: new Pair() } })
const blank = () => ({
    eligible: 0,
    outcomes: Object.fromEntries(diceOutcomes.map((outcome) => [outcome, 0])) as Record<DiceOutcome, number>,
    peakGroups: 0,
    peakDice: 0,
    reductions: 0,
    recoveries: 0,
    lost: 0,
})

/**
 * Contagem do `engine.dice` (DND-205), só neste aparelho: a cota de séries está cheia (`tests/backend/telemetry/budget.test.ts`). Guarda
 * só números agregados, sem resultado, pessoa ou identificador. Uma falha aqui nunca chega à rolagem.
 */
export class DiceUsage {
    private data = blank()
    private frames = pairs()
    private now = { groups: 0, dice: 0 }
    private readonly feed = new Feed((): DiceReport => {
        const costs = (kind: EngineKind) => ({ full: this.frames[kind].full.report(), partial: this.frames[kind].partial.report() })
        return { ...this.data, outcomes: { ...this.data.outcomes }, ...this.now, frames: { classic: costs("classic"), rust: costs("rust") } }
    })
    readonly snapshot = this.feed.snapshot
    readonly subscribe = this.feed.subscribe

    private safely(run: () => void) {
        try {
            run()
            this.feed.changed()
        } catch {
            this.data.lost++
        }
    }
    /** Um resultado entrou no palco. Devolve a conclusão, que vale uma vez e só para a amostra em que ele entrou. */
    begin() {
        const { data } = this
        let open = true
        this.safely(() => data.eligible++)
        return (outcome: DiceOutcome) => {
            if (!open || data !== this.data) return
            open = false
            this.safely(() => data.outcomes[outcome]++)
        }
    }
    staged(groups: number, dice: number) {
        this.safely(() => {
            this.now = { groups, dice }
            this.data.peakGroups = Math.max(this.data.peakGroups, groups)
            this.data.peakDice = Math.max(this.data.peakDice, dice)
        })
    }
    adapted(how: "reduced" | "recovered") {
        this.safely(() => this.data[how === "reduced" ? "reductions" : "recoveries"]++)
    }
    scene() {
        this.safely(() => (this.frames = pairs()))
    }
    frame(kind: EngineKind, full: boolean, rolling: boolean, waited: number) {
        this.safely(() => {
            if (!(waited >= 0 && waited < Infinity)) throw Error("Medida inválida")
            this.frames[kind][full ? "full" : "partial"][rolling ? "rolling" : "still"].add(waited)
        })
    }
    readonly clear = () => {
        this.data = { ...blank(), peakGroups: this.now.groups, peakDice: this.now.dice }
        this.frames = pairs()
        this.feed.changed(true)
    }
}
