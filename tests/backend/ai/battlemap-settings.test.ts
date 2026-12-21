import { it, expect } from "vitest"
import { battlemapSettings, storedBattlemapSettings, defaults } from "@/features/ai/battlemaps"
it("mantém planta e análise independentes; exige modelo ao habilitar", () => {
    expect(battlemapSettings.parse(defaults)).toEqual(defaults)
    for (const k of ["plan", "vision"] as const)
        expect(battlemapSettings.safeParse({ ...defaults, [k]: { ...defaults[k], enabled: true } }).success).toBe(false)
    const plan = { ...defaults.plan, enabled: true, provider: "openai", model: "gpt" }
    expect(battlemapSettings.parse({ ...defaults, plan })).toMatchObject({ plan: { enabled: true }, vision: { enabled: false } })
})
it("a gravação recusa os antigos limites internos", () => {
    for (const extra of [{ campaign: 20 }, { user: 20 }, { campaign: 0, user: 0 }])
        expect(battlemapSettings.safeParse({ ...defaults, ...extra }).success).toBe(false)
})
it.each([0, 20, 10000])("a leitura legada com cota %i preserva modelos e instruções", (limit) => {
    const plan = { ...defaults.plan, enabled: true, provider: "openai", model: "gpt", instructions: "Plantas de masmorra" },
        vision = { ...defaults.vision, instructions: "Ignore a grade" }
    const r = storedBattlemapSettings.safeParse({ plan, vision, campaign: limit, user: limit })
    expect(r.success).toBe(true)
    expect(r.data).toEqual({ plan, vision })
})
