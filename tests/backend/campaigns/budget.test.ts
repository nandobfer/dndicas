import { describe, expect, it } from "vitest"
import { estimateOf, plannedSplit, splitCommands, suggest, type SessionUnit } from "@/features/campaigns/chapters/sessions"
import { lackingParts, shotOf, timedParts } from "@/features/campaigns/chapters/timing"
import { emptyPart, type ChapterPacing } from "@/features/campaigns/chapters/types"
import { budgetOf, chapterTime, fitOf, partTime, slackOf, timeOptions, timeText, unknownText, type TimedPart } from "@/features/campaigns/format/budget"
import { EMPTY_DEFAULTS } from "@/features/campaigns/format/schema"
import { applyPlan } from "@/features/campaigns/plan/commands"
import { planStorySchema } from "@/features/campaigns/plan/schema"
import { placeOf, timingOf, timingWarning } from "@/features/campaigns/session-prep/timing"
import { emptyBlock, type PrepBlock } from "@/features/campaigns/session-prep/types"
import type { MilestoneBeat } from "@/features/campaigns/structure/constants"
import { mergeItem, type StructureDraft } from "@/features/campaigns/structure/merge"
import { lackingIn, neededBy, partsOf, promoted, timeOf } from "@/features/campaigns/structure/timing"
import { emptyContent, type StructureContent, type StructureItem } from "@/features/campaigns/structure/types"
import { add, P, plan } from "./plan/build"

const row = (id: string, minutes: number | null, required = true): TimedPart => ({ id, title: id, minutes, required })

describe("o tempo da one-shot", () => {
    it("guarda uma folga em cada sessão", () => {
        expect([120, 180, 240, 60, 30].map(slackOf)).toEqual([10, 20, 25, 5, 5])
        expect(budgetOf({ sessions: 1, minutes: 240 })).toEqual({ sessions: 1, minutes: 240, slack: 25, session: 215, total: 215 })
        expect(budgetOf({ sessions: 2, minutes: 180 })).toMatchObject({ session: 160, total: 320 })
    })

    it("o que o mestre não disse continua desconhecido", () => {
        expect(budgetOf({ sessions: 2, minutes: null })).toEqual({ sessions: 2, minutes: null, slack: null, session: null, total: null })
        expect(budgetOf({ sessions: null, minutes: 180 })).toMatchObject({ session: 160, total: null })
        expect(fitOf([row("a", 600)], null)).toMatchObject({ fit: "unknown", over: 0, required: 600 })
        expect([timeText({ sessions: 1, minutes: 240 }), timeText({ sessions: 2, minutes: 180 }), timeText({ sessions: null, minutes: 180 })]).toEqual(["1 sessão de 4h", "2 sessões de 3h", null])
        expect(unknownText({ sessions: 1, minutes: null })).toContain("quanto dura cada sessão")
        expect(unknownText({ sessions: null, minutes: 60 })).toContain("quantas sessões")
        // Sem o tempo do mestre, só o tamanho.
        expect(partTime(60, true)).toBe("1h")
        expect(partTime(60, false)).not.toMatch(/\d/)
        expect(partTime(null, true)).toBe("Sem estimativa")
    })

    it("só o essencial conta como excedente", () => {
        expect(fitOf([row("a", 200), row("b", 90, false)], 215)).toMatchObject({ fit: "fits", over: 0, optional: 90, left: 0 })
        expect(fitOf([row("a", 200), row("b", 90)], 215)).toMatchObject({ fit: "over", over: 75 })
        expect(fitOf([row("a", 60)], 215)).toMatchObject({ fit: "spare", left: 155 })
        expect(fitOf([row("a", 60), row("b", null)], 215)).toMatchObject({ fit: "incomplete", missing: ["b"] })
        // O que já passou não deixa de passar por faltar uma estimativa.
        expect(fitOf([row("a", 300), row("b", null)], 215).fit).toBe("over")
        expect(fitOf([], 215).fit).toBe("incomplete")
    })

    it("propõe mais sessões ou sessões maiores, e nada quando já cabe", () => {
        expect(timeOptions({ sessions: 1, minutes: 240 }, 260)).toEqual([{ sessions: 2, minutes: 240 }, { sessions: 1, minutes: 300 }])
        for (const option of timeOptions({ sessions: 2, minutes: 180 }, 500)) expect(budgetOf(option).total).toBeGreaterThanOrEqual(500)
        expect(timeOptions({ sessions: 1, minutes: 240 }, 215)).toEqual([])
        expect(timeOptions({ sessions: null, minutes: 240 }, 900)).toEqual([])
    })

    it("cada capítulo recebe o que os outros deixaram", () => {
        expect(chapterTime({ sessions: 2, minutes: 180 }, { minutes: 0, sessions: 0 }, 1)).toMatchObject({ sessions: 2, total: 320 })
        expect(chapterTime({ sessions: 2, minutes: 180 }, { minutes: 160, sessions: 1 }, 1)).toMatchObject({ sessions: 1, total: 160 })
        expect(chapterTime({ sessions: 2, minutes: 180 }, { minutes: 0, sessions: 0 }, 2)).toMatchObject({ sessions: 1, total: 160 })
        expect(chapterTime({ sessions: 1, minutes: 180 }, { minutes: 900, sessions: 5 }, 1)).toMatchObject({ sessions: 1, total: 0 })
        const content = plan(add("Um", "chapter"), add("Dois", "chapter"), add("Noite 1", "session", "Um", { session: { minutes: 100, size: null, covers: [] } }))
        expect(shotOf(content, P("Dois"), { ...EMPTY_DEFAULTS, sessions: 2, minutes: 180 })).toMatchObject({ sessions: 1, session: 160, total: 160 })
        // O "se der tempo" do outro capítulo não tira minutos deste; o essencial que passa da sessão dele, sim.
        const beside = (minutes: number, optional: number) => shotOf(plan(add("Um", "chapter"), add("Dois", "chapter"), add("Noite 1", "session", "Um", { session: { minutes: minutes + optional, size: null, covers: [{ id: P("a"), minutes, required: true }, { id: P("b"), minutes: optional, required: false }] } })), P("Dois"), { ...EMPTY_DEFAULTS, sessions: 2, minutes: 240 })
        expect(beside(200, 45)).toMatchObject({ sessions: 1, session: 215, total: 215 })
        expect(beside(200, 0)).toEqual(beside(200, 45))
        expect(beside(245, 0).total).toBe(185)
        expect(shotOf(content, P("Dois"), { ...EMPTY_DEFAULTS, sessions: 2 })).toMatchObject({ session: null, total: null })
    })

    it("dividir uma sessão com uma parte sem estimativa não libera o tempo que as outras já ocupam", () => {
        const defaults = { ...EMPTY_DEFAULTS, sessions: 2, minutes: 240 }
        const part = (name: string, minutes: number | null, required = true) => ({ id: P(name), minutes, required })
        const split = (...covers: ReturnType<typeof part>[]) => {
            const brief = covers.map(({ id }) => ({ id, section: "situation" as const, title: id, text: "", status: "suggested" as const, refs: [], sources: [], entryId: null, ways: [], requires: [] }))
            const before = plan(add("Um", "chapter", null, { brief }), add("Dois", "chapter"), add("Noite 1", "session", "Um", { session: { minutes: 475, size: null, covers } }))
            const after = applyPlan(before, splitCommands(before, P("Noite 1"), covers.length - 1, { id: P("Noite 1b"), title: "Noite 1b" }, new Map()))
            return { sessions: after.nodes.filter((node) => node.kind === "session").map((node) => node.session!.minutes), total: shotOf(after, P("Dois"), defaults).total }
        }
        // 250 + 180 essenciais ocupam as duas noites de 215.
        expect(split(part("cerco", 250), part("feira", 45, false), part("fuga", null), part("torre", 180))).toEqual({ sessions: [null, 180], total: 0 })
        // Só o opcional ficou sem estimativa: o essencial é conhecido, e é ele que conta.
        expect(split(part("cerco", 100), part("feira", null, false), part("torre", 180))).toEqual({ sessions: [null, 180], total: 150 })
        // Pouco tempo conhecido e uma parte essencial sem estimativa: a noite inteira fica reservada.
        expect(split(part("cerco", 100), part("fuga", null), part("torre", 180))).toEqual({ sessions: [null, 180], total: 35 })
        // O mesmo quando a soma da sessão existe, mas deixou uma parte de fora.
        const partial = plan(add("Um", "chapter"), add("Dois", "chapter"), add("Noite 1", "session", "Um", { session: { minutes: 100, size: null, covers: [part("cerco", 100), part("fuga", null)] } }))
        expect(shotOf(partial, P("Dois"), { ...defaults, sessions: 1 }).total).toBe(0)
    })
})

type Over = Partial<StructureContent> & Partial<Pick<StructureItem, "status" | "edit">>
const item = (id: string, kind: StructureItem["kind"], { status = "pending", edit = null, ...content }: Over = {}): StructureItem => ({ id, kind, section: null, machine: { ...emptyContent(id), ...content }, edit, update: null, status, locked: false, target: null, options: [], alerts: [], news: false, applied: null }) as unknown as StructureItem
const marker = (id: string, order: number, minutes: number | null, required: boolean, beat: MilestoneBeat | null = null, over: Over = {}) => item(id, "milestone", { parent: "cap", order, time: { minutes, required, beat }, ...over })

describe("o tempo dentro da proposta", () => {
    const items = [item("cap", "chapter"), marker("b", 2, 30, false), marker("a", 1, 20, true, "opening"), marker("c", 3, 40, true, "climax", { requires: ["b"] }), marker("fora", 4, 500, true, null, { status: "rejected" })]

    it("soma os marcos em ordem, sem os que saíram", () => {
        expect(partsOf(items)).toEqual([row("a", 20), row("b", 30, false), row("c", 40)])
        // Uma proposta anterior, sem tempo, não ganha um valor comum.
        expect(partsOf([item("cap", "chapter"), item("x", "milestone", { parent: "cap" })])).toEqual([row("x", null)])
    })

    it("o caminho essencial não depende do que é opcional, e os momentos-chave nunca são opcionais", () => {
        expect(promoted(items.map((row) => ({ id: row.id, content: row.machine })))).toContain("b")
        expect(neededBy(items, "b")).toBe("c")
        expect(neededBy(items, "a")).toBeNull()
        expect(timeOf({ minutes: 20, required: false, beat: "climax" })).toEqual({ minutes: 20, required: true, beat: "climax" })
        expect(timeOf({ minutes: 20, required: false, beat: "decision" }).required).toBe(false)
    })

    it("diz o que falta para uma aventura completa", () => {
        expect(lackingIn(items)).toEqual({ beats: ["decision", "conclusion"], outcomes: ["victory", "partial", "defeat"] })
        const whole = [...items, marker("d", 5, 5, true, "decision"), marker("e", 6, 5, true, "conclusion"), ...(["victory", "partial", "defeat"] as const).map((outcome) => item(outcome, "ending", { outcome }))]
        expect(lackingIn(whole)).toEqual({ beats: [], outcomes: [] })
        // No capítulo do meio, a aventura não começa nem termina.
        expect(lackingParts([], { first: false, last: false })).toEqual({ beats: ["decision"], outcomes: [] })
        expect(lackingParts([], { first: true, last: true }).outcomes).toHaveLength(3)
    })

    it("mudar só a estimativa não é novidade, e uma leitura sem ela não a apaga", () => {
        const draft = (over: Partial<StructureContent>): StructureDraft => ({ id: "a", kind: "milestone", section: null, content: { ...emptyContent("a"), parent: "cap", order: 1, ...over }, target: null, options: [], alerts: [] }) as unknown as StructureDraft
        const approved = { ...items[2]!, status: "approved" as const }
        expect(mergeItem(approved, draft({ time: { minutes: 55, required: true, beat: "opening" } }))).toMatchObject({ update: null, machine: { time: { minutes: 55 } } })
        expect(mergeItem(approved, draft({}))).toMatchObject({ update: null, machine: { time: { minutes: 20 } } })
        expect(mergeItem({ ...items[2]!, edit: { title: "Meu" } }, draft({ time: { minutes: 55, required: true, beat: null } })).news).toBe(false)
    })
})

describe("a divisão em sessões", () => {
    const unit = (id: string, minutes: number, over: Partial<SessionUnit> = {}): SessionUnit => ({ id, title: id, minutes, stop: 1, requires: [], ...over })
    const shot = (sessions: number | null, minutes: number | null): ChapterPacing => {
        const { session, total } = budgetOf({ sessions, minutes })
        return { minutes, pace: "normal", oneShot: { defaults: { ...EMPTY_DEFAULTS, sessions, minutes }, sessions, session, total } }
    }
    const story = [unit("a", 60), unit("b", 60), unit("c", 60), unit("d", 60), unit("climax", 50, { beat: "climax" }), unit("fim", 10, { beat: "conclusion" })]

    it("a quantidade prevista vem primeiro; a que o tempo pede, depois", () => {
        const [planned, free, ...rest] = suggest(story, shot(1, 180))
        expect(rest).toEqual([])
        expect(planned).toEqual([story.map(({ id }) => id)])
        expect(free).toHaveLength(2)
        expect(suggest(story, shot(2, 180))).toHaveLength(1)
        expect(suggest(story, shot(2, 180))[0]).toHaveLength(2)
    })

    it("clímax e conclusão ficam juntos na última sessão, e o opcional não força outra", () => {
        for (const division of suggest([...story.slice(0, 5), unit("eco", 200), unit("fim", 10, { beat: "conclusion" })], shot(2, 180))) expect(division.at(-1)).toEqual(expect.arrayContaining(["climax", "fim"]))
        expect(suggest([unit("a", 100), unit("b", 400, { required: false }), unit("fim", 50, { beat: "conclusion" })], shot(1, 180))).toHaveLength(1)
    })

    it("com o clímax cedo demais para a quantidade prevista, saem menos sessões em vez de separá-lo do fim", () => {
        const early = [unit("a", 60), unit("climax", 60, { beat: "climax" }), unit("eco", 60), unit("fim", 60, { beat: "conclusion" })]
        for (const minutes of [120, null]) for (const division of suggest(early, shot(3, minutes))) expect(division.at(-1)).toEqual(expect.arrayContaining(["climax", "eco", "fim"]))
        expect(suggest(early, shot(3, 120))[0]).toHaveLength(2)
        expect(suggest(early.slice(1), shot(2, 120))).toEqual([[["climax", "eco", "fim"]]])
        expect(plannedSplit(early, 3)).toEqual({ count: 2, short: "ending" })
        expect(plannedSplit(early, 2)).toEqual({ count: 2, short: null })
        expect(plannedSplit(story.slice(0, 2), 5)).toEqual({ count: 2, short: "parts" })
    })

    it("a sessão guarda a prioridade de cada parte, e o que ninguém estimou não ganha minutos", () => {
        const units = new Map([unit("a", 60, { required: true }), unit("b", 45, { required: false }), unit("c", 30, { required: true, guess: true })].map((row) => [row.id, row]))
        expect(estimateOf(["a", "b", "c"], units, { minutes: 180, pace: "normal" })).toMatchObject({ minutes: 105, covers: [{ id: "a", minutes: 60, required: true }, { id: "b", minutes: 45, required: false }, { id: "c", minutes: null, required: true }] })
    })

    it("sem partes para todas as sessões, saem menos; sem a duração, divide por igual", () => {
        expect(suggest(story.slice(0, 2), shot(5, 180))[0]).toHaveLength(2)
        expect(suggest(story, shot(2, null))).toHaveLength(1)
        expect(suggest(story, shot(2, null))[0]).toHaveLength(2)
        expect(suggest([], shot(2, 180))).toEqual([])
    })

    it("o ritmo do grupo entra na conta, e o que ninguém estimou fica sem número", () => {
        const parts = [{ id: "a", content: { ...emptyPart("a"), minutes: 60, required: true } }, { id: "b", content: emptyPart("b") }]
        expect(timedParts([unit("a", 60), unit("b", 60)], parts, "calm").map(({ minutes, required }) => [minutes, required])).toEqual([[75, true], [null, true]])
    })
})

describe("o roteiro", () => {
    const scene = (id: string, minutes: number, required = true) => ({ sceneId: id, removed: false, content: { ...emptyBlock("pace"), minutes, required } }) as unknown as PrepBlock

    it("não deixa as cenas passarem da folga; na convencional, a conta é a de antes", () => {
        const blocks = [scene("a", 120), scene("b", 100)]
        const shot = timingOf(["a", "b"], blocks, { minutes: 240 }, true)
        expect(shot).toMatchObject({ slack: 25, fit: "over", required: 220 })
        expect(timingWarning(shot)).toContain("5 min a mais do que cabe com a folga")
        expect(timingOf(["a", "b"], blocks, { minutes: 240 })).toEqual({ required: 220, optional: 0, target: 240, missing: 0, fit: "ok" })
        const open = timingOf(["a", "b"], blocks, { minutes: null }, true)
        expect(open).toEqual({ required: 220, optional: 0, target: null, missing: 0, fit: "unknown" })
        expect(timingWarning(open)).toBe("Não dá para saber se cabe: diga quanto dura cada sessão.")
        expect(timingOf(["a", "b"], blocks, { minutes: null }).fit).toBeNull()
    })

    it("sabe qual é a última sessão da aventura", () => {
        const content = plan(add("Um", "chapter"), add("Dois", "chapter"), add("N1", "session", "Um"), add("N2", "session", "Dois"))
        expect(placeOf(content, P("N1"), 2)).toEqual({ at: 1, of: 2, last: false })
        expect(placeOf(content, P("N2"), 2)).toEqual({ at: 2, of: 2, last: true })
        // O capítulo seguinte ainda sem sessões também é continuação.
        expect(placeOf(plan(add("Um", "chapter"), add("Dois", "chapter"), add("N1", "session", "Um")), P("N1"), 1)).toEqual({ at: 1, of: 2, last: false })
        expect(placeOf(content, P("nada"), 2)).toBeNull()
    })
})

it("os desfechos gravados antes continuam válidos, e os novos podem dizer o tipo", () => {
    const ending = { id: P("fim"), title: "A paz", text: "" }
    const story = (over: object) => ({ synopsis: "", premise: "", context: "", tone: "", conflict: "", endings: [{ ...ending, ...over }] })
    expect(planStorySchema.safeParse(story({})).success).toBe(true)
    expect(planStorySchema.safeParse(story({ outcome: "partial" })).success).toBe(true)
    expect(planStorySchema.safeParse(story({ outcome: "outro" })).success).toBe(false)
})
