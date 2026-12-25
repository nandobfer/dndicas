import { describe, expect, it, vi } from "vitest"

const docs = vi.hoisted(() => ({ list: [] as { feature: string; settings: unknown }[] }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/db/models/Ai", () => ({ AiFeatureSetting: { find: () => ({ select: () => ({ lean: async () => docs.list }) }) } }))

import { aiConsumptionOriginLabel } from "@/features/ai/origins"
import { customProviderUsages } from "@/features/ai/server/custom-provider-usages"

/** O Redator de termos (DND-79) grava consumo e configuração com a chave do agente, `legal-terms-interviewer`. */
describe("Redator de termos no consumo e nos usos de provedor customizado", () => {
    it("a origem do consumo tem rótulo legível", () => {
        expect(aiConsumptionOriginLabel("legal-terms-interviewer")).toBe("Redator de termos")
    })

    it("a revisão de paredes por IA (DND-162) aparece com nome próprio no consumo", () => {
        expect(aiConsumptionOriginLabel("campaign-battlemap-walls")).toBe("Battlemaps — Revisão de paredes")
    })

    it("o uso de um provedor customizado aponta para a aba do Redator", async () => {
        docs.list = [{ feature: "legal-terms-interviewer", settings: { main: { provider: "custom-meu" } } }, { feature: "maddox", settings: { main: { provider: "gemini" } } }]
        await expect(customProviderUsages("custom-meu")).resolves.toEqual([{ label: "Redator de termos", href: "/integracoes/ia?aba=redator-de-termos" }])
    })
})
