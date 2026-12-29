/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { memoryLayer } from "@/features/campaigns/exploration/renderer"
import type { TableSession } from "@/features/campaigns/table/realtime/session"
import type { Frame } from "@/features/campaigns/maps/renderer"
const get = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api", () => ({ api: { get } }))
const still = {} as HTMLImageElement
vi.mock("@/features/campaigns/vision/light-mask", () => ({ VEIL: "#060811", remember: vi.fn(() => ({})) }))
it("recupera o mesmo manifesto após quatro falhas HTTP e cancela a espera ao trocar de escopo", async () => {
    vi.useFakeTimers()
    const layer = memoryLayer({ ready: true, version: 1, base: "/table" } as TableSession, vi.fn(), { width: 300, height: 300 }, () => still)
    const drawImage = vi.fn()
    const draw = () =>
        layer.draw(
            { drawImage } as unknown as CanvasRenderingContext2D,
            {
                map: { width: 100, height: 100 },
                view: { width: 100, height: 100 },
                camera: { x: 0, y: 0, zoom: 1 },
            } as Frame,
        )
    vi.stubGlobal(
        "Image",
        class {
            async decode() {}
        },
    )
    try {
        get.mockReset().mockRejectedValue(new Error("offline"))
        layer.update({ scope: "a", revision: 1, parts: { "0:0": 1 } })
        for (const ms of [300, 600, 900, 9999]) {
            draw()
            await vi.advanceTimersByTimeAsync(ms)
        }
        draw()
        expect(get).toHaveBeenCalledTimes(4)
        get.mockResolvedValue({ data: { data: { "0:0": "imagem" } } })
        await vi.advanceTimersByTimeAsync(1)
        draw()
        await vi.advanceTimersByTimeAsync(0)
        draw()
        expect(drawImage).toHaveBeenCalledOnce()
        get.mockRejectedValue(new Error("offline"))
        layer.update({ scope: "b", revision: 1, parts: { "0:0": 1 } })
        draw()
        await vi.advanceTimersByTimeAsync(0)
        layer.reset()
        expect(vi.getTimerCount()).toBe(0)
    } finally {
        layer.reset()
        vi.useRealTimers()
        vi.unstubAllGlobals()
        get.mockReset()
    }
})
it("invalida requisições de fragmentos ao perder a admissão", () => {
    get.mockReturnValue(new Promise(() => {}))
    const layer = memoryLayer({ ready: true, version: 1, base: "/table" } as TableSession, vi.fn(), { width: 300, height: 300 }, () => still)
    layer.update({ scope: "a", parts: { "0:0": 1 }, revision: 1 })
    layer.draw(
        {} as CanvasRenderingContext2D,
        {
            view: { width: 100, height: 100 },
            camera: { x: 0, y: 0, zoom: 1 },
        } as Frame,
    )
    const signal = get.mock.calls[0][1].signal
    expect(signal.aborted).toBe(false)
    layer.reset()
    expect(signal.aborted).toBe(true)
})
it("repinta a lembrança só após mudança do recorte ou reconstrução da cobertura", async () => {
    const paint = vi.fn(),
        fillRect = vi.fn(),
        drawImage = vi.fn()
    const layer = memoryLayer({ ready: true, version: 1, base: "/table" } as TableSession, paint, { width: 300, height: 300 }, () => still)
    const painted = new Map<string, HTMLCanvasElement>()
    const frame = {
        map: { width: 300, height: 300 },
        view: { width: 100, height: 100 },
        camera: { x: 0, y: 0, zoom: 1 },
    } as Frame
    const draw = () => layer.draw({ drawImage, fillRect } as unknown as CanvasRenderingContext2D, frame, painted)
    vi.stubGlobal(
        "Image",
        class {
            async decode() {}
        },
    )
    get.mockResolvedValue({ data: { data: { "0:0": "imagem" } } })
    try {
        layer.update({ scope: "a", parts: { "0:0": 1 }, revision: 1 })
        draw()
        await vi.waitFor(() => expect(paint).toHaveBeenCalled())
        draw()
        draw()
        expect(drawImage).toHaveBeenCalledTimes(1)
        painted.delete("0:0")
        draw()
        expect(drawImage).toHaveBeenCalledTimes(2)
        layer.update({ scope: "a", parts: { "0:0": 2 }, revision: 2 })
        draw()
        // A lembrança anterior continua na tela até a nova chegar.
        expect(fillRect).not.toHaveBeenCalled()
        expect(painted.size).toBe(1)
        await vi.waitFor(() => expect(paint).toHaveBeenCalledTimes(2))
        draw()
        expect(drawImage).toHaveBeenCalledTimes(3)
        expect(fillRect).toHaveBeenCalledExactlyOnceWith(0, 0, 256, 256)
    } finally {
        layer.reset()
        vi.unstubAllGlobals()
    }
})

it("quando o original chega, refaz a lembrança tirada da miniatura com a mesma máscara e sem novo pedido", async () => {
    const { remember } = await import("@/features/campaigns/vision/light-mask")
    vi.mocked(remember).mockClear()
    const source = { detailed: false, image: undefined, paint: vi.fn() },
        paint = vi.fn(),
        room = { ready: true, version: 1, base: "/table" } as TableSession,
        layer = memoryLayer(room, paint, { width: 300, height: 300 }, () => source),
        frame = { map: { width: 300, height: 300 }, view: { width: 300, height: 300 }, camera: { x: 0, y: 0, zoom: 1 } } as Frame,
        draw = () => layer.draw({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D, frame)
    vi.stubGlobal("Image", class { async decode() {} })
    try {
        get.mockReset().mockResolvedValue({ data: { data: { "0:0": "imagem" } } })
        layer.update({ scope: "a", revision: 1, parts: { "0:0": 1 } })
        draw()
        await vi.waitFor(() => expect(paint).toHaveBeenCalled())
        draw()
        expect(remember).toHaveBeenCalledOnce()
        source.detailed = true
        // Sem a sala pronta, a lembrança que está na tela fica como está.
        room.ready = false
        draw()
        expect(remember).toHaveBeenCalledOnce()
        room.ready = true
        draw()
        draw()
        expect(remember).toHaveBeenCalledTimes(2)
        expect(vi.mocked(remember).mock.calls[1][4]).toBe(vi.mocked(remember).mock.calls[0][4])
        expect(get).toHaveBeenCalledOnce()
    } finally {
        layer.reset()
        vi.unstubAllGlobals()
    }
})
