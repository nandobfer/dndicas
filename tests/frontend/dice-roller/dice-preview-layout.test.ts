import { it, expect } from "vitest"
import { physicalUnits } from "@/features/campaigns/dice/preview"
import { previewLayout } from "@/features/dice-roller/visual/preview-layout"
it.each([360, 460, 1366])("encaixa vinte pares percentuais em %i", (w) => {
    const units = physicalUnits(
        Array.from({ length: 20 }, (_, i) => ({ id: String(i), die: "d100" })),
        "normal",
    )
    const models = previewLayout(units, w, 220).flatMap((g) => g.models)
    expect(new Set(models.map((m) => m.key)).size).toBe(40)
    for (const m of models) {
        expect(Math.min(m.x, w - m.x, m.y, 220 - m.y)).toBeGreaterThanOrEqual(m.size / 2)
    }
})
it.each(["advantage", "disadvantage"] as const)("mantém uma unidade com dois d20: %s", (mode) => {
    const layout = previewLayout(physicalUnits([{ id: "a", die: "d20" }], mode), 400, 250)
    expect(layout).toHaveLength(1)
    expect(layout[0].models.map((m) => m.type)).toEqual(["d20", "d20"])
})
