import { describe, expect, it } from "vitest"
import { deepened, keepRows, matchBlocks, mergeBlocks, sameContent } from "@/features/campaigns/session-prep/merge"
import type { PrepContent } from "@/features/campaigns/session-prep/schema"
import { spotlightOf } from "@/features/campaigns/session-prep/spotlight"
import { timingOf, timingWarning } from "@/features/campaigns/session-prep/timing"
import { emptyBlock, independentRoutes, isBlank, type BlockDraft, type PrepBlock } from "@/features/campaigns/session-prep/types"
import { sharedOrigin } from "@/features/campaigns/session-prep/view"

const SESSION = "s1"
const block = (id: string, content: PrepContent, over: Partial<PrepBlock> = {}): PrepBlock => ({ id, sessionId: SESSION, sceneId: "a", order: 0, content, trace: [], alerts: [], edited: false, locked: false, removed: false, suggestion: null, revision: 1, ...over })
const draft = (content: PrepContent, over: Partial<BlockDraft> = {}): BlockDraft => ({ is: null, sceneId: "a", content, trace: [], alerts: [], ...over })
const text = (kind: "aloud" | "development" | "alternative", value: string, title = ""): PrepContent => ({ kind, title, text: value })
const npc = (title: string, objective: string) => ({ ...emptyBlock("npc", title), objective })
const run = (blocks: PrepBlock[], drafts: BlockDraft[]) => {
    let next = 0
    return mergeBlocks(blocks, drafts, () => `new${++next}`, SESSION)
}

describe("preparar de novo", () => {
    it("troca o intocado, sugere ao lado do editado e não mexe no bloqueado nem no removido", () => {
        const out = run(
            [
                block("1", text("aloud", "antigo")),
                block("2", text("development", "do mestre"), { edited: true, order: 1 }),
                block("3", npc("Bela", "fugir"), { locked: true, order: 2 }),
                block("4", npc("Caio", "roubar"), { removed: true, order: 3 }),
            ],
            [draft(text("aloud", "novo")), draft(text("development", "da IA")), draft(npc("Bela", "ficar")), draft(npc("Caio", "voltar"))],
        )
        const by = new Map(out.map((row) => [row.id, row]))
        expect(out).toHaveLength(4)
        expect(by.get("1")!.content).toMatchObject({ text: "novo" })
        expect(by.get("2")).toMatchObject({ content: { text: "do mestre" }, suggestion: { content: { text: "da IA" }, reason: "update" } })
        expect(by.get("3")).toMatchObject({ content: { objective: "fugir" }, suggestion: null })
        expect(by.get("4")).toMatchObject({ removed: true, content: { objective: "roubar" } })
    })

    it("tira o intocado que não veio e mantém o que é do mestre", () => {
        const out = run([block("1", npc("Bela", "x")), block("2", npc("Caio", "y"), { edited: true })], [])
        expect(out.map((row) => row.id)).toEqual(["2"])
    })

    it("põe o novo depois do vizinho e respeita a ordem do mestre", () => {
        const out = run([block("1", npc("Bela", "x"), { order: 1 }), block("2", text("aloud", "t"), { order: 0 })], [draft(npc("Bela", "x")), draft(npc("Davi", "z")), draft(text("aloud", "t"))])
        expect(out.sort((a, b) => a.order - b.order).map((row) => row.id)).toEqual(["2", "1", "new1"])
    })

    it("reconhece a pista que o mestre levou para outra cena, mas trata o mesmo NPC em duas cenas como dois", () => {
        const clue = emptyBlock("clue", "Carta rasgada")
        const moved = block("1", clue, { sceneId: "b", edited: true })
        expect(matchBlocks([moved], [draft(clue)])[0]?.id).toBe("1")
        expect(matchBlocks([block("2", npc("Bela", "x"), { sceneId: "b" })], [draft(npc("Bela", "x"))])[0]).toBeNull()
    })

    it("não sugere quando só os identificadores das linhas mudaram", () => {
        const way = (id: string) => ({ id, text: "Falar com o moleiro", source: null, sceneId: null })
        const out = run([block("1", { ...emptyBlock("clue", "Carta"), ways: [way("w1")] }, { edited: true })], [draft({ ...emptyBlock("clue", "Carta"), ways: [way("w2")] })])
        expect(out[0]!.suggestion).toBeNull()
    })

    it("compara pelo valor, sem olhar a ordem das chaves", () => {
        expect(sameContent({ kind: "aloud", title: "", text: "x" }, { text: "x", title: "", kind: "aloud" })).toBe(true)
    })

    it("aprofundar mantém o texto que já existia", () => {
        expect(deepened(text("development", "A ponte range."), text("development", "Há um corpo embaixo."), 6000)).toMatchObject({ text: "A ponte range.\n\nHá um corpo embaixo." })
    })
})

describe("documentos no trecho refeito pela IA", () => {
    const row = (id: string, ref: string | null) => ({ id, name: "Ordens", ref: ref ? { type: "entry" as const, id: ref } : null, count: 1, type: "document" as const })
    const chest = (...items: ReturnType<typeof row>[]) => ({ ...emptyBlock("reward", "Malote"), items }) as Extract<PrepContent, { kind: "reward" }>
    it("a linha mantida continua com o seu documento, e entre homônimos ele não é adivinhado", () => {
        expect(keepRows(chest(row("a", "e1")), chest(row("x", null))).items).toMatchObject([{ id: "a", ref: { id: "e1" } }])
        expect(keepRows(chest(row("a", "e1"), row("b", "e2")), chest(row("x", null))).items[0]!.ref).toBeNull()
    })
})

describe("minutos", () => {
    const pace = (id: string, minutes: number | null, required = true) => block(`p${id}`, { ...emptyBlock("pace"), minutes, required }, { sceneId: id })
    it("soma obrigatórias e opcionais e avisa quando não cabe", () => {
        const timing = timingOf(["a", "b", "c"], [pace("a", 100), pace("b", 100), pace("c", 40, false)], { minutes: 150 })
        expect(timing).toMatchObject({ required: 200, optional: 40, missing: 0, fit: "over" })
        expect(timingWarning(timing)).toContain("3 h 20 min")
    })
    it("não avisa sem a duração do grupo nem com cena sem estimativa", () => {
        expect(timingOf(["a"], [pace("a", 100)], { minutes: null }).fit).toBeNull()
        expect(timingOf(["a", "b"], [pace("a", 30)], { minutes: 180 })).toMatchObject({ missing: 1, fit: "ok" })
    })
})

describe("quem apareceu pouco", () => {
    const party = [
        { id: "1", name: "Ana Clara", entryId: "e1" },
        { id: "2", name: "Tor", entryId: null },
    ]
    it("conta citações por registro e por nome inteiro", () => {
        const facts = [1, 2, 3].map(() => ({ title: "A torre", excerpt: "Ana abriu a porta do torreão.", refs: [] as string[] }))
        expect(spotlightOf(party, facts)).toEqual([
            { id: "2", name: "Tor", seen: 0, low: true },
            { id: "1", name: "Ana Clara", seen: 3, low: false },
        ])
    })
    it("sem fatos, ninguém está atrás", () => {
        expect(spotlightOf(party, []).some((row) => row.low)).toBe(false)
    })
})

describe("pistas e blocos vazios", () => {
    const way = (id: string, entry: string | null) => ({ id, text: "x", source: entry ? ({ type: "entry", id: entry } as const) : null, sceneId: null })
    it("duas formas pela mesma pessoa são um caminho só", () => {
        expect(independentRoutes([way("1", "a"), way("2", "a")])).toBe(1)
        expect(independentRoutes([way("1", "a"), way("2", null)])).toBe(2)
    })
    it("o ritmo vale pela duração, mesmo sem texto", () => {
        expect(isBlank(emptyBlock("aloud"))).toBe(true)
        expect(isBlank(emptyBlock("pace"))).toBe(false)
    })
})

describe("origem do trecho", () => {
    const trace = (field: string, value: string, origin: "ai" | "master" = "ai") => ({ field, text: value, origin, sources: [] })
    const mira = { ...emptyBlock("npc", "Mira"), objective: "Fugir.", knows: "A senha." } as PrepContent
    it("aparece uma vez quando todos os textos vieram do mesmo lugar", () => {
        expect(sharedOrigin(mira, [trace("objective", "Fugir."), trace("knows", "A senha.")])?.origin).toBe("ai")
    })
    it("fica em cada texto quando as origens diferem ou o mestre mudou algum", () => {
        expect(sharedOrigin(mira, [trace("objective", "Fugir."), trace("knows", "A senha.", "master")])).toBeNull()
        expect(sharedOrigin(mira, [trace("objective", "Fugir."), trace("knows", "Nada.")])).toBeNull()
        expect(sharedOrigin(mira, [])).toBeNull()
    })
})
