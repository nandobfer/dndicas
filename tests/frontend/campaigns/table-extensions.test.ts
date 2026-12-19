/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { toolScope } from "@/features/campaigns/table/extensions"
it("limita captura ao ponteiro inicial e cancela a ferramenta anterior", () => {
    const tools = toolScope(),
        tool = { start: vi.fn(() => true), move: vi.fn(), finish: vi.fn(), cancel: vi.fn() },
        point = { x: 3, y: 6 }
    const remove = tools.register(tool)
    const fire = (type: string, pointerId = 1) => tools.dispatch(new PointerEvent(type, { pointerId }), point)
    fire("pointerdown")
    fire("pointermove", 2)
    expect(tool.move).not.toHaveBeenCalled()
    fire("pointermove")
    expect(tool.move).toHaveBeenCalledWith(point,expect.objectContaining({pointerId:1}))
    const second = { ...tool, cancel: vi.fn() }
    tools.register(second)
    expect(tool.cancel).toHaveBeenCalledOnce()
    remove()
    fire("pointerdown")
    tools.clear()
    expect(second.cancel).toHaveBeenCalledOnce()
    expect(fire("pointerdown")).toBe(false)
})
