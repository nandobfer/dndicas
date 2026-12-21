/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { renderHook } from "@testing-library/react"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken } from "@/features/campaigns/tokens/schema"
import { useTokenInteraction } from "@/features/campaigns/hooks/useTokenInteraction"
import { drawGestureHint, drawSelection } from "@/features/campaigns/tokens/renderer"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import type { Actions } from "@/features/campaigns/tokens/interaction"
import type { TableTool } from "@/features/campaigns/table/extensions"
vi.mock("@/features/campaigns/tokens/renderer", () => ({
    drawGestureHint: vi.fn(),
    drawSelection: vi.fn(),
    drawToken: vi.fn(),
    inView: () => true,
}))
const t = {
    ...newToken({ kind: "image", assetId: "x", name: "Luz" }, "a", 1, { x: 35, y: 35 }, 1),
    circle: false,
    color: "#ffffff",
    canMove: true,
    canFrame: true,
}
function mount() {
    let tool: TableTool | undefined
    const layers = new Map<string, (ctx: CanvasRenderingContext2D, f: object) => void>()
    const control = {
        invalidate: vi.fn(),
        cancel: vi.fn(),
        camera: () => ({ zoom: 1 }),
        element: () => document.createElement("div"),
        toWorldClient: (x: number, y: number) => ({ x, y }),
        addTool: (next: TableTool) => {
            tool = next
            return () => {}
        },
        register: (slot: string, draw: (ctx: CanvasRenderingContext2D, f: object) => void) => {
            if (!layers.has(slot)) layers.set(slot, draw)
            return () => {}
        },
    } as unknown as Control
    const actions = {
        items: [t],
        selected: [t],
        grid: initialGrid,
        owner: true,
        blocked: false,
        pan: false,
        select: vi.fn(),
        send: vi.fn(),
        commit: vi.fn(),
        escape: vi.fn(),
        shortcut: vi.fn(),
    } as unknown as Actions
    const hook = renderHook(() => useTokenInteraction(control, actions, []))
    const draw = () => {
        vi.mocked(drawGestureHint).mockClear()
        vi.mocked(drawSelection).mockClear()
        layers.get("selection")!({ save() {}, restore() {}, setLineDash() {} } as unknown as CanvasRenderingContext2D, { camera: { zoom: 1 } })
        return {
            hint: vi.mocked(drawGestureHint).mock.calls.at(-1)?.[1].text,
            size: vi.mocked(drawSelection).mock.calls.at(-1)?.[1].size,
        }
    }
    return { tool: tool!, actions, hook, draw }
}
it("Shift pelo teclado solta e devolve o encaixe da alça sem novo movimento do ponteiro", () => {
    const { tool, actions, hook, draw } = mount()
    tool.start({ x: 70, y: 70 }, new PointerEvent("pointerdown"))
    tool.move({ x: 168, y: 91 }, new PointerEvent("pointermove"))
    expect(draw()).toEqual({ hint: "2 × 1", size: { width: 2, height: 1 } })
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true }))
    expect(draw()).toEqual({ hint: "2,4 × 1,3", size: { width: 2.4, height: 1.3 } })
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Shift" }))
    expect(draw()).toEqual({ hint: "2 × 1", size: { width: 2, height: 1 } })
    // Durante as alças, a luz e a visão do mestre seguem a forma confirmada.
    expect(hook.result.current.current?.()[0].size).toEqual(t.size)
    tool.finish({ x: 168, y: 91 }, new PointerEvent("pointerup"))
    expect(actions.commit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ patch: expect.objectContaining({ size: { width: 2, height: 1 } }) }))
    hook.unmount()
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Shift", shiftKey: true }))
})
