import { describe, expect, it } from "vitest"
import { impactsOf } from "@/features/campaigns/chapters/impacts"
import { mergeParts, type PartDraft } from "@/features/campaigns/chapters/merge"
import { blockMark, changedOutside, contentAfter, milestoneMark, placesOf, previewChapter, takesUpdate, unitsOf } from "@/features/campaigns/chapters/preview"
import { draftSessions, fitSessions, heldUnits } from "@/features/campaigns/chapters/sessions"
import { effectivePart, emptyPart, type ChapterPart, type PartContent, type SessionDraft } from "@/features/campaigns/chapters/types"
import { applyPlan } from "@/features/campaigns/plan/commands"
import type { PlanBlock } from "@/features/campaigns/plan/schema"
import { add, all, connect, node, P, plan, update } from "../plan/build"

const ENTRY = "a".repeat(24)
const seg = (text: string) => ({ text, origin: "ai" as const, sources: [] })
const content = (title: string, over: Partial<PartContent> = {}): PartContent => ({ ...emptyPart(title), ...over })
const part = (name: string, over: Partial<ChapterPart> = {}): ChapterPart => ({ id: P(name), kind: "block", section: "situation", machine: content(name), edit: null, update: null, news: false, alerts: [], status: "pending", locked: false, target: "new", options: [], last: null, ...over })
const draft = (title: string, over: Partial<PartDraft> = {}, body: Partial<PartContent> = {}): PartDraft => ({ id: null, kind: "block", section: "situation", content: content(title, body), alerts: [], target: "new", options: [], ...over })
const block = (name: string, over: Partial<PlanBlock> = {}): PlanBlock => ({ id: P(name), section: "situation", title: name, text: "", entryId: null, ways: [], requires: [], ...over })
const create = (row: PartDraft) => `novo:${row.content.title}`

describe("preparar o capítulo de novo", () => {
    const next = (title: string) => draft(title, {}, { segments: [seg("nova")] })

    it("sem edição acompanha; editada guarda o texto do mestre e avisa", () => {
        const [a, b] = mergeParts([part("a"), part("b", { edit: { segments: [seg("minha")] } })], [next("a"), next("b")], create)
        expect(a).toMatchObject({ id: P("a"), news: false, machine: { segments: [{ text: "nova" }] } })
        expect(b).toMatchObject({ news: true })
        expect(effectivePart(b!).segments[0]!.text).toBe("minha")
    })

    it("aplicada vira atualização sugerida; bloqueada, recusada e vivida não mudam", () => {
        const parts = [part("a", { status: "approved" }), part("b", { locked: true }), part("c", { status: "rejected" }), part("d", { status: "approved" })]
        const after = mergeParts(parts, ["a", "b", "c", "d"].map(next), create, new Set([P("d")]))
        expect(after[0]).toMatchObject({ update: { segments: [{ text: "nova" }] } })
        expect(after.slice(1)).toEqual(parts.slice(1))
    })

    it("ficha já aplicada é um registro da campanha e não recebe atualização", () => {
        const applied = part("npc", { kind: "npc", section: null, status: "approved" })
        expect(mergeParts([applied], [draft("npc", { kind: "npc", section: null }, { segments: [seg("nova")] })], create)).toEqual([applied])
        expect(mergeParts([applied], [], create)).toEqual([applied])
    })

    it("a decisão sobre uma atualização vale enquanto ela for a mesma", () => {
        const decided = part("a", { status: "approved", update: { segments: [seg("nova")] }, take: false })
        expect(mergeParts([decided], [next("a")], create)[0]!.take).toBe(false)
        expect(mergeParts([decided], [draft("a", {}, { segments: [seg("outra")] })], create)[0]!.take).toBeUndefined()
    })

    it("o que não voltou sai só se o mestre não mexeu", () => {
        const after = mergeParts([part("a"), part("b", { edit: { title: "B" } }), part("c", { status: "approved" }), part("d", { locked: true })], [], create)
        expect(after.map((row) => [row.id, row.alerts])).toEqual([[P("b"), ["gone"]], [P("c"), ["gone"]], [P("d"), []]])
    })

    it("a situação inicial é uma só; situações com outro nome são outras", () => {
        const parts = [part("x", { section: "opening" }), part("y")]
        const after = mergeParts(parts, [draft("Chegada", { section: "opening" }), draft("Emboscada")], create)
        expect(after.map((row) => row.id)).toEqual([P("x"), "novo:Emboscada"])
    })

    it("as abordagens continuam com o mesmo id quando o texto é o mesmo", () => {
        const way = (id: string) => ({ ...seg("Negociar"), id, entry: null })
        const applied = part("a", { status: "approved", machine: content("a", { ways: [way("1")] }) })
        expect(mergeParts([applied], [draft("a", {}, { ways: [way("2")] })], create)[0]!.update).toBeNull()
    })
})

/** Entradas marcadas "Já aconteceu na história". */
const LIVED = new Set([ENTRY])

describe("onde cada parte está no plano", () => {
    const base = plan(add("cap", "chapter", null, { brief: [block("igual"), block("mudou", { text: "do mestre" })] }), add("m", "milestone", "cap"), add("vivido", "milestone", "cap", { entryId: ENTRY }))
    const approved = (name: string, over: Partial<ChapterPart> = {}) => part(name, { status: "approved", update: { segments: [seg("nova")] }, last: blockMark(block(name)), ...over })
    const parts = [part("nova"), approved("igual"), approved("mudou"), approved("tirada"), approved("m", { kind: "milestone", section: null, last: milestoneMark(node(base, "m")) }), approved("vivido", { kind: "milestone", section: null })]

    it("reconhece igual, mudada, tirada e vivida", () => {
        expect([...placesOf(parts, base, P("cap"), LIVED).values()]).toEqual(["new", "same", "changed", "removed", "same", "lived"])
    })

    it("o vínculo com uma entrada desmarcada não conta como vivido", () => {
        expect(placesOf(parts, base, P("cap"), new Set()).get(P("vivido"))).not.toBe("lived")
    })

    it("a atualização só entra sozinha onde não há texto do mestre", () => {
        expect(takesUpdate(approved("a"), "same")).toBe(true)
        expect(takesUpdate(approved("a"), "changed")).toBe(false)
        expect(takesUpdate(approved("a", { take: true }), "changed")).toBe(true)
        expect(takesUpdate(approved("a", { take: false }), "same")).toBe(false)
        expect(takesUpdate(approved("a", { edit: { title: "x" } }), "same")).toBe(false)
        for (const place of ["removed", "lived"] as const) expect(takesUpdate(approved("a", { take: true }), place)).toBe(false)
        expect(contentAfter(approved("a"), "removed")).toBeNull()
    })

    it("a prévia lista só o que muda e segura a ficha com homônimo", () => {
        const cast = [part("duque", { kind: "npc", section: null, target: null }), part("guilda", { kind: "faction", section: null }), part("torre", { kind: "location", section: null, target: `entry:${ENTRY}` })]
        const preview = previewChapter(base, P("cap"), [...parts, ...cast], [{ id: P("s"), title: "S", summary: "", covers: [P("nova")] }], LIVED)
        expect(preview.blocked).toEqual([P("duque")])
        expect(preview.changes).toEqual([`use:${P("duque")}`, `sheet:${P("guilda")}`, `use:${P("torre")}`, `add:${P("nova")}`, `update:${P("igual")}`, `update:${P("m")}`, `session:${P("s")}`])
        expect(preview.counts).toEqual({ sheets: 1, added: 1, updated: 2, sessions: 1 })
    })

    it("trocar só a ordem das sessões também é mudança", () => {
        const session = { minutes: null, size: null, covers: [] }
        const divided = plan(add("cap", "chapter"), ...["s1", "s2", "s3"].map((name) => add(name, "session", "cap", { session })))
        const order = (...names: string[]) => previewChapter(divided, P("cap"), [], names.map((name) => ({ id: P(name), title: name, summary: "", covers: [] })), LIVED).changes
        expect(order("s1", "s2", "s3")).toEqual([])
        expect(order("s2", "s1", "s3")).toEqual([`session:${P("s1")}`])
        expect(order("s3", "s1", "s2")).toEqual([`session:${P("s1")}`, `session:${P("s2")}`])
        // Uma sessão nova no meio não muda o lugar das outras.
        expect(order("s1", "nova", "s2", "s3")).toEqual([`session:${P("nova")}`])
    })

    it("acusa a sessão que sairia e está ligada a outro capítulo", () => {
        const session = { minutes: null, size: null, covers: [] }
        const choice = { conditions: [], choices: [{ id: P("op"), text: "Voltar", entryIds: [], targetId: P("s2") }], consequences: [] }
        const linked = (...more: Parameters<typeof plan>) => plan(add("cap", "chapter"), add("s1", "session", "cap", { session }), add("s2", "session", "cap", { session }), add("dentro", "milestone", "cap"), add("fora", "chapter"), add("marco", "milestone", "fora"), ...more)
        const tied = (content: ReturnType<typeof plan>) => previewChapter(content, P("cap"), [], [{ id: P("s1"), title: "s1", summary: "", covers: [] }], LIVED).tied
        expect(tied(linked(connect("s1", "s2"), update("dentro", { requires: [all("s2")] })))).toEqual([])
        expect(tied(linked(connect("s1", "fora")))).toEqual([])
        expect(tied(linked(update("fora", { requires: [all("s2")] })))).toEqual([{ session: "s2", by: "fora" }])
        expect(tied(linked(update("marco", { milestone: choice })))).toEqual([{ session: "s2", by: "marco" }])
        expect(tied(linked(connect("s2", "fora")))).toEqual([{ session: "s2", by: "fora" }])
    })
})

describe("unidades das sessões", () => {
    it("o marco vem depois da situação que ele encerra, e o vivido não entra", () => {
        const base = plan(add("cap", "chapter"), add("v", "milestone", "cap", { entryId: ENTRY }))
        const milestone = (name: string, order: number, parent: string | null, over: Partial<ChapterPart> = {}) => part(name, { kind: "milestone", section: null, machine: content(name, { order, parent: parent && P(parent) }), ...over })
        const parts = [milestone("solto", 0, null), milestone("fim-a", 1, "a"), part("b", { machine: content("b", { order: 2 }) }), part("a", { machine: content("a", { order: 1, minutes: 45 }) }), milestone("v", 0, "a", { status: "approved" }), part("abertura", { section: "opening" })]
        const units = unitsOf(parts, placesOf(parts, base, P("cap"), LIVED))
        expect(units.map((unit) => unit.id)).toEqual(["a", "fim-a", "b", "solto"].map(P))
        expect(units[0]!.minutes).toBe(45)
    })

    const unit = (id: string) => ({ id, title: id, minutes: 60, stop: 1, requires: [] })
    const session = (id: string, ...covers: string[]): SessionDraft => ({ id, title: id, summary: "", covers })

    it("sai o que o mestre recusou e o novo fica junto do vizinho anterior", () => {
        expect(fitSessions([session("s1", "a", "x"), session("s2", "x"), session("s3", "c")], ["z", "a", "b", "c"].map(unit)).map((row) => [row.id, row.covers])).toEqual([["s1", ["z", "a", "b"]], ["s3", ["c"]]])
    })

    it("a sessão que já existe continua a mesma no grupo que mais herdou dela", () => {
        const units = new Map(["a", "b", "c", "d"].map((id) => [id, unit(id)]))
        const next = draftSessions([["a"], ["b", "c"], ["d"]], [session("s1", "b", "c", "d")], [session("nome", "a")], units, () => "nova")
        expect(next.map((row) => row.id)).toEqual(["nova", "s1", "nova"])
        expect(next.map((row) => row.title)).toEqual(["nome", "b", "d"])
    })

    it("o que o mestre pôs numa sessão dele, ou numa que já começou, não muda de lugar", () => {
        const estimate = { minutes: null, size: null, covers: [{ id: P("sit"), minutes: null }] }
        const base = plan(add("cap", "chapter", null, { brief: [block("sit")] }), add("dele", "session", "cap"), add("m1", "milestone", "dele"), add("ia", "session", "cap", { session: { ...estimate, covers: [] } }), add("m2", "milestone", "ia"), add("jogada", "session", "cap", { entryId: ENTRY, session: estimate }))
        const held = heldUnits(base, P("cap"), LIVED)
        expect([held.has(P("m1")), held.has(P("m2")), held.has(P("sit"))]).toEqual([true, false, true])
    })
})

describe("os outros capítulos", () => {
    const base = plan(add("um", "chapter"), add("dois", "chapter", null, { involved: [ENTRY], brief: [block("b2")] }), add("tres", "chapter"), add("quatro", "chapter"), add("vivido", "chapter", null, { entryId: ENTRY, involved: [ENTRY] }), add("m1", "milestone", "um"), add("m3", "milestone", "tres", { requires: [all("m1")] }), connect("um", "dois"))

    it("impactos dizem o motivo e se o capítulo já foi aprofundado, sem mudar o plano", () => {
        const before = JSON.stringify(base)
        const impacts = impactsOf(base, P("um"), new Set([ENTRY]), LIVED, [{ chapterId: P("quatro"), reason: "O duque foge." }, { chapterId: "outro", reason: "x" }])
        expect(impacts).toMatchObject([
            { title: "dois", prepared: true, entries: [ENTRY] },
            { title: "tres", prepared: false, reasons: ["“m3” depende de “m1”."] },
            { title: "quatro", reasons: ["O duque foge."] },
        ])
        expect(JSON.stringify(base)).toBe(before)
    })

    it("qualquer mudança fora do capítulo é reconhecida; dentro dele, não", () => {
        const inside = applyPlan(base, [update("m1", { title: "novo" }), add("s", "session", "um"), update("um", { brief: [block("x")], status: "prepared" })])
        expect(changedOutside(base, inside, P("um"))).toEqual([])
        expect(changedOutside(base, applyPlan(base, [update("dois", { summary: "x" })]), P("um"))).toEqual([P("dois")])
        expect(changedOutside(base, applyPlan(base, [connect("dois", "tres")]), P("um"))).toHaveLength(1)
        expect(changedOutside(base, applyPlan(base, [{ type: "set-current", id: P("um") }]), P("um"))).toEqual(["now"])
        expect(changedOutside(base, applyPlan(base, [update("um", { title: "outro" })]), P("um"))).toEqual([P("um")])
        // Nem a troca de uma sessão por outra do capítulo passa despercebida, se quem muda é de fora.
        const sessions = applyPlan(base, [add("s1", "session", "um"), add("s2", "session", "um"), update("quatro", { requires: [all("s2")] })])
        expect(changedOutside(sessions, applyPlan(sessions, [update("quatro", { requires: [all("s1")] }), { type: "remove", id: P("s2") }]), P("um"))).toEqual([P("quatro")])
    })
})
