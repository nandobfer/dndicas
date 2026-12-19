/** @vitest-environment happy-dom */
import { afterEach, expect, it, vi } from "vitest"
import { fireEvent } from "@testing-library/react"
import { attachMap } from "@/features/campaigns/maps/interaction"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { Frame } from "@/features/campaigns/maps/renderer"
const renderer = vi.hoisted(() => ({ load: vi.fn(), draw: vi.fn<(frame: Frame) => void>(), destroy: vi.fn() }))
vi.mock("@/features/campaigns/maps/renderer", () => ({ createRenderer: () => renderer }))
afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.clearAllMocks()
    document.body.replaceChildren()
})
function mount() {
    const canvas = document.createElement("canvas")
    document.body.append(canvas)
    canvas.tabIndex = 0
    canvas.setPointerCapture = vi.fn()
    let width = 800,
        resize = () => {},
        draw = () => {}
    Object.defineProperties(canvas, { clientWidth: { get: () => width }, clientHeight: { value: 600 } })
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, width, 600)
    const disconnect = vi.fn(),
        commit = vi.fn(),
        ready = vi.fn()
    vi.stubGlobal(
        "ResizeObserver",
        class {
            constructor(cb: () => void) {
                resize = cb
            }
            observe() {}
            disconnect = disconnect
        },
    )
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
        draw = cb
        return 1
    })
    const memory = { current: { x: 10, y: 10, zoom: 1 } }
    const control = attachMap(canvas, { width: 2048, height: 2048 }, new Image(), initialGrid, "align", memory, commit, vi.fn(), ready)
    const frame = () => {
        draw()
        return renderer.draw.mock.lastCall![0]
    }
    return {
        canvas,
        control,
        frame,
        commit,
        ready,
        disconnect,
        resize: () => {
            width += 100
            resize()
        },
    }
}
it("usa deslocamento de mundo no ajuste, confirma uma vez e cancela o gesto seguinte", () => {
    const { canvas, control, frame, commit } = mount()
    frame()
    fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: 290, clientY: 10 })
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 310, clientY: 10, ctrlKey: true })
    expect(frame().grid.size).toBe(70.5)
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    expect(commit).toHaveBeenCalledTimes(1)
    fireEvent.pointerDown(canvas, { pointerId: 1, button: 0, clientX: 10, clientY: 10 })
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 29, clientY: 19 })
    expect(frame().grid.x).toBe(19)
    expect(control.cancel()).toBe(true)
    expect(frame().grid.x).toBe(0)
    control.destroy()
})
it("alterna Shift sem mover, preserva centro, recupera contexto e remove listeners", () => {
    const { canvas, control, frame, resize, ready, disconnect } = mount()
    control.update(initialGrid, "snap")
    canvas.focus()
    fireEvent.keyDown(canvas, { key: "Shift" })
    expect(frame().free).toBe(true)
    fireEvent.keyUp(canvas, { key: "Shift" })
    expect(frame().free).toBe(false)
    resize()
    expect(frame().camera.x).toBe(60)
    fireEvent(canvas, new Event("contextlost"))
    expect(ready).toHaveBeenCalledWith(false)
    fireEvent(canvas, new Event("contextrestored"))
    expect(ready).toHaveBeenCalledWith(true)
    control.destroy()
    fireEvent(canvas, new Event("contextlost"))
    expect(ready).toHaveBeenCalledTimes(2)
    expect(disconnect).toHaveBeenCalled()
    expect(renderer.destroy).toHaveBeenCalled()
})
