import { expect, it } from "vitest"
import { corridor } from "./barrier-fixture"
import { connect, validateBarrierGraph, removeElement } from "@/features/campaigns/barriers/graph"
import { mergeGraph, projectBarriers } from "@/features/campaigns/server/barrier-scenes"
import { span, wallsOf, snapBarrierPoint } from "@/features/campaigns/barriers/geometry"
import { initialGrid } from "@/features/campaigns/maps/schema"
const uid = () => crypto.randomUUID()
it("conecta, redistribui vãos e remove o vértice compartilhado", () => {
    const g = corridor(),
        p = snapBarrierPoint(g, { x: 108, y: -35 }, initialGrid, 1, false)
    expect(p).toEqual({ x: 105, y: -35 })
    const v = connect(g, p, uid),
        door = g.doors[0]
    expect(g.walls).toHaveLength(2)
    expect(validateBarrierGraph(g)).toBe(true)
    expect(span(wallsOf(g).get(door.wall)!, door).a.y).toBeCloseTo(0)
    expect(() => connect(g, { x: 105, y: 30 }, uid)).toThrow()
    removeElement(g, v)
    expect(g.doors).toHaveLength(0)
    expect(g.walls).toHaveLength(0)
})
it("recusa duplicação, porta sobreposta, vínculo órfão e tranca aberta", () => {
    const g = corridor(true),
        d = g.doors[0]
    for (const patch of [
        { walls: [...g.walls, { ...g.walls[0], id: uid() }] },
        { doors: [d, { ...d, id: uid() }] },
        { doors: [{ ...d, wall: uid() }] },
        { doors: [{ ...d, locked: true }] },
    ])
        expect(validateBarrierGraph({ ...g, ...patch })).toBe(false)
})
it("combina edição independente com abertura ao vivo e recusa remoção concorrente", () => {
    const b = corridor(),
        c = structuredClone(b),
        n = structuredClone(b)
    c.doors[0].open = true
    n.vertices[0].x++
    expect(mergeGraph(b, n, c).doors[0].open).toBe(true)
    n.doors = []
    expect(() => mergeGraph(b, n, c)).toThrow()
})
it("não expõe referências privadas com porta aberta ou fechada", () => {
    for (const open of [true, false]) {
        const g = corridor(open, true)
        expect(projectBarriers(g, "opaque", false)).toEqual({ enabled: true, stamp: "opaque", doors: [] })
        expect(projectBarriers(g, "opaque", true).graph).toEqual(g)
    }
})
