import { describe, expect, it } from "vitest"
import { createStepCostMeter } from "@/lib/ai/step-cost"

/** Custo dos loops próprios (DND-79): soma custo e cobrança dos passos e leva a chave que respondeu ao consumo. */
describe("createStepCostMeter", () => {
    const prepared = (costs: Record<string, { costUsd: number | null; billing: { source: string | null; allowanceUsd: number | null; listCostUsd: number | null } | null } | null>) => ({
        apiKeyId: "key_1",
        takeStepCost: (meta: unknown) => costs[String(meta)] ?? null,
    })

    it("soma custo e cobrança e devolve a chave", () => {
        const meter = createStepCostMeter(prepared({ a: { costUsd: 0.1, billing: { source: "go", allowanceUsd: 0.2, listCostUsd: 0.3 } }, b: { costUsd: 0.05, billing: { source: "go", allowanceUsd: 0.1, listCostUsd: null } } }))
        meter.add("a")
        meter.add("b")
        meter.add("sem-custo")
        const consumption = meter.consumption()
        expect(consumption.costUsd).toBeCloseTo(0.15, 10)
        expect(consumption.billing?.allowanceUsd).toBeCloseTo(0.3, 10)
        expect(consumption.apiKeyId).toBe("key_1")
    })

    it("sem custo informado, custo e cobrança ficam null (nunca 0)", () => {
        const meter = createStepCostMeter({ takeStepCost: () => null })
        meter.add(undefined)
        expect(meter.consumption()).toEqual({ costUsd: null, billing: null, apiKeyId: null })
    })
})
