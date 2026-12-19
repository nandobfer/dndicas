import { it, expect } from "vitest"
import { adjust } from "@/features/campaigns/combat/rules"
it.each([
    [-1, 15, 2],
    [-7, 11, 0],
    [-100, 0, 0],
    [40, 25, 3],
])("aplica %i aos PV oficiais", (delta, hp, temp) => {
    const life = { hpMax: 25, hpCurrent: 15, hpTemp: 3 }
    expect(adjust(life, delta)).toBe(true)
    expect(life).toMatchObject({ hpCurrent: hp, hpTemp: temp })
})
it("recusa máximo ausente", () => expect(adjust({}, -7)).toBe(false))
it("não presume vida cheia quando faltam PV atuais", () => expect(adjust({ hpMax: 25, hpCurrent: null }, -7)).toBe(false))
