/** @vitest-environment happy-dom */
import { renderHook } from "@testing-library/react"
import { beforeEach, expect, it, vi } from "vitest"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import { useTokenInteraction } from "@/features/campaigns/hooks/useTokenInteraction"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { TableTool } from "@/features/campaigns/table/extensions"
import { tokenTool, type Actions } from "@/features/campaigns/tokens/interaction"
import { newToken, type View } from "@/features/campaigns/tokens/schema"
import { evaluateMeasurement, formatLength, measurePath } from "@/features/campaigns/tools/measurements"
import { drawVisual } from "@/features/campaigns/tools/renderer"
vi.mock("@/features/campaigns/tools/renderer", () => ({ drawVisual: vi.fn() }))
vi.mock("@/features/campaigns/tokens/renderer", () => ({
    drawGestureHint: vi.fn(),
    drawSelection: vi.fn(),
    drawToken: vi.fn(),
    inView: () => true,
}))
const origin = { x: 35, y: 35 }
const t = {
    ...newToken({ kind: "image", assetId: "x", name: "Luz" }, "a", 1, origin, 1),
    color: "#ffffff",
    canMove: true,
    canFrame: true,
} as View
const actions = (patch: Partial<Actions> = {}) =>
    ({
        items: [t],
        selected: [],
        grid: initialGrid,
        owner: true,
        blocked: false,
        pan: false,
        select: vi.fn(),
        send: vi.fn(),
        commit: vi.fn(),
        escape: vi.fn(),
        shortcut: vi.fn(),
        ...patch,
    }) as Actions
function setup(patch?: Partial<Actions>) {
    const a = actions(patch)
    return { a, ...tokenTool(() => a, vi.fn(), () => 1) }
}
const event = (type: string, init?: PointerEventInit) => new PointerEvent(type, init)
beforeEach(() => vi.clearAllMocks())

it.each(["ctrlKey", "metaKey"] as const)("mede da origem ao destino encaixado com %s e some sem a tecla", (key) => {
    const { tool, state } = setup()
    tool.start(origin, event("pointerdown"))
    tool.move({ x: 182, y: 111 }, event("pointermove", { [key]: true }))
    expect(state.ruler).toEqual([origin, { x: 175, y: 105 }])
    tool.move({ x: 182, y: 111 }, event("pointermove"))
    expect(state.ruler).toBeUndefined()
})
it("usa a mesma conta da ferramenta Régua em cada regra de diagonal", () => {
    const { tool, state } = setup()
    tool.start(origin, event("pointerdown"))
    tool.move({ x: 182, y: 180 }, event("pointermove", { ctrlKey: true }))
    for (const diagonal of ["alternating", "chebyshev", "euclidean"] as const) {
        const grid = { ...initialGrid, diagonal } as typeof initialGrid
        const label = evaluateMeasurement(grid, state.ruler!, { mode: "ruler", angle: 60, range: 0, width: 1, snap: true }).label
        expect(label).toBe(formatLength(grid, measurePath(grid, [origin, { x: 175, y: 175 }]).total))
    }
})
it("mede a posição livre com Shift", () => {
    const { tool, state } = setup()
    tool.start(origin, event("pointerdown"))
    tool.move({ x: 182, y: 111 }, event("pointermove", { ctrlKey: true, shiftKey: true }))
    expect(state.ruler).toEqual([origin, { x: 182, y: 111 }])
})
it("não mede antes do arraste e limpa ao soltar ou cancelar", () => {
    const { tool, state, measure, a } = setup()
    measure(true)
    expect(state.ruler).toBeUndefined()
    tool.start(origin, event("pointerdown"))
    measure(true)
    expect(state.ruler).toBeUndefined()
    tool.move({ x: 175, y: 35 }, event("pointermove", { ctrlKey: true }))
    expect(state.ruler).toBeDefined()
    tool.finish({ x: 175, y: 35 }, event("pointerup", { ctrlKey: true }))
    expect(state.ruler).toBeUndefined()
    expect(a.commit).toHaveBeenCalledOnce()
    tool.start(origin, event("pointerdown"))
    tool.move({ x: 175, y: 35 }, event("pointermove", { ctrlKey: true }))
    tool.cancel!()
    expect(state.ruler).toBeUndefined()
})
it("Ctrl antes do clique continua alternando a seleção", () => {
    const { tool, state, a } = setup()
    tool.start(origin, event("pointerdown", { ctrlKey: true }))
    expect(a.select).toHaveBeenCalledExactlyOnceWith(["a"])
    tool.move({ x: 175, y: 35 }, event("pointermove", { ctrlKey: true }))
    expect(state.ruler).toBeUndefined()
    tool.finish({ x: 175, y: 35 }, event("pointerup", { ctrlKey: true }))
    expect(a.commit).not.toHaveBeenCalled()
})
it("mede só até onde a parede segurou o token, igual ao que será gravado", () => {
    const { tool, state, movement, a } = setup({ owner: false, stamp: "v" })
    tool.start(origin, event("pointerdown"))
    tool.move({ x: 110, y: 35 }, event("pointermove", { ctrlKey: true }))
    movement({ x: 75, y: 0 }, 1)
    tool.move({ x: 250, y: 35 }, event("pointermove", { ctrlKey: true }))
    expect(state.ruler![1]).toEqual({ x: 245, y: 35 })
    movement({ x: 75, y: 0 }, 1, true)
    expect(state.ruler).toEqual([origin, { x: 105, y: 35 }])
    tool.finish({ x: 250, y: 35 }, event("pointerup", { ctrlKey: true }))
    expect(vi.mocked(a.commit).mock.calls[0][1]).toEqual({ x: 105, y: 35 })
})
it("alterna pelo teclado com o ponteiro parado, só na tela de quem arrasta", () => {
    let tool: TableTool | undefined
    const layers = new Map<string, (ctx: CanvasRenderingContext2D, f: object) => void>()
    const control = {
        invalidate: vi.fn(),
        cancel: vi.fn(),
        camera: () => ({ zoom: 1 }),
        element: () => document.createElement("div"),
        addTool: (next: TableTool) => {
            tool = next
            return () => {}
        },
        register: (slot: string, draw: (ctx: CanvasRenderingContext2D, f: object) => void) => {
            if (!layers.has(slot)) layers.set(slot, draw)
            return () => {}
        },
    } as unknown as Control
    const a = actions()
    const hook = renderHook(() => useTokenInteraction(control, a, []))
    const drawn = () => {
        vi.mocked(drawVisual).mockClear()
        layers.get("selection")!({ save() {}, restore() {}, setLineDash() {} } as unknown as CanvasRenderingContext2D, { camera: { zoom: 1 } })
        return vi.mocked(drawVisual).mock.calls.map(([, , entry]) => entry.visual)
    }
    tool!.start(origin, event("pointerdown"))
    tool!.move({ x: 182, y: 35 }, event("pointermove"))
    expect(drawn()).toEqual([])
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Control", ctrlKey: true }))
    expect(drawn()).toEqual([expect.objectContaining({ kind: "measure", points: [origin, { x: 175, y: 35 }] })])
    window.dispatchEvent(new KeyboardEvent("keyup", { key: "Control" }))
    expect(drawn()).toEqual([])
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Meta", metaKey: true }))
    expect(drawn()).toHaveLength(1)
    window.dispatchEvent(new Event("blur"))
    expect(drawn()).toEqual([])
    // A sala só recebe o movimento: nada da régua sai do navegador.
    expect(vi.mocked(a.send).mock.calls.every(([value]) => "action" in value && value.action === "move")).toBe(true)
    tool!.finish({ x: 182, y: 35 }, event("pointerup", { metaKey: true }))
    expect(drawn()).toEqual([])
    hook.unmount()
})
