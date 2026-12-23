import { describe, expect, it } from "vitest"
import { identifyParts, linkMentions, locatePlace, occurrences, placesOf } from "@/features/campaigns/structure/identify"
import { mergeStructure, type StructureDraft } from "@/features/campaigns/structure/merge"
import { previewApproval } from "@/features/campaigns/structure/preview"
import { editedSegment, evidenceOf, settleSegment, verifyQuote, type Passage } from "@/features/campaigns/structure/provenance"
import { expandRefs, pickRefs, plainRefs, refBook } from "@/features/campaigns/structure/refs"
import { effective, emptyContent, type StructureContent, type StructureItem } from "@/features/campaigns/structure/types"

const NPC = "a".repeat(24)
const book = refBook([
    { id: NPC, kind: "npc", title: "Duque [Varn]", href: `#diario:npc:${NPC}` },
    { id: "loc", kind: "location", title: "Torre", href: "#diario:location:loc" },
    { id: "cap", kind: "chapter", title: "A queda", href: null },
])
const seg = (text: string) => ({ text, origin: "ai" as const, sources: [] })
const content = (title: string, over: Partial<StructureContent> = {}): StructureContent => ({ ...emptyContent(title), ...over })
const item = (id: string, over: Partial<StructureItem> = {}): StructureItem => ({ id, kind: "npc", section: null, machine: content(id), edit: null, update: null, news: false, alerts: [], status: "pending", locked: false, target: "new", options: [], ...over })
const draft = (over: Partial<StructureDraft> & { content: StructureContent }): StructureDraft => ({ id: null, kind: "npc", section: null, alerts: [], target: "new", options: [], ...over })

describe("referências temporárias", () => {
    it("troca códigos conhecidos por links e o que não tem página por texto", () => {
        expect(expandRefs("[[N1]] vê [[n1|o duque]] em [[L1]] durante [[C1]].", book)).toEqual({
            text: `[Duque \\[Varn\\]](#diario:npc:${NPC}) vê [o duque](#diario:npc:${NPC}) em [Torre](#diario:location:loc) durante A queda.`,
            unknown: [],
        })
    })
    it("código inexistente vira texto e é avisado", () => {
        expect(expandRefs("[[N9|O espião]] e [[Capitã Rosa]] com [[K7]]", book)).toEqual({ text: "O espião e Capitã Rosa com …", unknown: ["N9", "Capitã Rosa", "K7"] })
    })
    it("link interno escrito pela IA perde o destino", () => {
        const { text } = expandRefs(`[X](#diario:npc:${"b".repeat(24)}) ![Y](<#diario-imagem:${"b".repeat(24)}>) [Z](#mention:Magia:1) solto #diario:${"b".repeat(24)}`, book)
        expect(text).not.toContain("#")
        expect(text).toContain("X Y Z")
    })
    it("para o pedido seguinte vão só os nomes, sem código nem link", () => {
        expect(plainRefs("[[N1|o duque]] vê [[L1]] e [[N9]].", book)).toBe("o duque vê Torre e ….")
    })
    it("campo estruturado aceita só os tipos dele", () => {
        expect(pickRefs(["N1", "[[L1]]", "[[N1|duque]]", "C1", "N9"], book, ["npc", "location"])).toEqual({ ids: [NPC, "loc"], unknown: ["C1", "N9"] })
    })
})

describe("origem dos trechos", () => {
    it("a conferência do modo Fiel lê o texto da fonte em volta da citação", () => {
        const text = `${"a ".repeat(400)}O barão mente. ${"b ".repeat(400)}`
        const passage: Passage = { text, master: false, ref: { materialId: "m", version: 1, part: 1, offset: 50 } }
        const evidence = evidenceOf(passage, verifyQuote(passage, "O barão mente").sources[0])
        expect(evidence).toContain("O barão mente.")
        expect(evidence.length).toBeLessThan(900)
    })
    const page: Passage = { text: "O barão Aldous\nVarn governa Pedra Alta.", master: false, ref: { materialId: "m", version: 2, part: 7, offset: 100 } }
    it("a citação encontrada aponta para o lugar exato da parte", () => {
        expect(verifyQuote(page, "barao aldous varn")).toEqual({ origin: "material", sources: [{ materialId: "m", version: 2, part: 7, start: 102, end: 119, quote: "barão Aldous Varn" }] })
    })
    it("citação que não está na fonte não sustenta nada", () => {
        expect(verifyQuote(page, "barão Aldous morreu").origin).toBe("ai")
        expect(verifyQuote(undefined, "barao aldous varn").origin).toBe("ai")
    })
    it("notas são do mestre e mantêm a fonte; a ideia não tem material", () => {
        expect(verifyQuote({ ...page, master: true }, "barao aldous varn")).toMatchObject({ origin: "master", sources: [{ part: 7 }] })
        expect(verifyQuote({ ...page, master: true, ref: null }, "barao aldous varn")).toEqual({ origin: "master", sources: [] })
    })
    it("o trecho herda a origem do que cita, e o inventado é sempre sugestão", () => {
        const facts = new Map([["S1", verifyQuote(page, "governa Pedra Alta")], ["S2", { origin: "master" as const, sources: [] }], ["S3", { origin: "ai" as const, sources: [] }]])
        expect(settleSegment({ text: "x", cites: ["s1", "S2"] }, facts)).toMatchObject({ origin: "material", sources: [{ part: 7 }] })
        expect(settleSegment({ text: "x", cites: ["S2"] }, facts).origin).toBe("master")
        expect(settleSegment({ text: "x", cites: ["S3", "S9"] }, facts).origin).toBe("ai")
        expect(settleSegment({ text: "x", cites: ["S1"], invented: true }, facts)).toEqual({ text: "x", origin: "ai", sources: [] })
    })
    it("o que o mestre reescreve passa a ser dele, sem perder a fonte", () => {
        const before = settleSegment({ text: "x", cites: ["S1"] }, new Map([["S1", verifyQuote(page, "governa Pedra Alta")]]))
        expect(editedSegment(before, "x")).toBe(before)
        expect(editedSegment(before, "y")).toEqual({ ...before, text: "y", origin: "master" })
    })
})

describe("refazer a estruturação", () => {
    const create = (row: StructureDraft) => `novo:${row.content.title}`
    it("o pendente acompanha; o editado guarda o texto do mestre e avisa", () => {
        const items = [item("a", { machine: content("Aldous") }), item("b", { machine: content("Bruna"), edit: { segments: [seg("minha")] } })]
        const [a, b] = mergeStructure(items, [draft({ content: content("Aldous", { segments: [seg("nova")] }) }), draft({ content: content("Bruna", { segments: [seg("nova")] }) })], create)
        expect(a).toMatchObject({ id: "a", news: false, machine: { segments: [{ text: "nova" }] } })
        expect(b).toMatchObject({ id: "b", news: true })
        expect(effective(b!).segments[0]!.text).toBe("minha")
    })
    it("o aprovado recebe só os campos que mudaram; bloqueado e rejeitado ficam como estão", () => {
        const items = [item("a", { machine: content("Aldous", { reward: "ouro" }), status: "approved" }), item("b", { locked: true, machine: content("Bruna") }), item("c", { status: "rejected", machine: content("Caio") })]
        const next = ["Aldous", "Bruna", "Caio"].map((title) => draft({ content: content(title, { reward: "ouro", segments: [seg("nova")], order: 5 }) }))
        const [a, b, c] = mergeStructure(items, next, create)
        expect(a!.update).toEqual({ segments: [seg("nova")] })
        expect(a!.machine).toBe(items[0]!.machine)
        expect(b).toBe(items[1])
        expect(c).toBe(items[2])
    })
    it("sem novidade, o aprovado não ganha atualização, mesmo com ids novos nas frases", () => {
        const clause = (id: string) => ({ ...seg("Chegar à torre"), id })
        const items = [item("k", { kind: "milestone", status: "approved", machine: content("Marco", { conditions: [clause("1")] }) })]
        expect(mergeStructure(items, [draft({ kind: "milestone", content: content("Marco", { conditions: [clause("2")] }) })], create)[0]!.update).toBeNull()
    })
    it("o código identifica o item renomeado, mas não atravessa tipos; nome repetido não decide", () => {
        const items = [item("a", { machine: content("Aldous") }), item("x", { machine: content("Gêmeo") }), item("y", { machine: content("Gêmeo") })]
        const result = mergeStructure(items, [draft({ id: "a", content: content("Barão Aldous") }), draft({ id: "x", kind: "faction", content: content("Guilda") }), draft({ content: content("Gêmeo") })], create)
        expect(result.slice(0, 3).map((row) => row.id)).toEqual(["a", "novo:Guilda", "novo:Gêmeo"])
    })
    it("o que sumiu das fontes sai só se o mestre não mexeu", () => {
        const result = mergeStructure([item("a"), item("b", { edit: { title: "B" } }), item("c", { status: "approved" }), item("d", { status: "rejected" })], [], create)
        expect(result.map((row) => [row.id, row.alerts])).toEqual([["b", ["gone"]], ["c", ["gone"]], ["d", []]])
    })
    it("a escolha entre homônimos sobrevive", () => {
        const [a, b] = mergeStructure([item("a", { target: "entry:1" }), item("b", { target: null, options: ["entry:1"] })], [draft({ content: content("a"), target: null, options: ["entry:2"] }), draft({ content: content("b"), target: "entry:3" })], create)
        expect(a!.target).toBe("entry:1")
        expect(b!.target).toBe("entry:3")
    })
})

describe("prévia da aprovação", () => {
    const items = [
        item("cap", { kind: "chapter", machine: content("cap", { involved: ["npc"] }) }),
        item("marco", { kind: "milestone", machine: content("marco", { parent: "cap", requires: ["antes"] }) }),
        item("antes", { kind: "milestone", machine: content("antes", { parent: "cap", requires: ["marco"] }) }),
        item("npc", { machine: content("npc", { location: "torre", relations: [{ id: "outro", label: "irmão" }] }) }),
        item("torre", { kind: "location" }),
        item("outro"),
    ]
    it("leva junto o que o item precisa, fichas primeiro, sem puxar as relações", () => {
        const preview = previewApproval(["marco"], items)
        expect(preview.ids).toEqual(["npc", "torre", "cap", "marco", "antes"])
        expect(preview.added).not.toContain("marco")
        expect(preview.blocked).toEqual([])
    })
    it("homônimo em aberto bloqueia só quem depende dele", () => {
        const open = items.map((row) => (row.id === "npc" ? { ...row, target: null } : row))
        expect(previewApproval(["marco", "outro"], open)).toEqual({ ids: ["outro"], added: [], blocked: [{ id: "marco", by: "npc" }] })
    })
    it("aprovado e rejeitado não entram de novo", () => {
        const settled = items.map((row) => (row.id === "npc" ? { ...row, status: "rejected" as const } : row.id === "cap" ? { ...row, status: "approved" as const } : row))
        expect(previewApproval(["marco", "cap"], settled).ids).toEqual(["marco", "antes"])
    })
})

describe("vínculos num texto existente", () => {
    const duke = { text: "Duque", href: "#diario:npc:a" }
    const varn = { text: "Duque Varn", href: "#diario:npc:b" }
    it("só palavras inteiras, e o nome maior ganha do menor", () => {
        expect(linkMentions("Duque Varn e o Duque. Duquesa não.", [duke, varn])).toEqual({ text: "[Duque Varn](#diario:npc:b) e o [Duque](#diario:npc:a). Duquesa não.", linked: 2 })
    })
    it("links, imagens, código e endereços que já existem não são tocados", () => {
        const text = "[Duque](#diario:npc:z) ![Duque](x.png) `Duque` https://a.b/Duque\n```\nDuque\n```"
        expect(linkMentions(text, [duke])).toEqual({ text, linked: 0 })
    })
    it("com posição, liga só aquela citação", () => {
        const text = "Duque, o velho, e Duque, o jovem."
        const [, second] = placesOf(text, "Duque")
        expect(linkMentions(text, [{ ...duke, at: second!.start }])).toEqual({ text: "Duque, o velho, e [Duque](#diario:npc:a), o jovem.", linked: 1 })
    })
    it("acha a citação de novo quando o texto muda em volta, e desiste na dúvida", () => {
        const text = "Mira, a curandeira, saudou Mira, a capitã."
        const [first, second] = placesOf(text, "Mira")
        const seen = { part: text, whole: text }
        expect(locatePlace(`Chove. ${text} Fim.`, seen, "Mira", second!)).toBe(7 + second!.start)
        // Só o começo mudou: a primeira citação perdeu a vizinhança; nenhuma vai para o lugar da outra.
        const edited = "Mira, a ferreira, saudou Mira, a capitã."
        expect(locatePlace(edited, seen, "Mira", first!)).toBeNull()
        expect(locatePlace(`${text} ${text}`, seen, "Mira", first!)).toBeNull()
    })
    it("com vizinhanças iguais na análise, apagar uma citação não passa a decisão dela para a outra", () => {
        const [before, after] = ["Naquela noite de chuva fina, diante do portão velho da cidade, ", " abriu a porta devagar e esperou em silêncio até o sino tocar de novo."]
        const [one, two] = [`A curandeira chegou. ${before}Mira${after}`, `A capitã chegou. ${before}Mira${after}`]
        const whole = `${one}\n\n${two}`
        const [first, second] = placesOf(whole, "Mira")
        for (const place of [first!, second!]) expect(locatePlace(two, { part: whole, whole }, "Mira", place)).toBeNull()
        // Texto longo vai em partes: a citação igual pode ter ficado na outra parte.
        expect(locatePlace(two, { part: one, whole }, "Mira", placesOf(one, "Mira")[0]!)).toBeNull()
        expect(locatePlace(`${whole} Fim.`, { part: whole, whole }, "Mira", second!)).toBe(second!.start)
    })
    it("trecho que mudou enquanto a análise rodava fica como está", () => {
        expect(linkMentions("O barão chegou.", [duke])).toEqual({ text: "O barão chegou.", linked: 0 })
        expect(occurrences("Duque", "")).toEqual([])
    })
    it("texto longo é dividido entre parágrafos sem perder nada", () => {
        const text = `${"a".repeat(70)}\n${"b".repeat(70)}\n${"c".repeat(150)}`
        const parts = identifyParts(text, 100)
        expect(parts.join("")).toBe(text)
        expect(parts.every((part) => part.length <= 100)).toBe(true)
        expect(parts[0]).toBe(`${"a".repeat(70)}\n`)
    })
})
