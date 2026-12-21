import { describe, expect, it } from "vitest"
import { discardLines, revertedSettings } from "@/features/campaigns/barriers/discard"
import { emptyGraph, type Graph } from "@/features/campaigns/barriers/schema"

// DND-117: o resumo do descarte compara o valor efetivo antes de formatar.
const withAmbient = (intensity: number, rest: Partial<NonNullable<Graph["ambient"]>> = {}): Graph => ({
    ...emptyGraph(),
    ambient: { level: "dark", shared: false, color: "#000000", intensity, ...rest },
})

describe("revertedSettings", () => {
    it("lista intensidade 0,004 descartada para 0, que arredondada coincidiria", () => {
        const settings = revertedSettings(withAmbient(0.004), withAmbient(0))
        expect(settings).toEqual([{ label: "Intensidade da luz", from: "0,4%", to: "0%" }])
        expect(discardLines({ walls: 0, doors: 0, published: { walls: 0, doors: 0 }, history: 0, settings })).toContain(
            "Intensidade da luz volta de 0,4% para 0%.",
        )
    })
    it("diferença minúscula continua distinguível", () => {
        const [s] = revertedSettings(withAmbient(1e-20), withAmbient(0))
        expect(s.label).toBe("Intensidade da luz")
        expect(s.from).not.toBe(s.to)
    })
    it("valores iguais e campos ausentes equivalentes a falso não aparecem", () => {
        expect(revertedSettings(withAmbient(0.5, { manualFog: false }), withAmbient(0.5))).toEqual([])
        expect(revertedSettings(emptyGraph(), emptyGraph())).toEqual([])
    })
})
