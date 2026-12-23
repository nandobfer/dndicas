import { describe, expect, it } from "vitest"
import { applyPlan } from "@/features/campaigns/plan/commands"
import { planDrop, planLayout, type PlanBox, type PlanLayout } from "@/features/campaigns/plan/layout"
import { impossibleNodes, planIssues } from "@/features/campaigns/plan/reachability"
import { planTree } from "@/features/campaigns/plan/tree"
import type { PlanContent } from "@/features/campaigns/plan/types"
import { add, all, any, connect, P, plan, remove, update } from "./build"

const box = (layout: PlanLayout, name: string) => layout.boxes.get(P(name))!
const overlaps = (a: PlanBox, b: PlanBox) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

function expectTidy(content: PlanContent, layout: PlanLayout) {
    const tree = planTree(content)
    for (const node of content.nodes) {
        const own = layout.boxes.get(node.id)!
        for (const sibling of tree.childrenOf(node.parentId)) if (sibling.id !== node.id) expect(overlaps(own, layout.boxes.get(sibling.id)!), `${node.title} × ${sibling.title}`).toBe(false)
        const parent = node.parentId && layout.boxes.get(node.parentId)
        if (parent) expect(own.x >= parent.x && own.y >= parent.y && own.x + own.width <= parent.x + parent.width && own.y + own.height <= parent.y + parent.height, `${node.title} fora do lugar`).toBe(true)
    }
}

/** a → (b | b2) → marco em c; d depois. */
const routes = () => plan(add("a", "chapter"), add("b", "chapter"), add("b2", "chapter"), add("c", "chapter"), add("d", "chapter"), add("marco", "milestone", "c"), connect("a", "b"), connect("a", "b2"), connect("b", "marco"), connect("b2", "marco"))

describe("posições", () => {
    it("sem caminhos, os capítulos formam uma linha da esquerda para a direita", () => {
        const layout = planLayout(plan(add("a", "chapter"), add("b", "chapter"), add("c", "chapter")))
        expect(new Set(["a", "b", "c"].map((name) => box(layout, name).y)).size).toBe(1)
        expect(box(layout, "a").x).toBeLessThan(box(layout, "b").x)
        expect(box(layout, "b").x).toBeLessThan(box(layout, "c").x)
        expect(layout.lines.map((line) => line.kind)).toEqual(["sequence", "sequence"])
    })

    it("duas rotas correm em paralelo e se reúnem", () => {
        const content = routes()
        const layout = planLayout(content)
        expect(box(layout, "b").x).toBe(box(layout, "b2").x)
        expect(box(layout, "b").y).toBeLessThan(box(layout, "b2").y)
        expect(box(layout, "c").x).toBeGreaterThan(box(layout, "b").x)
        expect(box(layout, "c").y).toBe(box(layout, "a").y)
        expect(box(layout, "d").x).toBeGreaterThan(box(layout, "c").x)
        expectTidy(content, layout)
    })

    it("a rota que ficou fora de um reencontro desenhado termina no próprio destino", () => {
        const names = ["início", "ponte", "floresta", "caverna", "castelo", "trono"]
        const split = plan(...names.map((name) => add(name, "chapter")), connect("início", "ponte"), connect("início", "floresta"), connect("início", "caverna"))
        const from = (content: PlanContent, name: string) => planLayout(content).lines.filter((line) => line.from === P(name)).map((line) => line.to)
        expect(from(split, "caverna"), "sem reencontro desenhado, as três se unem").toEqual([P("castelo")])
        const joined = applyPlan(split, [connect("ponte", "castelo"), connect("floresta", "castelo")])
        expect(from(joined, "caverna")).toEqual([])
        expect(from(joined, "castelo")).toEqual([P("trono")])
        const single = applyPlan(split, [connect("ponte", "castelo")])
        expect(from(single, "caverna"), "uma rota só não é reencontro").toEqual([P("trono")])
    })

    it("no Mapa, alternativas que chegam no primeiro item de capítulos diferentes também não se seguem", () => {
        const content = plan(
            ...["início", "ponte", "floresta", "caverna", "castelo"].flatMap((name) => [add(name, "chapter"), add(`s ${name}`, "session", name)]),
            ...["ponte", "floresta", "caverna"].map((name) => connect("s início", `s ${name}`)),
            connect("s ponte", "s castelo"),
            connect("s floresta", "s castelo"),
        )
        const layout = planLayout(content)
        const natural = layout.lines.filter((line) => line.kind === "sequence").map((line) => `${line.from}>${line.to}`)
        for (const pair of [["ponte", "floresta"], ["floresta", "caverna"], ["caverna", "castelo"]] as const) expect(natural).not.toContain(`${P(pair[0])}>${P(pair[1])}`)
        expect(new Set(["ponte", "floresta", "caverna"].map((name) => box(layout, name).x)).size).toBe(1)
        expectTidy(content, layout)
    })

    it("o reencontro de rotas de dentro não encerra a rota de fora", () => {
        const names = ["início", "norte", "n1", "n2", "sul", "torre", "fim"]
        const content = plan(...names.map((name) => add(name, "chapter")), connect("início", "norte"), connect("início", "sul"), connect("norte", "n1"), connect("norte", "n2"), connect("n1", "torre"), connect("n2", "torre"))
        expect(planLayout(content).lines.filter((line) => line.to === P("fim")).map((line) => line.from)).toEqual([P("sul"), P("torre")])
    })

    it("a alternativa de um marco também abre a rota", () => {
        const content = applyPlan(plan(add("a", "chapter"), add("b", "chapter"), add("c", "chapter")), [
            add("escolha", "milestone", "a", { milestone: { conditions: [], choices: [{ id: P("o1"), text: "Trair", entryIds: [], targetId: P("b") }, { id: P("o2"), text: "Salvar", entryIds: [], targetId: P("c") }], consequences: [] } }),
        ])
        const layout = planLayout(content)
        expect(box(layout, "b").x).toBe(box(layout, "c").x)
        expect(layout.lines.filter((line) => line.kind === "choice").map((line) => line.label)).toEqual(["Trair", "Salvar"])
    })

    it("o mesmo plano dá o mesmo desenho, em qualquer ordem de gravação, e a volta não move ninguém", () => {
        const content = routes()
        const shuffled = { ...content, nodes: [...content.nodes].reverse() }
        expect([...planLayout(shuffled).boxes].sort()).toEqual([...planLayout(content).boxes].sort())
        const looped = planLayout(applyPlan(content, [connect("d", "a")]))
        expect([...looped.boxes]).toEqual([...planLayout(content).boxes])
        expect(looped.lines.find((line) => line.id === P("d>a"))?.back).toBe(true)
    })

    it("um plano grande e cheio de rotas continua sem sobreposição", () => {
        const commands = Array.from({ length: 12 }, (_, i) => [
            add(`c${i}`, "chapter"),
            ...Array.from({ length: 4 }, (_, j) => [add(`c${i}s${j}`, "session", `c${i}`), ...Array.from({ length: 5 }, (_, k) => add(`c${i}s${j}e${k}`, "scene", `c${i}s${j}`)), add(`c${i}s${j}f`, "event", `c${i}s${j}e0`), connect(`c${i}s${j}e0`, `c${i}s${j}e1`), connect(`c${i}s${j}e0`, `c${i}s${j}e2`)]).flat(),
            ...(i > 1 ? [connect(`c${i - 2}`, `c${i}`), connect(`c${i - 1}`, `c${i}`)] : []),
        ]).flat()
        const content = plan(...commands)
        const layout = planLayout(content)
        expect(layout.boxes.size).toBe(content.nodes.length)
        expectTidy(content, layout)
    })

    it("a faixa do arco atravessa os capítulos dele e só preenche os que têm algo", () => {
        const [one, two] = [P("arco-1"), P("arco-2")]
        const content = plan(
            { type: "arc-add", arc: { id: one, title: "Um", color: "#8B5CF6", summary: "" } },
            { type: "arc-add", arc: { id: two, title: "Dois", color: "#10B981", summary: "" } },
            add("a", "chapter"),
            add("b", "chapter"),
            add("c", "chapter"),
            add("s", "session", "a", { arcIds: [one] }),
            update("c", { arcIds: [one] }),
            update("b", { arcIds: [two] }),
        )
        const layout = planLayout(content)
        const [first, second] = layout.arcs
        expect(first).toMatchObject({ id: one, count: 2, x: box(layout, "a").x })
        expect(first!.segments).toHaveLength(2)
        expect(first!.x + first!.width).toBe(box(layout, "c").x + box(layout, "c").width)
        expect(overlaps(first!, second!)).toBe(false)
        expect(first!.y + first!.height).toBeLessThan(0)
    })
})

describe("soltar um item", () => {
    it("entra no lugar mais interno que aceita o tipo, na posição do ponto", () => {
        const content = plan(add("a", "chapter"), add("b", "chapter"), add("s1", "session", "a"), add("s2", "session", "b"), add("x", "scene", "s1"), add("y", "scene", "s2"))
        const layout = planLayout(content)
        const y = box(layout, "y")
        expect(planDrop(content, layout, P("x"), { x: y.x + 10, y: y.y + y.height + 4 })).toEqual({ parentId: P("s2"), index: 1 })
        expect(planDrop(content, layout, P("x"), { x: y.x + 10, y: y.y + 2 })).toEqual({ parentId: P("s2"), index: 0 })
        const b = box(layout, "b")
        expect(planDrop(content, layout, P("s1"), { x: b.x + b.width - 2, y: b.y + 5 })).toEqual({ parentId: P("b"), index: 1 })
        expect(planDrop(content, layout, P("a"), { x: b.x + b.width, y: 0 })).toEqual({ parentId: null, index: 1 })
        expect(planDrop(content, layout, P("x"), { x: -500, y: -500 })).toBeNull()
    })
})

describe("avisos", () => {
    const kinds = (content: PlanContent) => planIssues(content).map((issue) => issue.kind)

    it("exigir algo que vem depois só avisa; “qualquer uma” com algo antes não avisa", () => {
        const content = plan(add("a", "chapter"), add("b", "chapter"), add("c", "chapter"))
        const late = applyPlan(content, [update("b", { requires: [all("c")] })])
        expect(planIssues(late)).toEqual([{ nodeId: P("b"), kind: "late", text: "“b” exige “c”, que vem depois na história." }])
        expect(kinds(applyPlan(content, [update("b", { requires: [any("a", "c")] })]))).toEqual([])
    })

    it("exigir duas alternativas do mesmo ponto avisa; exigir uma delas, não", () => {
        const content = applyPlan(routes(), [
            connect("a", "b", "norte"),
            connect("a", "b2", "sul"),
            update("marco", { requires: [all("b", "b2")] }),
        ])
        expect(planIssues(content)).toEqual([{ nodeId: P("marco"), kind: "exclusive", text: "“marco” exige “b” e “b2”, que são alternativas de “a”." }])
        expect(kinds(applyPlan(content, [update("marco", { requires: [any("b", "b2")] })]))).toEqual([])
    })

    it("a exclusão que quebra uma dependência é aceita e deixa o aviso no item", () => {
        const content = plan(add("a", "chapter"), add("b", "chapter"), add("c", "chapter"), update("c", { requires: [any("a", "b")] }), update("b", { requires: [all("c")] }))
        expect(impossibleNodes(content).size).toBe(0)
        const after = applyPlan(content, [remove("a")])
        expect(planIssues(after)[0]).toMatchObject({ kind: "impossible", text: expect.stringContaining("“b” exige “c”, que exige “b”") })
    })
})
