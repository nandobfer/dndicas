/** @vitest-environment happy-dom */
import { it, expect, vi, beforeEach, afterEach } from "vitest"
import { createElement, useState, type ReactNode } from "react"
import { cleanup, render, waitFor } from "@testing-library/react"
import MapEditorWindow, { type Control } from "@/features/campaigns/components/maps/MapEditorWindow"
import { attachMap } from "@/features/campaigns/maps/interaction"
import { initialGrid } from "@/features/campaigns/maps/schema"

vi.mock("@/components/ui/glass-window", () => ({ GlassWindow: ({ children }: { children: ReactNode }) => children }))
beforeEach(() => {
    // O happy-dom não calcula layout. Uma área nula suspende os desenhos da janela minimizada.
    vi.spyOn(HTMLCanvasElement.prototype, "clientWidth", "get").mockReturnValue(800)
    vi.spyOn(HTMLCanvasElement.prototype, "clientHeight", "get").mockReturnValue(600)
})
afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})
function context() {
    return {
        save: vi.fn(),
        restore: vi.fn(),
        scale: vi.fn(),
        translate: vi.fn(),
        setTransform: vi.fn(),
        fillRect: vi.fn(),
        clearRect: vi.fn(),
        drawImage: vi.fn(),
    }
}
it("preserva o controle e a camada quando o pai atualiza o estado e troca o callback", async () => {
    const decode = vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue(undefined)
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(context() as unknown as CanvasRenderingContext2D)
    const layer = vi.fn(),
        notify = vi.fn()
    const map = {
        id: "a",
        name: "Ilha",
        status: "active" as const,
        width: 500,
        height: 500,
        revision: 1,
        version: 1,
        versionId: "v1",
        image: "/img",
        thumbnail: "/thumb",
        updatedAt: "",
        grid: { ...initialGrid, enabled: false },
        calibrated: true,
    }
    function Parent({ generation }: { generation: number }) {
        const [active, store] = useState<Control | null>(null)
        return createElement(MapEditorWindow, {
            map,
            view: false,
            paused: false,
            busy: false,
            save: vi.fn(),
            reload: vi.fn(),
            close: vi.fn(),
            onControl: (control) => {
                notify(generation, control)
                if (control && !active) {
                    control.register("objects", layer)
                    store(control)
                }
            },
        })
    }
    const editor = render(createElement(Parent, { generation: 1 }))
    await waitFor(() => expect(layer).toHaveBeenCalled())
    const control: Control = notify.mock.calls[0][1]
    editor.rerender(createElement(Parent, { generation: 2 }))
    layer.mockClear()
    control.invalidate()
    await waitFor(() => expect(layer).toHaveBeenCalled())
    expect(decode).toHaveBeenCalledTimes(1)
    expect(notify).toHaveBeenCalledTimes(1)
    editor.unmount()
    expect(notify).toHaveBeenLastCalledWith(2, null)
})
it("registra, atualiza e remove camada sem mover a câmera e para ao destruir", () => {
    const canvas = document.createElement("canvas")
    const ctx = context()
    Object.defineProperty(canvas, "getContext", { value: () => ctx })
    let draw: (() => void) | undefined
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
        draw = cb
        return 1
    })
    function flush() {
        const cb = draw
        draw = undefined
        expect(cb).toBeDefined()
        cb!()
    }
    const control = attachMap(
        canvas,
        { width: 500, height: 500 },
        new Image(),
        { ...initialGrid, enabled: false },
        "move",
        { current: null },
        vi.fn(),
        vi.fn(),
        vi.fn(),
    )
    flush()
    let value = 1
    const draws: number[] = []
    const remove = control.register("objects", () => draws.push(value))
    flush()
    value = 2
    control.invalidate()
    flush()
    remove()
    flush()
    expect(draws).toEqual([1, 2])
    expect(ctx.drawImage).toHaveBeenCalledTimes(4)
    control.destroy()
    control.invalidate()
    expect(draw).toBeUndefined()
})
