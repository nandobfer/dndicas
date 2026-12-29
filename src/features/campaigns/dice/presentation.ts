import { expandVisualResult, physicalDice } from "@/features/dice-roller/dice-box-notation"
import type { mountSharedSurface } from "@/features/dice-roller/visual/shared-surface"
import type { DiceEffects, DiceLevel } from "../engine/dice-effects"
import type { DiceOutcome, DiceUsage } from "../engine/dice-telemetry"
import type { Roll } from "./schema"

export type Numeric = "preference" | "capacity"
type Surface = Pick<ReturnType<typeof mountSharedSurface>, "roll" | "remove" | "rest" | "conclude" | "dispose">

/** O caminho de cada resultado oficial no palco, da chegada à revelação do total. Cada um conclui uma vez, por onde for. */
export class DicePresentation {
    /** Ainda sem o total à mostra. */
    private readonly open = new Map<string, (outcome: DiceOutcome) => void>()
    private concluding?: Numeric

    constructor(
        private readonly surface: Surface,
        private readonly effects: DiceEffects,
        private readonly usage: DiceUsage | undefined,
        private readonly reveal: (rollId: string) => void,
    ) {}

    /** `numeric`: por que o teto é numérico, quando é. Devolve o nível com que este resultado aparece. */
    play({ result, author }: Roll, dwellMs: number, ceiling: DiceLevel, numeric: Numeric): DiceLevel {
        const id = result.rollId,
            dice = physicalDice(expandVisualResult(result)).length
        this.open.set(id, this.usage?.begin() ?? (() => {}))
        if (!dice || ceiling === "numeric") {
            this.finish(id, dice ? numeric : "none")
            return "numeric"
        }
        const { level, evict } = this.effects.admit(id, dice, ceiling)
        for (const other of evict) this.surface.remove(other)
        if (level === "numeric") this.finish(id, "capacity")
        else this.surface.roll(result, { color: author.primaryColor, dwellMs, ...(level === "economic" ? { economic: true } : {}) })
        return level
    }
    /** O palco terminou com este resultado. Sem `faces`, o 3D não chegou ao fim. */
    settled(id: string, faces?: number[]) {
        if (faces) this.effects.settled(id)
        else this.effects.removed(id)
        this.finish(id, faces ? "animated" : (this.concluding ?? "failure"))
    }
    private finish(id: string, outcome: DiceOutcome) {
        const end = this.open.get(id)
        if (!end) return
        this.open.delete(id)
        end(outcome)
        this.reveal(id)
    }
    /** O 3D deixou de valer: o que estava no ar mostra o total agora, sem recomeçar. */
    conclude(why: Numeric) {
        this.concluding = why
        try {
            this.surface.conclude()
        } finally {
            this.concluding = undefined
        }
    }
    dispose() {
        for (const [id, end] of this.open) {
            this.effects.removed(id)
            end("interrupted")
        }
        this.open.clear()
        this.surface.dispose()
    }
}
