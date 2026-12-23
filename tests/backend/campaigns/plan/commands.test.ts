import { describe, expect, it } from "vitest"
import { applyPlan, branchCommands, completePlan, connectCommands, PlanError, splitCommands } from "@/features/campaigns/plan/commands"
import { PLAN_LIMITS } from "@/features/campaigns/plan/constants"
import { planCommandSchema, planCommandsSchema } from "@/features/campaigns/plan/schema"
import { planRoutes, planTree, siblingSources } from "@/features/campaigns/plan/tree"
import type { PlanContent } from "@/features/campaigns/plan/types"
import { add, all, any, childrenOf, connect, move, newId, node, P, plan, remove, update } from "./build"

const arc = { id: P("arco"), title: "A coroa", color: "#8B5CF6", summary: "" }
const base = () =>
    plan(
        { type: "arc-add", arc },
        add("a", "chapter"),
        add("b", "chapter"),
        add("c", "chapter"),
        add("a1", "session", "a"),
        add("a2", "session", "a", { arcIds: [arc.id] }),
        add("cena", "scene", "a2"),
        add("fato", "event", "cena"),
        add("marco", "milestone", "b", { requires: [all("cena")] }),
        connect("cena", "marco", "seguir"),
    )
const refusal = (content: PlanContent, ...commands: Parameters<typeof applyPlan>[1]) => {
    try {
        applyPlan(content, commands)
    } catch (error) {
        if (error instanceof PlanError) return { code: error.code, message: error.message }
        throw error
    }
    return null
}

describe("mover e ordenar", () => {
    it("mover uma sessão leva as cenas e mantém caminhos, arcos e dependências", () => {
        const before = base()
        const after = applyPlan(before, [move("a2", "c")])
        expect(childrenOf(after, "a")).toEqual(["a1"])
        expect(childrenOf(after, "c")).toEqual(["a2"])
        expect(node(after, "cena").parentId).toBe(P("a2"))
        expect(node(after, "fato").parentId).toBe(P("cena"))
        expect(node(after, "a2").arcIds).toEqual([arc.id])
        expect(node(after, "marco").requires).toEqual([all("cena")])
        expect(after.paths).toEqual(before.paths)
    })

    it("a ordem fica sem buracos ao inserir, mover e excluir", () => {
        let content = applyPlan(base(), [add("novo", "chapter", null, {}, 1), move("c", null, 0)])
        expect(childrenOf(content, null)).toEqual(["c", "a", "novo", "b"])
        content = applyPlan(content, [remove("novo")])
        expect(content.nodes.filter((item) => !item.parentId).map((item) => item.order).sort()).toEqual([0, 1, 2])
    })

    it("recusa lugares que a hierarquia não aceita, inclusive dentro de si", () => {
        expect(refusal(base(), move("a1", null))?.message).toBe("Sessão não pode ficar em: raiz do plano.")
        expect(refusal(base(), move("a1", "a2"))?.code).toBe("INVALID_PLAN")
        expect(refusal(base(), move("a", "a"))?.code).toBe("INVALID_PLAN")
        expect(refusal(base(), add("x", "scene", "marco"))?.code).toBe("INVALID_PLAN")
    })

    it("não esconde um caminho dentro do lugar para onde ele leva", () => {
        const content = applyPlan(base(), [connect("cena", "c")])
        expect(refusal(content, move("a2", "c"))?.message).toContain("Remova o caminho antes de mover")
    })
})

describe("excluir", () => {
    it("leva o que está dentro e limpa toda referência, sem mexer no resto", () => {
        const before = applyPlan(base(), [
            add("escolha", "milestone", "a", { milestone: { conditions: [], choices: [{ id: P("op"), text: "Ir", entryIds: [], targetId: P("a2") }], consequences: [] } }),
            update("b", { requires: [any("cena", "a1")] }),
            { type: "set-current", id: P("fato") },
        ])
        const after = applyPlan(before, [remove("a2")])
        expect(after.nodes.map((item) => item.title).sort()).toEqual(["a", "a1", "b", "c", "escolha", "marco"])
        expect(after.paths).toEqual([])
        expect(after.currentNodeId).toBeNull()
        expect(node(after, "marco").requires).toEqual([])
        expect(node(after, "b").requires).toEqual([any("a1")])
        expect(node(after, "escolha").milestone?.choices[0]?.targetId).toBeNull()
        expect(node(after, "a1")).toBe(node(before, "a1"))
    })

    it("excluir um arco só o tira dos itens", () => {
        const after = applyPlan(base(), [{ type: "arc-remove", id: arc.id }])
        expect(node(after, "a2").arcIds).toEqual([])
        expect(after.nodes).toHaveLength(8)
    })
})

describe("lote", () => {
    it("um comando inválido não aplica nada e o original fica intacto", () => {
        const before = base()
        const copy = structuredClone(before)
        expect(refusal(before, update("a", { title: "Mudou" }), remove("fantasma"))?.code).toBe("PLAN_ITEM_MISSING")
        expect(before).toEqual(copy)
    })

    it("recusa id repetido, caminho repetido, caminho para si e entre um lugar e o que está nele", () => {
        for (const command of [add("a", "chapter"), { ...connect("cena", "marco"), path: { id: P("outro"), from: P("cena"), to: P("marco"), label: "" } }, connect("a", "a"), connect("a", "a1")] as const) expect(refusal(base(), command)?.code).toBe("INVALID_PLAN")
        expect(refusal(base(), update("a", { requires: [all("a")] }))?.code).toBe("INVALID_PLAN")
        expect(refusal(base(), update("a", { arcIds: [P("sem-arco")] }))?.code).toBe("PLAN_ITEM_MISSING")
    })

    it("respeita os limites, mas deixa reduzir um plano que já passou deles", () => {
        const many = Array.from({ length: PLAN_LIMITS.nodes }, (_, i) => add(`n${i}`, "chapter"))
        const content = plan(...many)
        expect(refusal(content, add("a-mais", "chapter"))?.code).toBe("PLAN_LIMIT")
        const over = { ...content, nodes: [...content.nodes, { ...content.nodes[0]!, id: P("x1"), order: 600 }, { ...content.nodes[0]!, id: P("x2"), order: 601 }] }
        expect(applyPlan(over, [remove("x1")]).nodes).toHaveLength(PLAN_LIMITS.nodes + 1)
    })

    it("o contrato recusa campos desconhecidos e textos longos demais", () => {
        const parse = (command: unknown) => planCommandsSchema.safeParse({ commands: [command] }).success
        expect(parse(update("a", { title: "Certo" }))).toBe(true)
        expect(parse({ ...update("a", { title: "x" }), revision: 3 })).toBe(false)
        expect(parse({ type: "update", id: P("a"), changes: { order: 3 } })).toBe(false)
        expect(parse(update("a", { summary: "x".repeat(PLAN_LIMITS.text + 1) }))).toBe(false)
    })
})

describe("dependências impossíveis", () => {
    it("recusa a volta direta e diz a cadeia em nomes", () => {
        const content = applyPlan(base(), [update("a", { requires: [all("b")] })])
        expect(refusal(content, update("b", { requires: [all("a")] }))).toEqual({ code: "IMPOSSIBLE_DEPENDENCY", message: "Esta dependência nunca seria cumprida: “a” exige “b”, que exige “a”." })
    })

    it("recusa a volta que passa pelo lugar onde o item está, inclusive ao mover", () => {
        expect(refusal(base(), update("a", { requires: [all("cena")] }))?.message).toMatch(/“a” exige “cena”, que fica em “a2”, que fica em “a”\./)
        const content = applyPlan(base(), [update("c", { requires: [all("cena")] })])
        expect(refusal(content, move("a2", "c"))?.code).toBe("IMPOSSIBLE_DEPENDENCY")
    })

    it("“qualquer uma” com uma rota viável é válida; sem nenhuma, não", () => {
        const content = applyPlan(base(), [update("a", { requires: [all("c")] })])
        expect(refusal(content, update("c", { requires: [any("a", "b")] }))).toBeNull()
        expect(refusal(content, update("c", { requires: [any("a", "a1")] }))?.code).toBe("IMPOSSIBLE_DEPENDENCY")
    })

    it("um caminho que volta a um ponto anterior é aceito", () => {
        expect(applyPlan(base(), [connect("marco", "a")]).paths).toHaveLength(2)
    })

    it("um problema antigo não impede outra edição nem a exclusão", () => {
        const broken = structuredClone(base())
        broken.nodes.find((item) => item.id === P("a"))!.requires = [all("a1")]
        expect(refusal(broken, update("b", { requires: [all("a1")] }))?.code).toBe("IMPOSSIBLE_DEPENDENCY")
        expect(refusal(broken, move("c", null, 0), remove("b"))).toBeNull()
    })
})

describe("ações compostas", () => {
    it("dividir o capítulo leva do ponto escolhido em diante, com arcos e caminhos de saída", () => {
        const before = applyPlan(base(), [update("a", { arcIds: [arc.id], status: "prepared" }), connect("a", "b"), connect("a", "c")])
        const after = applyPlan(before, splitCommands(before, P("a"), P("a2"), { id: P("a-bis"), title: "a-bis" }))
        expect(childrenOf(after, null)).toEqual(["a", "a-bis", "b", "c"])
        expect(childrenOf(after, "a")).toEqual(["a1"])
        expect(childrenOf(after, "a-bis")).toEqual(["a2"])
        expect(node(after, "a-bis")).toMatchObject({ arcIds: [arc.id], status: "prepared" })
        expect(after.paths.filter((path) => path.from === P("a-bis")).map((path) => path.to)).toEqual([P("b"), P("c")])
        expect(after.paths.some((path) => path.from === P("a"))).toBe(false)
    })

    it("abrir outra rota mantém a que já existia", () => {
        const before = base()
        const after = applyPlan(before, branchCommands(before, P("a"), { id: P("b-alt"), title: "b-alt", label: "fugir" }, newId))
        expect(childrenOf(after, null)).toEqual(["a", "b", "b-alt", "c"])
        expect(after.paths.slice(1).map((path) => [path.from, path.to, path.label])).toEqual([
            [P("a"), P("b"), ""],
            [P("a"), P("b-alt"), "fugir"],
        ])
    })

    it("ligar a um item que só seguia a ordem não apaga de onde ele vinha", () => {
        const before = base()
        const after = applyPlan(before, connectCommands(before, { from: P("a"), to: P("c"), label: "atalho" }, newId))
        expect(after.paths.slice(1).map((path) => [path.from, path.to])).toEqual([
            [P("b"), P("c")],
            [P("a"), P("c")],
        ])
        expect(connectCommands(before, { from: P("c"), to: P("b") }, newId)).toHaveLength(1)
    })

    it("abrir outra rota ou reunir não religa sozinho a rota que o mestre deixou fora do reencontro", () => {
        const names = ["início", "ponte", "floresta", "caverna", "castelo"]
        const before = plan(...names.map((name) => add(name, "chapter")), connect("início", "ponte"), connect("início", "floresta"), connect("início", "caverna"), connect("ponte", "castelo"), connect("floresta", "castelo"))
        const added = applyPlan(before, branchCommands(before, P("caverna"), { id: P("gruta"), title: "gruta" }, newId))
        expect(added.paths.slice(before.paths.length).map((path) => [path.from, path.to])).toEqual([[P("caverna"), P("gruta")]])
        const joined = applyPlan(before, connectCommands(before, { from: P("caverna"), to: P("castelo") }, newId))
        expect(joined.paths.slice(before.paths.length).map((path) => [path.from, path.to])).toEqual([[P("caverna"), P("castelo")]])
    })

    it("ligar a partir de outro capítulo grava só o caminho pedido, e a cena continua livre para mudar de lugar", () => {
        const base = plan(add("um", "chapter"), add("dois", "chapter"), add("um-s", "session", "um"), add("dois-s", "session", "dois"), add("dois-c", "scene", "dois"))
        const choice = add("um-m", "milestone", "um", { milestone: { conditions: [], choices: [{ id: P("ir"), text: "Ir", entryIds: [], targetId: P("dois-c") }], consequences: [] } })
        for (const before of [base, applyPlan(base, [choice])]) {
            const after = applyPlan(before, connectCommands(before, { from: P("um-s"), to: P("dois-c") }, newId))
            expect(after.paths.map((path) => [path.from, path.to])).toEqual([[P("um-s"), P("dois-c")]])
            const tree = planTree(after)
            expect(siblingSources(tree.childrenOf(P("dois")), planRoutes(after), tree).get(P("dois-c"))).toEqual([P("dois-s")])
            expect(node(applyPlan(after, [move("dois-c", "dois-s")]), "dois-c").parentId).toBe(P("dois-s"))
        }
    })

    it("uma rota que volta ao destino não faz ele perder de onde vinha", () => {
        const before = plan(add("x", "chapter"), add("a", "chapter"), add("b", "chapter"), add("c", "chapter"), add("c1", "milestone", "c", { milestone: { conditions: [], choices: [{ id: P("volta"), text: "Voltar", entryIds: [], targetId: P("b") }], consequences: [] } }), connect("c", "b"))
        const sources = (content: PlanContent) => siblingSources(planTree(content).childrenOf(null), planRoutes(content), planTree(content)).get(P("b"))
        expect(sources(before)).toEqual([P("a")])
        const after = applyPlan(before, connectCommands(before, { from: P("x"), to: P("b") }, newId))
        expect(sources(after)).toEqual([P("x"), P("a")])
        expect(after.paths.map((path) => [path.from, path.to])).toEqual([
            [P("c"), P("b")],
            [P("a"), P("b")],
            [P("x"), P("b")],
        ])
    })
})

describe("história e níveis (DND-128)", () => {
    const story = { synopsis: "Uma ilha some.", premise: "", context: "", tone: "", conflict: "", endings: [] }

    it("só o capítulo guarda níveis", () => {
        const content = plan(add("n-cap", "chapter", null, { levels: { from: 1, to: 3 } }), add("n-ses", "session", "n-cap", { levels: { from: 2, to: 2 } }))
        expect(content.nodes.map((item) => item.levels)).toEqual([{ from: 1, to: 3 }, null])
        expect(planCommandSchema.safeParse(update("n-cap", { levels: { from: 5, to: 2 } })).success).toBe(false)
        expect(planCommandSchema.safeParse(update("n-cap", { levels: { from: 1, to: 21 } })).success).toBe(false)
    })

    it("a história entra e sai inteira, sem mexer nos itens", () => {
        const before = plan(add("h-cap", "chapter"))
        const after = applyPlan(before, [{ type: "set-story", story }])
        expect(after).toEqual({ ...before, story })
        expect(applyPlan(after, [{ type: "set-story", story: null }])).toEqual(before)
    })

    it("completa o plano gravado antes, sem perder nada", () => {
        const { story: _story, ...old } = plan(add("v-cap", "chapter", null, { summary: "Antigo" }))
        const nodes = old.nodes.map(({ levels: _levels, ...item }) => item)
        expect(completePlan({ ...old, nodes })).toEqual({ ...old, story: null })
    })
})
