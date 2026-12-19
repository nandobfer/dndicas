import { it, expect } from "vitest"
import { groupDice } from "@/features/campaigns/dice/composition"
import { intent } from "@/features/campaigns/dice/schema"
import { DICE_TYPES } from "@/features/dice-roller/types"
const roll = {
    operation: crypto.randomUUID(),
    terms: groupDice(["d20"]),
    mode: "advantage",
    modifierParts: [
        { label: "Força", value: 3 },
        { label: "Frio", value: -3 },
    ],
}
it("agrupa os sete tipos e mantém parcelas de soma nula", () => {
    expect(intent.parse(roll)).toEqual(roll)
    const terms = groupDice([...DICE_TYPES, "d6"])
    expect(terms).toHaveLength(7)
    expect(intent.parse({ ...roll, terms, mode: "normal" }).terms).toContainEqual({ dice: "d6", quantity: 2 })
})
it.each([
    { author: "p" },
    { result: {} },
    { override: {} },
    { total: 3 },
    { mode: "disadvantage", terms: groupDice(["d20", "d6"]) },
    { terms: groupDice(["d20", "d20"]) },
    { terms: [] },
    { modifierParts: [{ label: "X", value: -101 }] },
    { modifierParts: [{ label: "X", value: 1, color: "manual" }] },
])("recusa %j", (patch) => expect(intent.safeParse({ ...roll, ...patch }).success).toBe(false))
it.each([0, -1, 1.5, 21])("recusa quantidade %i", (quantity) =>
    expect(intent.safeParse({ ...roll, mode: "normal", terms: [{ dice: "d6", quantity }] }).success).toBe(false),
)
