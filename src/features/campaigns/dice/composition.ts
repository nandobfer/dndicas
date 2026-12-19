import type { DiceTerm, DiceType } from "@/features/dice-roller/types"

export const MAX_DICE = 20
export const MAX_PARTS = 12
export const singleD20 = (terms: DiceTerm[]) => terms.length === 1 && terms[0].dice === "d20" && terms[0].quantity === 1
export function groupDice(dice: DiceType[]): DiceTerm[] {
    const counts = new Map<DiceType, number>()
    for (const die of dice) counts.set(die, (counts.get(die) ?? 0) + 1)
    return Array.from(counts, ([dice, quantity]) => ({ dice, quantity }))
}
