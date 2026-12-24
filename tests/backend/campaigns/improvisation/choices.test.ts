import { describe, expect, it } from "vitest"
import { improvisationIn, preparesImprovisation } from "@/features/campaigns/improvisation/chat"
import { draftOf, quantityOf, sameShape } from "@/features/campaigns/improvisation/edit"
import { choicesFrom, destinationFrom, startingPlace } from "@/features/campaigns/improvisation/incorporation"
import { lostInWorld, notesFor } from "@/features/campaigns/improvisation/rules"
import type { ImprovisationDto, ImprovisationPreviewDto } from "@/features/campaigns/improvisation/types"
import { PREP_LIMITS } from "@/features/campaigns/session-prep/constants"

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`
const oid = (n: number) => String(n).padStart(24, "0")
const [S1, S2, C1, C2, C3] = [1, 2, 3, 4, 5].map(uuid) as [string, string, string, string, string]
const preview: ImprovisationPreviewDto = {
    revision: 1,
    matches: [],
    sessions: [
        { id: S1, title: "Chegada", scenes: [{ id: C1, title: "Portão" }, { id: C2, title: "Praça" }] },
        { id: S2, title: "Descida", scenes: [{ id: C3, title: "Cripta" }] },
    ],
    playing: S2,
}
const place = (sessionId: string, sceneId: string | null) => ({ sessionId, sceneId, sessionTitle: "", sceneTitle: null, open: true })
const record = { id: oid(1), key: "loja", kind: "location", title: "Loja", text: "", secret: "", stock: [], relations: [] } as ImprovisationDto["content"]["records"][number]
const content = (records = [record]): ImprovisationDto["content"] => ({ title: "Loja do Bildrath", records, blocks: [], difficulty: null })

describe("onde o improviso entra", () => {
    it("começa na cena em que ele nasceu", () => {
        const start = startingPlace({ place: place(S1, C2), content: content() }, preview)
        expect(destinationFrom(start, preview, true)).toEqual({ type: "scene", sessionId: S1, sceneId: C2 })
    })
    it("se a cena já foi jogada, não troca por outra sozinho", () => {
        const only = startingPlace({ place: place(S1, uuid(99)), content: content() }, preview)
        expect(destinationFrom(only, preview, true)).toEqual({ type: "world" })
        const written = startingPlace({ place: place(S1, uuid(99)), content: content([]) }, preview)
        expect(written).toMatchObject({ type: "scene", sessionId: S1, sceneId: null })
        expect(destinationFrom(written, preview, true)).toBeUndefined()
    })
    it("sem lugar de origem, sugere a sessão em jogo, e a cena nova precisa de nome", () => {
        const start = startingPlace({ place: null, content: content() }, preview)
        expect(start.sessionId).toBe(S2)
        expect(destinationFrom({ ...start, type: "new-scene", title: "  A loja " }, preview, true)).toEqual({ type: "new-scene", sessionId: S2, title: "A loja" })
        expect(destinationFrom({ ...start, type: "new-scene", title: "  " }, preview, true)).toBeUndefined()
    })
    it("um ajuste de dificuldade não pede lugar", () => expect(destinationFrom(startingPlace({ place: place(S1, C1), content: content([]) }, preview), preview, false)).toBeNull())
})

describe("registros parecidos", () => {
    const option = (n: number) => ({ entryId: oid(n), title: `Entrada ${n}`, kind: "location" as const })
    it("decide todos: usa o nome igual, cria quem não tem parecido e espera a escolha num empate", () => {
        const matches = [
            { recordId: "a", suggested: oid(7), options: [option(7)] },
            { recordId: "b", suggested: null, options: [option(8), option(9)] },
            { recordId: "c", suggested: null, options: [] },
        ]
        expect(choicesFrom(matches, {})).toEqual({ choices: { a: oid(7), c: "new" }, pending: ["b"] })
        expect(choicesFrom(matches, { a: "new", b: oid(9) })).toEqual({ choices: { a: "new", b: oid(9), c: "new" }, pending: [] })
    })
})

describe("notas de quem já tinha entrada", () => {
    const row = (n: number) => ({ id: uuid(n), name: `Item ${n} `.padEnd(160, "x"), itemId: null, price: "9".repeat(60), quantity: 1 })
    const full = { ...record, text: "t".repeat(6000), secret: "s".repeat(4000), stock: Array.from({ length: 40 }, (_, i) => row(i)) }
    it("levam texto, estoque e segredo inteiros, divididos quando não cabem numa só", () => {
        const notes = notesFor(full, oid(7), false)
        expect(notes.length).toBeGreaterThan(1)
        const text = notes.map((note) => (note as { text: string }).text)
        for (const part of text) expect(part.length).toBeLessThanOrEqual(PREP_LIMITS.text)
        const all = text.join("\n")
        for (const part of [full.text, full.secret, ...full.stock.map((item) => item.name.trim())]) expect(all).toContain(part)
    })
    it("de quem nasce agora, só a ligação", () => expect(notesFor(full, oid(7), true)).toHaveLength(1))
    it("só no mundo, avisa apenas o que se perderia", () => {
        expect(lostInWorld([full, { ...record, id: oid(2) }], () => true)).toContain("“Loja”")
        expect(lostInWorld([{ ...record }], () => true)).toBeNull()
        expect(lostInWorld([full], () => false)).toBeNull()
    })
})

describe("improviso no resultado da ferramenta", () => {
    const output = JSON.stringify({ improvisacaoId: uuid(5), campanhaId: oid(3), titulo: "Loja" })
    const call = { name: "prepare_campaign_improvisation", state: "done", output }
    it("lê as identidades mesmo com a saída cortada ou dentro de outro texto", () => {
        const ref = { id: uuid(5), campaignId: oid(3) }
        expect(improvisationIn(call)).toEqual(ref)
        expect(improvisationIn({ ...call, output: output.slice(0, 110) })).toEqual(ref)
        expect(improvisationIn({ ...call, output: JSON.stringify(output) })).toEqual(ref)
    })
    it("só das ferramentas de improviso que terminaram bem", () => {
        expect(improvisationIn({ ...call, name: "search_campaign_journal" })).toBeNull()
        expect(improvisationIn({ ...call, state: "error" })).toBeNull()
        expect(improvisationIn({ ...call, output: null })).toBeNull()
        expect(preparesImprovisation({ ...call, state: "running" })).toBe(true)
        expect(preparesImprovisation(call)).toBe(false)
    })
})

describe("edição", () => {
    it("leva só o que a tela muda e percebe quando o improviso foi refeito", () => {
        const draft = draftOf({ revision: 4, content: content() })
        expect(draft).toMatchObject({ revision: 4, edit: { title: "Loja do Bildrath", records: [{ id: oid(1), title: "Loja", text: "", secret: "", stock: [] }], blocks: [] } })
        expect(sameShape(draft.edit, content())).toBe(true)
        expect(sameShape(draft.edit, content([{ ...record, id: oid(2) }]))).toBe(false)
    })
    it("quantidade vazia é sem limite; as demais ficam dentro do permitido", () => expect(["", "3", "-2", "2.9", "999999"].map(quantityOf)).toEqual([null, 3, 0, 2, 9999]))
})
