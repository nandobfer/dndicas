import { beforeEach, describe, expect, it, vi } from "vitest"

const m = vi.hoisted(() => ({ session: {} as Record<string, unknown>, streamAi: vi.fn() }))
vi.mock("@/lib/ai/stream", () => ({ streamAi: m.streamAi }))
vi.mock("@/lib/db/models/Opex", () => ({
    OpexSession: {
        findById: () => ({ lean: async () => ({ ...m.session }) }),
        updateOne: async (_filter: unknown, { $set }: { $set: object }) => void Object.assign(m.session, $set),
    },
}))
vi.mock("@/features/opex-agent/server/sessions", () => ({ publishSessionUpdated: vi.fn() }))

import { OPEX_DEFAULT_TITLE } from "@/features/opex-agent/constants"
import { DEFAULT_OPEX_AGENT_SETTINGS } from "@/features/opex-agent/schemas"
import { refreshSessionTitle } from "@/features/opex-agent/server/titler"

const [A, B] = ["a".repeat(24), "b".repeat(24)]
const settings = { ...DEFAULT_OPEX_AGENT_SETTINGS, main: { ...DEFAULT_OPEX_AGENT_SETTINGS.main, provider: "openai" as const, model: "teste" } }
const answer = (event: object) => m.streamAi.mockImplementationOnce(async function* () { yield event })
const turn = (userText: string, campaignId: string | null) => refreshSessionTitle("s", settings, { userText, assistantText: "", tools: [], campaignId }, null)
const prompt = () => m.streamAi.mock.lastCall![0].prompt as string

beforeEach(() => {
    m.streamAi.mockReset()
    m.session = { _id: "s", title: OPEX_DEFAULT_TITLE, summary: "", titleSource: "auto", journalRefs: null }
})

describe("título de reserva entre campanhas", () => {
    it.each([["outra campanha", B], ["fora de campanha", null]])("a primeira geração falha na campanha A; em %s, o título feito da pergunta não vai ao modelo", async (_where, next) => {
        answer({ type: "error", message: "fora do ar" })
        await turn("Strahd é o pai de Ireena", A)
        expect(m.session).toMatchObject({ title: "Strahd é o pai de Ireena", summaryCampaigns: [A] })
        answer({ type: "delta", text: JSON.stringify({ title: "Regras", summary: "Dúvida de regra." }) })
        await turn("Como funciona descanso?", next)
        expect(prompt()).not.toMatch(/Strahd|Ireena/)
        expect(m.session).toMatchObject({ title: "Regras", summaryCampaigns: next ? [next] : [] })
    })
    it("na mesma campanha, o título de reserva continua valendo como ponto de partida", async () => {
        answer({ type: "error", message: "fora do ar" })
        await turn("Strahd é o pai de Ireena", A)
        answer({ type: "delta", text: "" })
        await turn("E depois?", A)
        expect(prompt()).toContain("Strahd é o pai de Ireena")
    })
})

describe("título e resumo sem origem registrada (gravados antes de a sessão guardar as campanhas)", () => {
    const old = { title: "Strahd é o pai de Ireena", summary: "Ireena se esconde na cripta." }
    it.each([["numa campanha", B], ["fora de campanha", null]])("%s, não vão ao modelo; refeitos, voltam a valer", async (_where, campaignId) => {
        Object.assign(m.session, old)
        answer({ type: "error", message: "fora do ar" })
        await turn("Como funciona descanso?", campaignId)
        expect(prompt()).not.toMatch(/Strahd|Ireena|cripta/)
        // A geração falhou: a origem continua desconhecida.
        answer({ type: "delta", text: JSON.stringify({ title: "Descanso", summary: "Dúvida de regra." }) })
        await turn("E o longo?", campaignId)
        expect(prompt()).not.toMatch(/Strahd|Ireena|cripta/)
        answer({ type: "delta", text: "" })
        await turn("E depois?", campaignId)
        expect(prompt()).toContain("Título atual: Descanso")
    })
    it("fontes conhecidas de uma campanha não provam que o título veio só dela", async () => {
        Object.assign(m.session, old, { journalRefs: { campaigns: [B] } })
        answer({ type: "delta", text: "" })
        await turn("Quem mora aqui?", B)
        expect(prompt()).not.toMatch(/Strahd|Ireena|cripta/)
    })
    it("na conversa de visitante, que nunca esteve em campanha, continuam valendo", async () => {
        Object.assign(m.session, { title: "Magias de fogo", anonymousId: "v" })
        answer({ type: "delta", text: "" })
        await turn("E de gelo?", null)
        expect(prompt()).toContain("Magias de fogo")
    })
    it("o título escrito pela pessoa numa campanha não vai ao modelo em outra nem muda", async () => {
        Object.assign(m.session, { title: "Strahd é o pai de Ireena", titleSource: "manual", summaryCampaigns: [A] })
        for (const text of ["Como funciona descanso?", "E o longo?"]) {
            answer({ type: "delta", text: JSON.stringify({ title: "Descanso", summary: "Regra." }) })
            await turn(text, B)
            expect(prompt()).not.toMatch(/Strahd|Ireena/)
        }
        expect(m.session).toMatchObject({ title: "Strahd é o pai de Ireena", summary: "Regra." })
    })
})
