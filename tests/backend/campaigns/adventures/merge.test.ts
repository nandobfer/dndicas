import { describe, expect, it } from "vitest"
import type { PlanRequirement } from "@/features/campaigns/plan/schema"
import { mergePlans } from "@/features/campaigns/server/adventures/finish"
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
