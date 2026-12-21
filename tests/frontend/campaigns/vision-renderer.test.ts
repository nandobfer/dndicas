/** @vitest-environment happy-dom */
import { afterEach, expect, it, vi } from "vitest"
import { TerrainFrame } from "@/features/campaigns/vision/terrain-frame"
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
it("desenha a prévia de luz esticando a imagem reduzida no retângulo enviado", () => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => context() as never)
    const layers = new Map<string, (ctx: CanvasRenderingContext2D) => void>()
    const control = {
        register: (name: string, draw: (ctx: CanvasRenderingContext2D) => void) => {
            layers.set(name, draw)
            return () => layers.delete(name)
        },
        invalidate: vi.fn(),
    } as unknown as Control
    const img = {} as HTMLImageElement
    const room = {
        terrainPreview: {
            at: Date.now(),
            parts: [
                { x: 10, y: 20, w: 41, h: 30, img },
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
    expect(ctx.drawImage).toHaveBeenLastCalledWith(img, 10, 20, 41, 30)
    expect(ctx.drawImage).toHaveBeenCalledTimes(2)
    vision.destroy()
    vi.restoreAllMocks()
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
    const base = frame.image("0:0", "base")
    prepare("b")
    prepare("c")
    expect(pending).toHaveLength(4)
    expect(frame.image("256:0", "a")).toBeDefined()
    pending[3].resolve()
    await vi.waitFor(() => expect(publish).toHaveBeenCalledTimes(2))
    pending[2].resolve()
    await Promise.all(pending.map((p) => p.promise))
    expect(frame.image("256:0", "c")).toBeDefined()
    expect(frame.image("0:0", "base")).toBe(base)
    frame.prepare({}, publish, failed)
    expect(frame.image("0:0", undefined)).toBeUndefined()
    expect(frame.image("0:0", "base")).toBeUndefined()
    expect(failed).not.toHaveBeenCalled()
})
it.each([true, false])("descarta o quadro em falha ou desconexão (reset=%s)", async (reset) => {
    const { frame, prepare, publish, failed, pending } = setup()
    prepare("a")
    if (reset) frame.reset()
    pending[0].resolve()
    if (reset) pending[1].resolve()
    else pending[1].reject(Error())
    await Promise.allSettled(pending.map((p) => p.promise))
    expect(publish).not.toHaveBeenCalled()
    expect(failed).toHaveBeenCalledTimes(reset ? 0 : 1)
    expect(frame.image("0:0", "base")).toBeUndefined()
})
