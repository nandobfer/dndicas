import type { DiceType, DiceRollMode } from "@/features/dice-roller/types"
export type Unit = { id: string; die: DiceType }
export function physicalUnits(units: Unit[], mode: DiceRollMode) {
    return units.map((unit) => ({ ...unit, pair: unit.die === "d100" || (unit.die === "d20" && mode !== "normal" && units.length === 1) }))
}
