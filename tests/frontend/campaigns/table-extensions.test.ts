/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { toolScope } from "@/features/campaigns/table/extensions"
it("avisa o clique sem arraste às ferramentas que o tratam, a prioritária primeiro", () => {
    const tools = toolScope(),
        order: string[] = [],
        base = { start: () => false, move: vi.fn(), finish: vi.fn(), cancel: vi.fn() }
    tools.add({ ...base, click: () => void order.push("token") })
    tools.add(base)
    tools.add({ ...base, priority: true, click: (p) => void order.push(`porta ${p.x}`) })
    tools.click({ x: 3, y: 6 }, new PointerEvent("pointerup"))
    expect(order).toEqual(["porta 3", "token"])
    expect(base.finish).not.toHaveBeenCalled()
})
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
