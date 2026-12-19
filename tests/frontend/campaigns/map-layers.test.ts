/** @vitest-environment happy-dom */
import { it, expect, vi, afterEach } from "vitest"
import { attachMap } from "@/features/campaigns/maps/interaction"
import { initialGrid } from "@/features/campaigns/maps/schema"

afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})
it("registra, atualiza e remove camada sem mover a câmera e para ao destruir", () => {
    const canvas = document.createElement("canvas")
    const ctx = {
        save: vi.fn(),
        restore: vi.fn(),
        scale: vi.fn(),
        translate: vi.fn(),
        setTransform: vi.fn(),
        fillRect: vi.fn(),
        drawImage: vi.fn(),
    }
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
