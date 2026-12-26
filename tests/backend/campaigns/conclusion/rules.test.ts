import { describe, expect, it } from "vitest"
import { fromMasterNotes, hiddenSources, mergeProposals, readingByPlayer, suggestedAudience } from "@/features/campaigns/conclusion/rules"
import { conclusionPublishSchema, conclusionWriteSchema } from "@/features/campaigns/conclusion/schema"
import type { ConclusionSourceDto } from "@/features/campaigns/conclusion/types"

const [BIA, CAIO] = ["a".repeat(24), "b".repeat(24)]
const players = [{ id: BIA, name: "Bia" }, { id: CAIO, name: "Caio" }]
const lia = { kind: "character" as const, id: "c".repeat(24) }
const row = (over: object = {}) => ({ _id: "1", section: "consequence" as const, subject: null, title: "T", body: "B", origin: "ai" as const, status: "draft" as const, edited: false, ...over })
const source = (id: string, readers: ConclusionSourceDto["readers"]): ConclusionSourceDto => ({ kind: readers ? "entry" : "play", id, label: id, quote: "q", readers })

describe("nova rodada de sugestões", () => {
    it("troca só a sugestão intocada; o que é do mestre guarda o lugar, e o descartado não volta igual", () => {
        const existing = [
            row({ _id: "intocada" }),
            row({ _id: "corrigida", title: "Corrigida", edited: true }),
            row({ _id: "epílogo", section: "epilogue", subject: lia, origin: "master" }),
            row({ _id: "descartada", title: "Fora", status: "discarded" }),
            row({ _id: "resumo", section: "summary", status: "discarded", title: "Velho" }),
        ]
        const proposed = [row({ title: "Nova" }), row({ title: "Nova" }), row({ title: "Fora" }), row({ section: "epilogue", subject: lia }), row({ section: "summary", title: "Resumo novo" }), row({ section: "summary", title: "Outro resumo" })]
        const { remove, add } = mergeProposals(existing, proposed)
        expect(remove).toEqual(["intocada"])
        expect(add.map((item) => item.title)).toEqual(["Nova", "Resumo novo"])
    })
})

describe("quem lê", () => {
    it("o epílogo é sugerido ao jogador do personagem, e a ninguém quando ele saiu; o resto, ao grupo", () => {
        const epilogue = (memberId: string | null) => ({ section: "epilogue" as const, subject: { ...lia, name: "Lia", memberId } })
        expect(suggestedAudience(epilogue(BIA), players)).toEqual({ mode: "members", memberIds: [BIA] })
        expect(suggestedAudience(epilogue(null), players)).toBeNull()
        expect(suggestedAudience(epilogue("d".repeat(24)), players)).toBeNull()
        expect(suggestedAudience({ section: "summary", subject: null }, players)).toEqual({ mode: "party", memberIds: [] })
        expect(suggestedAudience({ section: "summary", subject: null }, [])).toBeNull()
    })

    it("a confirmação separa por pessoa e aponta a origem que ela ainda não lê", () => {
        const item = { id: "1", title: "Epílogo", sources: [source("aberta", { mode: "party", memberIds: [] }), source("de Bia", { mode: "members", memberIds: [BIA] }), source("segredo", { mode: "master", memberIds: [] }), source("resumo", null)] }
        const all = { item, audience: { mode: "party" as const, memberIds: [] } }
        const hers = { item: { ...item, id: "2" }, audience: { mode: "members" as const, memberIds: [BIA] } }
        expect(readingByPlayer([all, hers], players).map(({ player, plans }) => [player.name, plans.map((plan) => plan.item.id)])).toEqual([["Bia", ["1", "2"]], ["Caio", ["1"]]])
        expect(readingByPlayer([hers], players).map(({ player }) => player.name)).toEqual(["Bia"])
        expect(hiddenSources(all, players).map(({ source: { id }, players }) => [id, players])).toEqual([["de Bia", ["Caio"]], ["segredo", ["Bia", "Caio"]]])
        expect(hiddenSources(hers, players).map(({ source: { id } }) => id)).toEqual(["segredo"])
        expect(fromMasterNotes(item)).toBe(true)
        expect(fromMasterNotes({ sources: item.sources.slice(0, 2) })).toBe(false)
    })

    it("não publica para ninguém nem para o próprio mestre, e o epílogo exige um personagem", () => {
        const publish = (audience: object) => conclusionPublishSchema.safeParse({ items: [{ id: "11111111-1111-4111-8111-111111111111", revision: 1, audience }] }).success
        expect([publish({ mode: "members", memberIds: [] }), publish({ mode: "master" }), publish({ mode: "party" })]).toEqual([false, false, true])
        const write = (section: string, subject: object | null) => conclusionWriteSchema.safeParse({ section, subject, title: "T", body: "B" }).success
        expect([write("epilogue", null), write("epilogue", lia), write("npc", lia), write("summary", lia), write("summary", null)]).toEqual([false, true, false, false, true])
    })
})
