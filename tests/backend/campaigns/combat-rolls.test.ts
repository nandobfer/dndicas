import { it, expect } from "vitest"
import { compose, damage } from "@/features/campaigns/combat/rolls"
import type { Linked } from "@/features/campaigns/combat/schema"
it("lê somente fórmulas de dano inequívocas e dados ricos", () => {
    expect(damage('<p><span data-type="dice-value" data-qty="2" data-faces="6" data-bonus="-3"></span> cortante</p>')).toEqual({
        terms: [{ dice: "d6", quantity: 2 }],
        modifier: -3,
    })
    expect(damage("1d8 + 1d6 - 2")?.terms).toHaveLength(2)
    expect(damage("5 perfurante")).toEqual({ terms: [], modifier: 5 })
    expect(damage("1d6 + 2 de dano perfurante")).toEqual({ terms: [{ dice: "d6", quantity: 1 }], modifier: 2 })
    expect(damage("1d6 + 2 de dano perfurante ou 5")).toBeNull()
    expect(damage("1d8 + 3 concussão + 2d10 elétrico")).toEqual({
        terms: [{ dice: "d8", quantity: 1 }, { dice: "d10", quantity: 2 }], modifier: 3,
    })
    expect(damage("5 perfurante + 2 de dano de fogo")).toEqual({ terms: [], modifier: 7 })
    for (const text of ["1d8 concussão ou 2d10 elétrico", "1d8 concussão + 2d10 elétrico se molhado", "1d8 metros + 2d10 elétrico"])
        expect(damage(text)).toBeNull()
    for (const text of ["3 metros", "2d6 ou 1d8", "2d6 + 4 se a 3 metros", "<script>1d8</script>", "1d7", "41d4"])
        expect(damage(text)).toBeNull()
})
it("usa especialização, salvaguarda, iniciativa manual, magia e bônus negativo", () => {
    const source = {
        sheet: {
            level: 5,
            wisdom: 16,
            dexterity: 10,
            skills: { Percepção: { proficient: true, expertise: true } },
            savingThrows: { wisdom: true },
            initiativeOverride: 0,
            spellAttackBonusOverride: -2,
        },
        attacks: [{ _id: "a", attackBonus: "-3" }],
    } as unknown as Parameters<typeof compose>[1]
    const roll = (roll: Linked["roll"], choice: string) =>
        compose({ operation: crypto.randomUUID(), key: "x", revision: 1, mode: "normal", roll, choice }, source)?.formula.modifierParts.map(
            (p) => p.value,
        )
    expect(roll("skill", "Percepção")).toEqual([3, 6])
    expect(roll("save", "wisdom")).toEqual([3, 3])
    expect(roll("initiative", "")).toEqual([])
    expect(roll("ability", "wisdom")).toEqual([3])
    expect(roll("magic", "")).toEqual([-2])
    expect(roll("attack", "a")).toEqual([-3])
})
