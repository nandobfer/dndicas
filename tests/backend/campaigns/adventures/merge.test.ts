import { describe, expect, it } from "vitest"
import type { PlanFill } from "@/features/campaigns/models/adventures"
import type { PlanRequirement } from "@/features/campaigns/plan/schema"
import type { PlanContent } from "@/features/campaigns/plan/types"
import { mergePlans, newImpossible } from "@/features/campaigns/server/adventures/finish"
import { add, all, any, node, P, plan } from "../plan/build"

/** O Salão veio antes só como lugar, trazendo `came`; está como `mine` no destino e tem `theirs` na origem. */
function filled(mine: PlanRequirement[], theirs: PlanRequirement[], came: string[]) {
    const scenes = ["Salão", "A", "B", "C"].map((name) => add(name, "scene", "Cap"))
    const before = plan(add("Cap", "chapter"), ...scenes)
    before.nodes = before.nodes.map((row) => (row.id === P("Salão") ? { ...row, requires: mine } : row))
    const from = { ...node(before, "Salão"), requires: theirs }
    const after = mergePlans(before, { ...before, nodes: [], arcs: [], paths: [] }, [{ node: from, whole: true }], new Map([[from.id, new Set(came.map(P))]]))
    return node(after, "Salão").requires
}

describe("pré-requisitos de um item completado", () => {
    it("o que ficou de fora volta para o grupo de onde saiu", () => {
        expect(filled([all("A")], [all("A", "B")], ["A"])).toEqual([all("A", "B")])
        expect(filled([any("A"), any("A")], [any("A", "B"), any("A", "C")], ["A"])).toEqual([any("A", "B"), any("A", "C")])
        expect(filled([], [all("A", "B")], [])).toEqual([all("A", "B")])
    })
    it("o que o mestre tirou não volta, e o que ele pôs fica", () => {
        expect(filled([], [all("A")], ["A"])).toEqual([])
        expect(filled([all("A", "C")], [all("A", "B")], ["A"])).toEqual([all("A", "C", "B")])
        expect(filled([all("C")], [all("A", "B")], ["A"])).toEqual([all("C"), all("B")])
        // Quem desfez a escolha entre dois não ganha uma exigência mais dura no lugar.
        expect(filled([], [any("A", "B")], ["A"])).toEqual([])
    })
    it("um grupo desfeito não toma o lugar do que ficou", () => {
        expect(filled([any("A")], [any("A", "C"), any("A", "B")], ["A", "C"])).toEqual([any("A", "B")])
    })
})

describe("exigências que nunca se cumprem", () => {
    const scene = (name: string, ...needs: string[]) => add(name, "scene", "Cap", needs.length ? { requires: [all(...needs)] } : {})
    const cap = add("Cap", "chapter")
    const none = { nodes: [], arcs: [], paths: [] }
    /** `original`: o que já nunca acontecia no plano inteiro da origem. */
    const join = (before: PlanContent, content: PlanContent, fills: PlanFill[] = [], original: string[] = []) => newImpossible(before, mergePlans(before, content, fills), { content, fills, impossible: original.map(P) })

    it("a volta criada ao completar é apontada em nomes", () => {
        const before = plan(cap, scene("Salão"), scene("A", "Salão"))
        const incoming = { ...before, ...none, nodes: [{ ...node(plan(cap, scene("A"), scene("B", "A")), "B"), order: 0 }] }
        const fills = [{ node: { ...node(before, "Salão"), requires: [all("B")] }, whole: true }]
        const cycle = join(before, incoming, fills)
        for (const name of ["Salão", "A", "B"]) expect(cycle).toContain(`“${name}”`)
        expect(join(plan(cap, scene("Salão"), scene("A")), incoming, fills)).toBeNull()
        // Já serem impossíveis na origem, por algo que ficou lá, não desculpa a volta que nasce aqui.
        expect(join(before, incoming, fills, ["Salão", "B"])).not.toBeNull()
    })
    it("deixar de fora a única saída é apontado, mesmo com a volta vinda inteira da origem", () => {
        const there = plan(cap, scene("Salão"))
        const chapel = { ...there, ...none, nodes: [node(plan(cap, scene("Salão"), scene("Capela", "Salão")), "Capela")] }
        const fills = [{ node: { ...node(there, "Salão"), requires: [any("Capela")] }, whole: true }]
        expect(join(there, chapel, fills)).toContain("“Capela”")
        expect(join(there, chapel, fills, ["Salão", "Capela"])).toBeNull()
    })
    it("o que já era assim no destino ou na origem não impede a cópia", () => {
        const good = plan(cap, scene("A"), scene("B", "A"))
        const loop = { ...good, nodes: good.nodes.map((row) => (row.id === P("A") ? { ...row, requires: [all("B")] } : row)) }
        const there = plan(add("Outro", "chapter"))
        expect(join(there, loop, [], ["A", "B"])).toBeNull()
        const more = { ...good, ...none, nodes: [node(plan(cap, scene("C")), "C")] }
        expect(join(loop, more)).toBeNull()
        // O que depende de algo que já era impossível nos dois lados também não.
        const next = { ...good, ...none, nodes: [node(plan(cap, scene("B"), scene("C", "B")), "C")] }
        expect(join(loop, next, [], ["C"])).toBeNull()
    })
})
