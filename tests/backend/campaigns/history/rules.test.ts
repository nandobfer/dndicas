import { describe, expect, it } from "vitest"
import { bareWhen, placeSessions, readDate } from "@/features/campaigns/history/chronology"
import { composeHistory, composeSessions, type HistoryFact } from "@/features/campaigns/history/compose"
import { settleIdentities, type Named } from "@/features/campaigns/history/identity"
import { mergeHistory } from "@/features/campaigns/history/merge"
import { forgetNotes, veilNotes } from "@/features/campaigns/history/notes"
import { EMPTY_CONTENT, type HistoryContent, type HistoryDraft, type HistoryItem, type HistorySource } from "@/features/campaigns/history/types"
import { certaintyOf, isBatchable, lostTo, needsSession, nextPlanned, sessionPlaces, withNeeded } from "@/features/campaigns/history/view"
import { playDate, playOf, publicWhen } from "@/features/campaigns/play/when"

const DAY = 86_400_000
const now = Date.UTC(2026, 5, 10, 15)
const at = (year: number, month: number, day: number) => Date.UTC(year, month - 1, day, 15)

describe("datas", () => {
    it.each([
        ["12/03/2024", "day", at(2024, 3, 12)],
        ["2024-03-12", "day", at(2024, 3, 12)],
        ["sábado, 12 de março de 2024", "day", at(2024, 3, 12)],
        ["12/03/24", "day", at(2024, 3, 12)],
        ["março de 2024", "approximate", at(2024, 3, 15)],
        ["mar 2024", "approximate", at(2024, 3, 15)],
        ["03/2024", "approximate", at(2024, 3, 15)],
        ["verão de 2024", "approximate", at(2024, 1, 15)],
        ["fim de 2023", "approximate", at(2023, 11, 15)],
        ["2023", "approximate", at(2023, 7, 15)],
        ["ano de 2026", "approximate", now],
        ["31/02/2024", "unknown", null],
        ["12/03/2027", "unknown", null],
        ["dezembro de 2026", "unknown", null],
        ["ano 1492 da Terceira Era", "unknown", null],
        ["logo depois do Natal", "unknown", null],
        ["", "unknown", null],
    ])("%s é %s", (text, precision, expected) => {
        expect(readDate(text, now)).toMatchObject({ when: { precision, text }, at: expected })
    })

    it.each([
        ["12/03/2024, quando o Duque confessou", "12/03/2024"],
        ["o Duque confessou em 5 de março de 2024", "05/03/2024"],
        ["março de 2024, na confissão", "março de 2024"],
        ["a confissão do verão de 2024", "verão de 2024"],
        ["início de 2024, na confissão", "início de 2024"],
        ["meados de 2024, na confissão", "meados de 2024"],
        ["fim de 2023, na confissão", "fim de 2023"],
        ["a confissão de 2023", "2023"],
        ["quando o Duque confessou", ""],
    ])("de “%s” fica só a data, lida do mesmo jeito", (text, bare) => {
        const before = readDate(text, now)
        const when = bareWhen(before.when)
        expect(when).toEqual({ precision: before.when.precision, text: bare })
        expect(readDate(when.text, now)).toMatchObject({ at: before.at, slack: before.slack })
    })

    it("sem data nenhuma, a ordem basta: tudo no passado e crescente", () => {
        const places = placeSessions([{ at: null, fixed: false }, { at: null, fixed: false }, { at: null, fixed: false }], now).map((row) => row.at)
        expect(places).toEqual([...places].sort((a, b) => a - b))
        expect(new Set(places).size).toBe(3)
        expect(Math.max(...places)).toBeLessThan(now)
    })

    it("a data incerta cabe entre as certas, e a certa nunca se move", () => {
        const [first, last] = [at(2024, 1, 10), at(2024, 1, 20)]
        const places = placeSessions([{ at: first, fixed: true }, { at: null, fixed: false }, { at: at(2024, 1, 15), fixed: false }, { at: last, fixed: true }, { at: null, fixed: false }], now)
        expect(places[0]).toEqual({ at: first, off: false })
        expect(places[3]).toEqual({ at: last, off: false })
        expect(places.every((row, i) => i === 0 || row.at > places[i - 1]!.at)).toBe(true)
        expect(places[4]!.at).toBeLessThanOrEqual(now)
    })

    it("só acusa a data que a ordem contradiz de verdade", () => {
        const slack = 200 * DAY
        const off = (rows: Parameters<typeof placeSessions>[0]) => placeSessions(rows, now).map((row) => row.off)
        expect(off([{ at: at(2024, 9, 1), fixed: true }, { at: at(2024, 7, 15), fixed: false, slack }])).toEqual([false, false])
        expect(off([{ at: at(2024, 1, 15), fixed: false, slack }, { at: at(2024, 1, 15), fixed: false, slack }])).toEqual([false, false])
        expect(off([{ at: at(2024, 9, 1), fixed: true }, { at: at(2022, 7, 15), fixed: false, slack }])).toEqual([false, true])
    })
})

const named = (name: string, over: Partial<Named> = {}): Named => ({ key: name.toLowerCase(), name, record: null, same: null, ...over })
const DUKE = { id: "entry:duke", names: ["Duque Varn", "Senhor da ponte"] }

describe("data mostrada", () => {
    const exact = () => "dia e hora"
    it("só a partida registrada na hora mostra a data como certa", () => {
        expect(playDate(now, undefined, exact)).toBe("dia e hora")
        expect(playDate(now, { precision: "day", text: "10/06/2026" }, exact)).toBe("10/06/2026")
        expect(playOf("partida", now, { precision: "approximate", text: "verão de 2024" }, exact)).toBe("partida por volta de verão de 2024")
        expect(playOf("partida", now, { precision: "unknown", text: "" }, exact)).toBe("partida de data desconhecida")
    })

    it("o jogador sabe que a data é incerta, sem ler o que a fonte do mestre dizia", () => {
        expect(publicWhen({ precision: "approximate", text: "na noite da traição" })).toEqual({ precision: "approximate", text: "" })
        expect(publicWhen(undefined)).toBeUndefined()
    })
})

describe("quem é quem", () => {
    it("nome igual ao de um registro, ou a um apelido dele, decide sozinho", () => {
        const found = settleIdentities([named("duque varn"), named("Senhor da ponte", { key: "senhor" }), named("Mira")], [DUKE])
        expect(found.get("duque varn")).toEqual({ target: "entry:duke", options: [] })
        expect(found.get("senhor")).toEqual({ target: "entry:duke", options: [] })
        expect(found.get("mira")).toEqual({ target: "new", options: [] })
    })

    it("apelido que a IA afirma vira pergunta, nunca decisão", () => {
        expect(settleIdentities([named("O Encapuzado", { record: "entry:duke" })], [DUKE]).get("o encapuzado")).toEqual({ target: null, options: ["entry:duke"] })
        const both = settleIdentities([named("Mira", { same: "a guia" }), named("A Guia", { same: "mira" })], [])
        // Os dois lados afirmados: só um pergunta.
        expect(both.get("mira")).toEqual({ target: "new", options: [] })
        expect(both.get("a guia")).toEqual({ target: null, options: ["item:mira"] })
    })

    it("nome contido em outro pergunta no mais curto, e aponta o registro se houver", () => {
        const found = settleIdentities([named("Capitã Lena"), named("Lena")], [])
        expect(found.get("lena")).toEqual({ target: null, options: ["item:capitã lena"] })
        expect(found.get("capitã lena")!.target).toBe("new")
        expect(settleIdentities([named("Varn")], [DUKE]).get("varn")).toEqual({ target: null, options: ["entry:duke"] })
    })

    it("dois registros com o mesmo nome nunca são escolhidos sozinhos", () => {
        expect(settleIdentities([named("Goblin")], [{ id: "entry:1", names: ["Goblin"] }, { id: "entry:2", names: ["Goblin"] }]).get("goblin")).toEqual({ target: null, options: ["entry:1", "entry:2"] })
    })
})

const cite = (quote: string, id = "m1"): HistorySource => ({ kind: "note", id, quote })
const content = (over: Partial<HistoryContent> = {}): HistoryContent => ({ ...EMPTY_CONTENT, ...over })
const draft = (key: string, over: Partial<HistoryDraft> = {}): HistoryDraft => ({ key, kind: "event", fingerprint: `f:${key}`, certainty: "confirmed", machine: content({ title: key }), sources: [cite(key)], target: "new", options: [], alerts: [], ...over })
const item = (id: string, over: Partial<HistoryItem> = {}): HistoryItem => ({ id, kind: "event", fingerprint: `f:${id}`, status: "pending", certainty: "confirmed", machine: content({ title: id }), edit: null, sources: [cite(id)], target: "new", options: [], chosen: false, choice: null, alerts: [], update: null, applied: null, revision: 1, ...over })
const ids = () => {
    let n = 0
    return () => `n${++n}`
}

describe("nova rodada", () => {
    it("repetir as mesmas fontes não cria nada nem reabre o que foi decidido", () => {
        const stored = [item("a", { status: "approved" }), item("b", { status: "rejected" }), item("c", { status: "later" })]
        const { items, removed } = mergeHistory(stored, ["a", "b", "c"].map((key) => draft(key)), ids())
        expect(items.map(({ id, status, update }) => [id, status, update])).toEqual([["a", "approved", null], ["b", "rejected", null], ["c", "later", null]])
        expect(removed).toEqual([])
    })

    it("a mesma citação com outra redação continua sendo o mesmo item, sem apagar o que o mestre escreveu", () => {
        const { items } = mergeHistory([item("a", { edit: { title: "Do mestre" } })], [draft("x", { sources: [cite("a"), cite("outra")] })], ids())
        expect(items).toHaveLength(1)
        expect(items[0]).toMatchObject({ id: "a", edit: { title: "Do mestre" }, machine: { title: "x" } })
    })

    it("trecho novo sobre algo aprovado vira atualização, e palavras novas para o mesmo trecho não", () => {
        const stored = [item("a", { status: "approved" })]
        expect(mergeHistory(stored, [draft("x", { sources: [cite("a")] })], ids()).items[0]!.update).toBeNull()
        const [grown] = mergeHistory(stored, [draft("x", { sources: [cite("a"), cite("nova")] })], ids()).items
        expect(grown).toMatchObject({ id: "a", status: "approved", machine: { title: "a" }, update: { machine: { title: "x" } } })
    })

    it("o que saiu das fontes some, menos o que o mestre já tinha mexido, decidido ou aprovado", () => {
        const stored = [item("a"), item("b", { edit: { title: "B" } }), item("c", { status: "approved" }), item("p", { kind: "point" })]
        const { items, removed } = mergeHistory(stored, [], ids(), new Set(["event"]))
        expect(removed).toEqual(["a"])
        expect(items.map((row) => [row.id, row.alerts])).toEqual([["b", ["gone"]], ["c", []], ["p", []]])
    })

    it("liga acontecimentos, sessões e pessoas pelos ids que ficaram", () => {
        const { items } = mergeHistory([item("s", { kind: "session" })], [draft("s", { kind: "session" }), draft("npc", { kind: "entity" }), draft("e", { machine: content({ session: "s", involved: ["npc"] }) }), draft("alias", { kind: "entity", target: null, options: ["item:npc", "entry:1"] })], ids())
        const [session, npc, event, alias] = items
        expect(session!.id).toBe("s")
        expect(event!.machine).toMatchObject({ session: "s", involved: [npc!.id] })
        expect(alias!.options).toEqual([`item:${npc!.id}`, "entry:1"])
    })

    it("a sessão que o mestre escolheu e saiu da proposta não some calada", () => {
        const stored = [item("s", { kind: "session" }), item("e", { edit: { session: "s", title: "Do mestre" } })]
        const { items, removed } = mergeHistory(stored, [draft("e")], ids())
        expect(removed).toEqual(["s"])
        expect(items).toMatchObject([{ id: "e", edit: { title: "Do mestre" }, alerts: ["lost-session"] }])
        expect(items[0]!.edit).not.toHaveProperty("session")
    })

    it("a sessão que as fontes sugerem não toma o lugar da escolhida, nem numa rodada seguinte", () => {
        const drafts = [draft("b", { kind: "session" }), draft("e", { machine: content({ title: "e", session: "b" }) })]
        const first = mergeHistory([item("s", { kind: "session" }), item("e", { edit: { session: "s" } })], drafts, ids()).items
        const again = mergeHistory(first, drafts, ids()).items
        for (const rows of [first, again]) {
            const event = rows.find((row) => row.id === "e")!
            expect(event).toMatchObject({ alerts: ["lost-session"], machine: { session: rows[0]!.id } })
            expect([needsSession(event), isBatchable(event, rows)]).toEqual([true, false])
            // A sugestão também não entra de carona.
            expect(withNeeded(["e"], rows)).toEqual(["e"])
        }
        const answered = again.map((row) => (row.id === "e" ? { ...row, edit: { session: again[0]!.id } } : row))
        expect(needsSession(answered.find((row) => row.id === "e")!)).toBe(false)
        expect(mergeHistory(answered, drafts, ids()).items.find((row) => row.id === "e")!.alerts).toEqual([])
    })

    it("atualização que não sabe a sessão mantém a que o mestre aprovou", () => {
        const stored = [item("s", { kind: "session", status: "approved" }), item("e", { status: "approved", machine: content({ title: "e", session: "s" }) })]
        const { items } = mergeHistory(stored, [draft("s", { kind: "session" }), draft("e", { sources: [cite("e"), cite("nova")], alerts: ["session"] })], ids())
        expect(items.find((row) => row.id === "e")!.update!.machine.session).toBe("s")
    })

    it("uma sessão que virou partida é reconhecida pela partida", () => {
        const stored = [item("s", { kind: "session", status: "approved", applied: { at: 1, batch: "b", uncertain: false, play: { id: "p1", revision: 1 } } })]
        const { items } = mergeHistory(stored, [draft("nova", { kind: "session", known: true, machine: content({ play: "p1" }) })], ids())
        expect(items).toHaveLength(1)
        expect(items[0]).toMatchObject({ id: "s", status: "approved", update: null })
    })
})

describe("o que dá para aprovar", () => {
    const session = item("s", { kind: "session", machine: content({ order: 0 }) })
    const mira = item("mira", { kind: "entity" })
    const hooded = item("hood", { kind: "entity", target: null, options: ["item:mira"] })
    const event = item("e", { machine: content({ session: "s", involved: ["mira", "hood"] }) })

    it("traz a sessão e quem é citado, nunca quem ainda está em dúvida", () => {
        expect(withNeeded(["e"], [event, hooded, mira, session])).toEqual(["s", "mira", "e"])
    })

    it("em conjunto, só entra o que tem fonte e não espera uma resposta", () => {
        const all = [session, mira, hooded, event]
        expect(all.map((row) => isBatchable(row, all))).toEqual([true, true, false, false])
        expect(isBatchable(item("x", { certainty: "unknown" }), all)).toBe(false)
        const clash = item("c", { kind: "contradiction", machine: content({ sides: [{ item: "mira", text: "", sources: [] }, { item: null, text: "", sources: [] }] }) })
        expect(isBatchable(mira, [mira, clash])).toBe(false)
        expect(isBatchable(mira, [mira, { ...clash, choice: "a" }])).toBe(true)
    })

    it("aprovar confirma, a não ser que o mestre diga que não tem certeza", () => {
        const applied = { at: 1, batch: "b", uncertain: false }
        expect(certaintyOf({ status: "approved", certainty: "inferred", applied })).toBe("confirmed")
        expect(certaintyOf({ status: "approved", certainty: "inferred", applied: { ...applied, uncertain: true } })).toBe("inferred")
    })

    it("as partidas já registradas ancoram a ordem das sessões", () => {
        const played = new Map([["p", at(2024, 5, 1)]])
        const rows = [item("nova", { kind: "session", machine: content({ order: 0 }) }), item("velha", { kind: "session", status: "known", machine: content({ order: 1, play: "p" }) })]
        const places = sessionPlaces(rows, now, played)
        expect(places.map((row) => row.id)).toEqual(["nova", "velha"])
        expect(places[1]!.at).toBe(at(2024, 5, 1))
        expect(places[0]!.at).toBeLessThan(at(2024, 5, 1))
    })

    it("a próxima do plano é a sessão depois do ponto atual que ainda não aconteceu", () => {
        const node = (id: string, kind: string, entryId: string | null = null) => ({ id, kind, parentId: null, entryId })
        const nodes = [node("c", "chapter"), node("s1", "session", "e1"), node("s2", "session"), node("s3", "session")]
        const plan = { nodes: nodes as never, currentNodeId: "s1" }
        expect(nextPlanned(plan, nodes, new Set(["e1"]))).toBe("s2")
        expect(nextPlanned({ ...plan, currentNodeId: "s2" }, nodes, new Set(["e1"]))).toBe("s3")
        expect(nextPlanned({ ...plan, currentNodeId: "s3" }, nodes, new Set(["e1"]))).toBe("s3")
        expect(nextPlanned({ nodes: [], currentNodeId: null }, [], new Set())).toBeNull()
    })
})

describe("contradição e notas", () => {
    const sides = (a: string | null, b: string | null): HistoryContent["sides"] => [{ item: a, text: "Lado um", sources: [cite("um", "n1")] }, { item: b, text: "Lado dois", sources: [cite("dois", "n2")] }]
    const clash = (over: Partial<HistoryItem> = {}) => item("c", { kind: "contradiction", status: "approved", choice: "a", sources: [], machine: content({ sides: sides("a", "b") }), ...over })
    const [a, b] = [item("a", { sources: [cite("a", "n1")] }), item("b", { sources: [cite("b", "n2")] })]

    it("só perde o lado que o mestre recusou, e só enquanto a resposta vale", () => {
        expect(lostTo(b, [a, b, clash()])?.id).toBe("c")
        expect(lostTo(a, [a, b, clash()])).toBeUndefined()
        for (const over of [{ choice: "both" as const }, { choice: null }, { status: "rejected" as const }, { choice: "b" as const, machine: content({ sides: sides("b", null) }) }]) expect(lostTo(b, [a, b, clash(over)])).toBeUndefined()
    })

    it("a versão escolhida que veio da nota também sai do texto do item", () => {
        const told = item("a", { sources: [cite("a", "outra")], edit: { text: "O Duque caiu.\n\nVersão que vale: Lado dois" } })
        const all = [told, clash({ choice: "b", machine: content({ sides: sides("a", "a") }) })]
        const seen = veilNotes(told, all, new Set(["n2"]))
        expect(seen).toMatchObject({ edit: { text: "O Duque caiu." }, alerts: ["hidden"] })
        expect(JSON.stringify(veilNotes(all[1]!, all, new Set(["n2"])))).not.toContain("Lado")
        expect(forgetNotes(all, new Set(["n2"])).items).toMatchObject([{ edit: { text: "O Duque caiu." } }, { choice: null }])
        expect(veilNotes(told, all, new Set())).toBe(told)
    })

    it("a ligação com uma partida só depende da nota quando nada mais aponta para ela", () => {
        const fact = (code: string, over: Partial<HistoryFact> = {}): HistoryFact => ({ code, kind: "event", name: "", text: code, label: "", when: "", source: cite(code), play: null, entry: null, note: null, ...over })
        const play = { _id: "p", title: "Noite", startedAt: at(2024, 4, 20), sessionId: null }
        const linked = (facts: HistoryFact[], cited: string[], date: string | null, is: string | null = null) => {
            const outline = { sessions: [{ is, title: "Queda", summary: "", facts: cited, date }], contradictions: [], point: null }
            const { rows } = composeSessions(outline, facts, [play], now)
            const events = [{ session: "J1", is: null, title: "A ponte cai", text: "Caiu.", facts: ["E1"], involved: [], deduced: false }]
            const event = composeHistory({ facts, outline, sessions: rows, events, eventRecords: [], happened: [], names: [], identities: [], records: [], people: [], relate: null, bookFacts: [], plan: { nodes: [] }, nodeCodes: new Map(), now }).find((row) => row.kind === "event")!
            expect(event.machine.session).toBe("play:p")
            return event.machine.sessionNotes
        }
        const day = "20/04/2024"
        const note = fact("E2", { note: "n", when: day })
        expect(linked([fact("E1"), note], ["E1"], "E2")).toEqual(["n"])
        expect(linked([fact("E1"), note], ["E1"], "E2", "J1")).toEqual(["n"])
        expect(linked([fact("E1", { when: day }), note], ["E1", "E2"], "E1")).toEqual([])
        expect(linked([fact("E1"), note, fact("E3", { play: "p" })], ["E1", "E3"], "E2")).toEqual([])
        expect(linked([fact("E1", { play: "p" }), note], ["E1"], "E2")).toEqual([])
    })

    it("a atualização só é escondida pela nota se o conteúdo ou a sessão que vai valer dependem dela", () => {
        const update = (over: Partial<HistoryItem["machine"]>) => ({ machine: content({ title: "novo", session: "b", ...over }), sources: [cite("nova")] })
        const applied = { at: 1, batch: "b", uncertain: false }
        const gone = new Set(["n"])
        const seen = (over: Partial<HistoryItem>) => {
            const told = item("a", { status: "approved", applied, ...over })
            return [veilNotes(told, [told], gone).update, forgetNotes([told], gone).items[0]!.update]
        }
        for (const session of ["a", null]) for (const left of seen({ edit: { session }, update: update({ sessionNotes: ["n"] }) })) expect(left).toMatchObject({ machine: { title: "novo", session: null, sessionNotes: [] } })
        expect(seen({ edit: { title: "Do mestre" }, update: update({ sessionNotes: ["n"] }) })).toEqual([null, null])
        expect(seen({ edit: { session: "a" }, update: update({ notes: ["n"] }) })).toEqual([null, null])
    })

    it("a sessão que já entrou não esconde a atualização por causa da nota que a sugeriu", () => {
        const told = item("e", { status: "approved", applied: { at: 1, batch: "b", uncertain: false }, machine: content({ title: "e", session: "s", sessionNotes: ["n"] }) })
        const stored = [item("s", { kind: "session" }), told]
        const { items } = mergeHistory(stored, [draft("s", { kind: "session" }), draft("e", { sources: [cite("e"), cite("nova")], alerts: ["session"] })], ids())
        const grown = items.find((row) => row.id === "e")!
        expect(veilNotes(grown, items, new Set(["n"])).update).toMatchObject({ machine: { session: "s" } })
    })

    it("tirar um vínculo de quem a rodada só mantém avança a revisão", () => {
        const kept = item("e", { machine: content({ title: "e", session: "s" }), edit: { title: "Do mestre" }, alerts: ["gone"], revision: 4 })
        expect(mergeHistory([item("s", { kind: "session" }), kept], [], ids()).items).toMatchObject([{ id: "e", machine: { session: null }, revision: 5 }])
        expect(mergeHistory([kept, item("s", { kind: "session", status: "later" })], [], ids()).items[0]).toMatchObject({ machine: { session: "s" }, revision: 4 })
    })

    it("sem a nota que o ligou à partida, o acontecimento fica com o que o mestre escreveu e sem sessão", () => {
        const told = item("a", { machine: content({ title: "a", session: "s", sessionNotes: ["n"] }), edit: { text: "Do mestre" } })
        const { items, lost } = forgetNotes([told], new Set(["n"]))
        expect(items).toMatchObject([{ certainty: "inferred", edit: { text: "Do mestre" }, machine: { title: "a", session: null } }])
        expect(lost.size).toBe(0)
        expect(veilNotes(items[0]!, items, new Set(["n"])).alerts).toEqual([])
    })
})
