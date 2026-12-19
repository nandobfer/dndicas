import { it, expect, vi } from "vitest"
import { initialGrid as grid } from "@/features/campaigns/maps/schema"
import { newToken } from "@/features/campaigns/tokens/schema"
import { newShape, rotateShape, scaleShape, shapeBounds, hitTestShape, transformDrag } from "@/features/campaigns/drawings/geometry"
import { initialOptions, measureModes } from "@/features/campaigns/tools/measurements"
import { candidates, marquee, selectHit, tokenRef, drawingRef } from "@/features/campaigns/table/editor/selection"
import { groupCenter } from "@/features/campaigns/table/editor/geometry"
import { beginSelection } from "@/features/campaigns/table/editor/interaction"
import { copySelection } from "@/features/campaigns/table/editor/clipboard"
const p = { x: 0, y: 0 },
    q = { x: 70, y: 0 }
const token = { ...newToken({ kind: "npc", name: "A", npcId: "n" }, "a", 1, p, 1), color: "#fff", canMove: true, canFrame: false }
const drawing = {
    id: "a",
    revision: 2,
    author: "a",
    shape: newShape("measure", [p, q], { options: { ...initialOptions, mode: "radius", range: 6 } })!,
}
const refs = [tokenRef(token), drawingRef(drawing)]
it("prioriza tokens, depois traços e por último o preenchimento; tipos distinguem IDs iguais", () => {
    const line = {
        ...drawing,
        id: "b",
        shape: newShape("line", [
            { x: -100, y: 20 },
            { x: 100, y: 20 },
        ])!,
    }
    expect(candidates([token], [line, drawing], grid, { x: 0, y: 20 }, 1)).toEqual([refs[0], drawingRef(line), refs[1]])
    expect(selectHit(refs, refs[1], true)).toEqual([refs[0]])
    expect(selectHit([refs[0]], refs[1], true)).toEqual(refs)
    expect(selectHit(refs, refs[1], false)).toEqual(refs)
})
it("o raio completo participa da seleção e da cópia, inclusive no quadrante negativo", () => {
    expect(shapeBounds(drawing.shape, grid)).toEqual({ min: { x: -280, y: -280 }, max: { x: 280, y: 280 } })
    expect(marquee([], [drawing], grid, { x: 250, y: 250 }, { x: 275, y: 275 })).toEqual([])
    expect(marquee([], [drawing], grid, { x: 300, y: 40 }, { x: -300, y: 50 })).toEqual([refs[1]])
    for (const [a, b] of [
        [p, { x: -270, y: 0 }],
        [{ x: -270, y: 0 }, p],
    ])
        expect(marquee([token], [drawing], grid, a, b)).toEqual(refs)
    const paste = copySelection(refs, groupCenter([token], [drawing], grid), 70)
    expect(paste(q).delta).toEqual(q)
    expect(paste(q).delta).toEqual({ x: 140, y: 70 })
    expect(paste(p).delta).toEqual(p)
})
it("preserva o ponto de captura e transfere o mesmo deslocamento a todos; bloqueia o grupo inteiro", () => {
    const commit = vi.fn(),
        warn = vi.fn(),
        preview = vi.fn(),
        canEdit = vi.fn(() => true)
    const start = () =>
        beginSelection(
            { items: [drawing], refs, snap: "edges", busy: false, select: vi.fn(), edit: vi.fn(), commit, warn, preview, canEdit },
            [token],
            grid,
            { x: 10, y: 10 },
            1,
            false,
        )
    const gesture = start()
    if (!gesture || gesture.click) throw Error()
    expect(gesture.move({ x: 90, y: 24 }, false, false)[0].position).toEqual({ x: 105, y: 35 })
    expect(preview.mock.lastCall![0][0].shape.points[0]).toEqual({ x: 105, y: 35 })
    gesture.move({ x: 90, y: 24 }, false, true)
    expect(commit).toHaveBeenCalledExactlyOnceWith({ action: "move", targets: refs, delta: { x: 105, y: 35 } })
    canEdit.mockReturnValue(false)
    gesture.move(q, true, true)
    expect(warn).toHaveBeenCalledOnce()
    expect(commit).toHaveBeenCalledOnce()
})
it.each(measureModes)("mantém geometria de %s em metros e pés ao redimensionar", (mode) => {
    for (const g of [grid, { ...grid, distance: 5, unit: "ft" as const }]) {
        const s = newShape("measure", [p, { x: 70, y: 50 }], {
            options: { ...initialOptions, mode, range: g.distance, width: g.distance },
        })!
        const rotated = rotateShape(s, 45),
            before = shapeBounds(rotated, g)
        for (const after of [scaleShape(rotated, 2), transformDrag(rotated, q, { x: 140, y: 0 }, p)]) {
            const b = shapeBounds(after, g)
            expect(b.max.x - b.min.x).toBeCloseTo((before.max.x - before.min.x) * 2)
            expect(b.max.y - b.min.y).toBeCloseTo((before.max.y - before.min.y) * 2)
        }
        if (mode === "area") expect(before.max.x - before.min.x).toBeCloseTo(70 * Math.SQRT2)
        expect(hitTestShape(s, p, 0, g)).toBe(true)
    }
})
