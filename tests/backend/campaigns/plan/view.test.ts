import { describe, expect, it } from "vitest"
import { applyPlan } from "@/features/campaigns/plan/commands"
import { planLayout } from "@/features/campaigns/plan/layout"
import { planTree } from "@/features/campaigns/plan/tree"
import type { PlanFactDto } from "@/features/campaigns/plan/types"
import { filterPlan, FOCUS_ZOOM, kindsAt, lineStage, looseFacts, neighborOf, nextSession, planLevel, stageOf, visibleLines } from "@/features/campaigns/plan/view"
import { PLAN_KINDS } from "@/features/campaigns/plan/constants"
import { add, connect, nameOf, P, plan, update } from "./build"

const E = (n: number) => n.toString(16).padStart(24, "0")
const fact = (n: number, refs: string[] = []): PlanFactDto => ({ entryId: E(n), kind: "event", title: `Fato ${n}`, excerpt: "", label: "", refs, masterOnly: false })
const facts = (...list: PlanFactDto[]) => new Map(list.map((item) => [item.entryId, item]))
const story = () => plan(add("a", "chapter"), add("b", "chapter"), add("a1", "session", "a"), add("a2", "session", "a"), add("b1", "session", "b"), add("x", "scene", "a1"), add("y", "scene", "a1"), add("z", "scene", "b1"), connect("x", "z", "fugir"))

describe("níveis de zoom", () => {
    it("aproximar revela mais, e o limite tem margem para não oscilar", () => {
        expect([0.1, 0.4, 0.7, 1.1].map((zoom) => planLevel(zoom))).toEqual(["far", "medium", "near", "detail"])
        expect(planLevel(0.63, "medium")).toBe("medium")
        expect(planLevel(0.68, "medium")).toBe("near")
        expect(planLevel(0.6, "near")).toBe("near")
        expect(planLevel(0.55, "near")).toBe("medium")
        expect(planLevel(0.05, "detail")).toBe("far")
        expect(planLevel(1.2, "far")).toBe("detail")
        expect(kindsAt("far")).toEqual(["chapter"])
    })

    it("o zoom de foco de cada tipo mostra o próprio item, vindo de qualquer nível", () => {
        for (const kind of PLAN_KINDS) for (const zoom of [FOCUS_ZOOM[kind].min, FOCUS_ZOOM[kind].max]) for (const before of ["far", "detail"] as const) expect(kindsAt(planLevel(zoom, before))).toContain(kind)
    })

    it("de longe, a ligação sobe até o capítulo e não se repete", () => {
        const content = story()
        const { lines } = planLayout(content)
        const { byId } = planTree(content)
        const chapters = visibleLines(lines, new Set([P("a"), P("b")]), byId)
        expect(chapters.map((line) => [nameOf(line.from), nameOf(line.to)])).toEqual([["a", "b"]])
        expect(visibleLines(lines, new Set(content.nodes.map((node) => node.id)), byId).find((line) => line.label === "fugir")).toMatchObject({ from: P("x"), to: P("z") })
    })
})

describe("estados", () => {
    it("“Aconteceu” depende da publicação e nunca do plano", () => {
        const content = applyPlan(story(), [update("x", { entryId: E(1), status: "prepared" })])
        const node = content.nodes.find((item) => item.id === P("x"))!
        expect(stageOf(node, facts(fact(1)))).toBe("lived")
        expect(stageOf(node, facts())).toBe("prepared")
        expect(lineStage("lived", "prepared")).toBe("prepared")
        expect(lineStage("prepared", "suggested")).toBe("suggested")
        expect(looseFacts(content, [fact(1), fact(2)]).map((item) => item.entryId)).toEqual([E(2)])
    })

    it("a próxima sessão é a do momento atual ou a primeira que ainda não aconteceu depois dele", () => {
        const lived = facts(fact(1))
        let content = applyPlan(story(), [update("a1", { entryId: E(1) })])
        expect(nextSession(content, lived)?.title).toBe("a2")
        content = applyPlan(content, [{ type: "set-current", id: P("y") }])
        expect(nextSession(content, lived)?.title).toBe("a2")
        expect(nextSession(content, facts())?.title).toBe("a1")
        content = applyPlan(content, [{ type: "set-current", id: P("z") }])
        expect(nextSession(content, lived)?.title).toBe("b1")
        expect(nextSession(plan(add("a", "chapter")), lived)).toBeNull()
    })
})

describe("filtro por entidade", () => {
    it("acha envolvidos, vínculos do marco e citações do que aconteceu, e mantém os lugares", () => {
        const content = applyPlan(story(), [
            update("y", { involved: [E(7)] }),
            update("z", { entryId: E(1) }),
            add("m", "milestone", "a2", { milestone: { conditions: [], choices: [], consequences: [{ id: P("k"), text: "Ele foge", entryIds: [E(7)] }] } }),
        ])
        const { matches, kept } = filterPlan(content, facts(fact(1, [E(7)])), E(7))
        expect([...matches].map(nameOf).sort()).toEqual(["m", "y", "z"])
        expect([...kept].map(nameOf).sort()).toEqual(["a", "a1", "a2", "b", "b1", "m", "y", "z"])
        expect(filterPlan(content, facts(), E(8)).matches.size).toBe(0)
    })
})

describe("setas", () => {
    it("andam pelo desenho: ao lado, para dentro e de volta", () => {
        const content = story()
        const layout = planLayout(content)
        const go = (from: string, direction: Parameters<typeof neighborOf>[3]) => {
            const id = neighborOf(layout, content.nodes, P(from), direction)
            return id && nameOf(id)
        }
        expect(go("a", "right")).toBe("b")
        expect(go("a1", "right")).toBe("a2")
        expect(go("a1", "down")).toBe("x")
        expect(go("x", "down")).toBe("y")
        expect(go("y", "up")).toBe("x")
        expect(go("x", "up")).toBe("a1")
        expect(go("a", "left")).toBeNull()
    })
})
