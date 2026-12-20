/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { gesture } from "@/features/campaigns/exploration/interaction"
it("envia o pincel apenas ao soltar e cancela a prévia com Esc", () => {
    const submit = vi.fn(),
        e = new PointerEvent("pointerdown"),
        p = { x: 1, y: 2 }
    const { tool } = gesture("brush", 3, { width: 12, height: 20 }, vi.fn(), submit)
    tool.start(p, e)
    tool.move(p, e)
    tool.key?.(new KeyboardEvent("keydown", { key: "Escape" }))
    tool.finish(p, e)
    expect(submit).not.toHaveBeenCalled()
    tool.start(p, e)
    tool.finish({ x: 20, y: 21 }, e)
    expect(submit).toHaveBeenCalledWith({ kind: "brush", radius: 3, points: [p, { x: 12, y: 20 }] })
})
it("polígono só confirma com três vértices", () => {
    const submit = vi.fn(),
        e = new PointerEvent("pointerdown")
    const { tool, complete } = gesture("polygon", 3, { width: 12, height: 20 }, vi.fn(), submit)
    for (const p of [
        { x: 1, y: 2 },
        { x: 8, y: 2 },
        { x: 1, y: 8 },
    ]) {
        tool.start(p, e)
        tool.finish(p, e)
    }
    expect(submit).not.toHaveBeenCalled()
    complete()
    expect(submit).toHaveBeenCalledOnce()
})
