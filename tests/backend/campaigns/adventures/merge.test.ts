import { describe, expect, it } from "vitest"
import type { PlanRequirement } from "@/features/campaigns/plan/schema"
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

    it("a volta criada ao completar é apontada em nomes", () => {
        const before = plan(cap, scene("Salão"), scene("A", "Salão"))
        const incoming = { ...before, ...none, nodes: [{ ...node(plan(cap, scene("A"), scene("B", "A")), "B"), order: 0 }] }
        const fills = [{ node: { ...node(before, "Salão"), requires: [all("B")] }, whole: true }]
        const cycle = newImpossible(before, mergePlans(before, incoming, fills), incoming, fills)
        for (const name of ["Salão", "A", "B"]) expect(cycle).toContain(`“${name}”`)
        expect(newImpossible(plan(cap, scene("Salão"), scene("A")), mergePlans(plan(cap, scene("Salão"), scene("A")), incoming, fills), incoming, fills)).toBeNull()
    })
    it("o que já era assim no destino ou na origem não impede a cópia", () => {
        const good = plan(cap, scene("A"), scene("B", "A"))
        const loop = { ...good, nodes: good.nodes.map((row) => (row.id === P("A") ? { ...row, requires: [all("B")] } : row)) }
        const there = plan(add("Outro", "chapter"))
        expect(newImpossible(there, mergePlans(there, loop), loop, [])).toBeNull()
        const more = { ...good, ...none, nodes: [node(plan(cap, scene("C")), "C")] }
        expect(newImpossible(loop, mergePlans(loop, more), more, [])).toBeNull()
    })
})
