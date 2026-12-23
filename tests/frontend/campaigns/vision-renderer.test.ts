/** @vitest-environment happy-dom */
import { afterEach, expect, it, vi } from "vitest"
import { TerrainFrame } from "@/features/campaigns/vision/terrain-frame"
import { darken } from "@/features/campaigns/vision/light-mask"
import { mountVision } from "@/features/campaigns/vision/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import type { TableSession } from "@/features/campaigns/table/realtime/session"

const context = () => ({
    fillRect: vi.fn(),
    clearRect: vi.fn(),
    drawImage: vi.fn(),
    fillStyle: "",
    globalCompositeOperation: "",
})
it("aplica a prévia de luz ao mapa só no retângulo enviado, esticando a máscara reduzida", () => {
    const scratch = context()
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => scratch as never)
    const map = document.createElement("img")
    const layers = new Map<string, (ctx: CanvasRenderingContext2D) => void>()
    const control = {
        register: (name: string, draw: (ctx: CanvasRenderingContext2D) => void) => {
            layers.set(name, draw)
            return () => layers.delete(name)
        },
        invalidate: vi.fn(),
        source: () => map,
        still: () => map,
    } as unknown as Control
    const light = {} as HTMLImageElement
    const room = {
        terrainPreview: {
            at: Date.now(),
            parts: [
                { x: 10, y: 20, w: 41, h: 30, mask: { light } },
                { x: 300, y: 0, w: 8, h: 6 },
            ],
        },
    } as unknown as TableSession
    const vision = mountVision(control, undefined, initialGrid, 512, 256, () => [], room)
    const ctx = context()
    layers.get("terrain")!(ctx as unknown as CanvasRenderingContext2D)
    expect(ctx.fillRect.mock.calls).toEqual([
        [10, 20, 41, 30],
        [300, 0, 8, 6],
    ])
    // O trecho certo do mapa, a luz por cima e, por fim, só o que a máscara deixa ver.
    expect(scratch.drawImage.mock.calls).toEqual([
        [map, 10, 20, 41, 30, 0, 0, 41, 30],
        [light, 0, 0, 41, 30],
        [light, 0, 0, 41, 30],
    ])
    expect(ctx.drawImage).toHaveBeenLastCalledWith(expect.any(HTMLCanvasElement), 10, 20)
    expect(ctx.drawImage).toHaveBeenCalledTimes(2)
    // Redesenhar a mesma prévia não ilumina o trecho de novo; uma prévia nova, sim.
    const draw = () => layers.get("terrain")!(ctx as unknown as CanvasRenderingContext2D)
    draw()
    expect(ctx.drawImage).toHaveBeenLastCalledWith(expect.any(HTMLCanvasElement), 10, 20)
    expect(scratch.drawImage).toHaveBeenCalledTimes(3)
    room.terrainPreview = { ...room.terrainPreview! }
    draw()
    expect(scratch.drawImage).toHaveBeenCalledTimes(6)
    vision.destroy()
    vi.restoreAllMocks()
})

it("com vídeo, aplica a luz guardada sobre o quadro atual a cada pintura e volta à imagem estática sem nova máscara", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => context() as never)
    const layers = new Map<string, (ctx: CanvasRenderingContext2D) => void>(),
        video = document.createElement("video"),
        still = document.createElement("img"),
        part = { light: {} as HTMLImageElement, night: {} as HTMLImageElement }
    Object.defineProperties(video, { videoWidth: { value: 512 }, videoHeight: { value: 256 } })
    let source: HTMLVideoElement | HTMLImageElement = video
    const control = {
        register: (name: string, draw: (ctx: CanvasRenderingContext2D) => void) => {
            layers.set(name, draw)
            return () => layers.delete(name)
        },
        invalidate: vi.fn(),
        source: () => source,
        still: () => still,
    } as unknown as Control
    const room = { terrain: { mask: () => part } } as unknown as TableSession
    const vision = mountVision(control, undefined, initialGrid, 512, 256, () => [], room)
    vision.update({ "0:0": "luz.escuro" })
    const draw = () => {
        const ctx = context()
        layers.get("terrain")!(ctx as unknown as CanvasRenderingContext2D)
        return ctx.drawImage.mock.calls
    }
    // Quadro, sem cor onde é visão no escuro, e luz.
    for (let i = 0; i < 2; i++) {
        const calls = draw()
        expect(calls[0]).toEqual([video, 0, 0, 512, 256])
        expect(calls).toHaveLength(3)
    }
    source = still
    const baked = draw()
    expect(baked).toHaveLength(1)
    expect(baked[0][0]).toBeInstanceOf(HTMLCanvasElement)
    vision.destroy()
    vi.restoreAllMocks()
})
it("escurece só os pontos lembrados", () => {
    const pixels = new Uint8ClampedArray([255, 0, 17, 255, 255, 0, 17, 255])
    darken(pixels, new Uint8ClampedArray([0, 0, 0, 255, 0, 0, 0, 0]))
    expect([...pixels]).toEqual([38, 42, 52, 255, 0, 0, 0, 0])
})

afterEach(() => vi.unstubAllGlobals())
function setup() {
    const pending: ReturnType<typeof Promise.withResolvers<void>>[] = []
    vi.stubGlobal(
        "Image",
        class {
            decode() {
                const job = Promise.withResolvers<void>()
                pending.push(job)
                return job.promise
            }
        },
    )
    const frame = new TerrainFrame(),
        publish = vi.fn(),
        failed = vi.fn()
    const prepare = (data: string) => frame.prepare({ "0:0": "base", "256:0": data }, publish, failed)
    return { frame, prepare, publish, failed, pending }
}
it("apresenta só quadros completos, reutiliza tiles e descarta decodificação antiga", async () => {
    const { frame, prepare, publish, failed, pending } = setup()
    prepare("a")
    pending[0].resolve()
    await Promise.resolve()
    expect(publish).not.toHaveBeenCalled()
    pending[1].resolve()
    await vi.waitFor(() => expect(publish).toHaveBeenCalledOnce())
    const base = frame.mask("0:0", "base")
    prepare("b")
    prepare("c")
    expect(pending).toHaveLength(4)
    expect(frame.mask("256:0", "a")).toBeDefined()
    pending[3].resolve()
    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(2))
    pending[2].resolve()
    await new Promise((resolve) => setTimeout(resolve))
    expect(frame.mask("256:0", "c")).toBeDefined()
    expect(frame.mask("0:0", "base")).toBe(base)
    frame.prepare({}, publish, failed)
    expect(frame.mask("0:0", undefined)).toBeUndefined()
    expect(frame.mask("0:0", "base")).toBeUndefined()
    expect(failed).not.toHaveBeenCalled()
})
it.each([true, false])("descarta o quadro em falha ou desconexão (reset=%s)", async (reset) => {
    const { frame, prepare, publish, failed, pending } = setup()
    prepare("a")
    if (reset) frame.reset()
    pending[0].resolve()
    if (reset) pending[1].resolve()
    else pending[1].reject(Error())
    if (reset) await new Promise((resolve) => setTimeout(resolve))
    else await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce())
    expect(publish).not.toHaveBeenCalled()
    expect(failed).toHaveBeenCalledTimes(reset ? 0 : 1)
    expect(frame.mask("0:0", "base")).toBeUndefined()
})
