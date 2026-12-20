import { it, expect } from "vitest"
import { battlemapSettings, defaults } from "@/features/ai/battlemaps"
it("mantém planta e análise independentes; exige modelo ao habilitar", () => {
    expect(battlemapSettings.parse(defaults)).toEqual(defaults)
    for (const k of ["plan", "vision"] as const)
        expect(battlemapSettings.safeParse({ ...defaults, [k]: { ...defaults[k], enabled: true } }).success).toBe(false)
    for (const campaign of [-1, 0.1, 10001]) expect(battlemapSettings.safeParse({ ...defaults, campaign }).success).toBe(false)
})
