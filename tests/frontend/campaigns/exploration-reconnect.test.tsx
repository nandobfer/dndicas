/** @vitest-environment happy-dom */
import { it, expect, vi } from "vitest"
import { memoryLayer } from "@/features/campaigns/exploration/renderer"
import { Rank, TableResources } from "@/features/campaigns/engine/resources"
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

/** A camada pede um redesenho quando o pedido termina, já com a reserva acertada. `start` é o que faz o pedido terminar. */
async function finished(paint: ReturnType<typeof vi.fn>, start: () => void) {
    const before = paint.mock.calls.length
    start()
    await vi.waitFor(() => expect(paint.mock.calls.length).toBeGreaterThan(before))
}
/** Desenha até um quadro não pedir mais nada, esperando cada pedido terminar. */
async function settled(paint: ReturnType<typeof vi.fn>, draw: () => void) {
    for (let i = 0; i < 12; i++) {
        const asked = get.mock.calls.length,
            before = paint.mock.calls.length
        draw()
        if (get.mock.calls.length === asked) return
        await vi.waitFor(() => expect(paint.mock.calls.length).toBeGreaterThan(before))
    }
    throw Error("Os pedidos não param")
}
it("sob um orçamento pequeno, regiões e lembranças dividem a cota: menor resolução, sem passar do limite nem repetir pedidos", async () => {
    const { remember } = await import("@/features/campaigns/vision/light-mask"),
        full = 256 * 256 * 4
    let scale = 1
    vi.mocked(remember).mockImplementation(() => ({ width: 256 / scale, height: 256 / scale }) as HTMLCanvasElement)
    vi.stubGlobal("Image", class { async decode() {} })
    get.mockReset().mockImplementation(async (_: string, { params }: { params: { keys: string; scale: number } }) => {
        scale = params.scale
        return { data: { data: Object.fromEntries(params.keys.split(",").map((key) => [key, "imagem"])) } }
    })
    const table = new TableResources(() => ({ bytes: 2 * full, concurrency: 4 })),
        map = table.scope(Rank.seen),
        region = table.reserve(map, full, Rank.seen, 0, vi.fn())
    if (typeof region === "string") throw Error(region)
    table.settle(region, vi.fn())
    const size = { width: 1024, height: 1024 },
        parts = Object.fromEntries([0, 256, 512, 768].flatMap((x) => [0, 256, 512, 768].map((y) => [`${x}:${y}`, 1]))),
        paint = vi.fn(),
        layer = memoryLayer({ ready: true, version: 1, base: "/table" } as TableSession, paint, size, () => still, map.track),
        drawImage = vi.fn(),
        draw = () => layer.draw({ drawImage } as unknown as CanvasRenderingContext2D, { map: size, view: size, camera: { x: 0, y: 0, zoom: 1 } } as Frame),
        steady = () =>
            settled(paint, () => {
                draw()
                expect(table.used).toBeLessThanOrEqual(table.budget.bytes)
            })
    try {
        layer.update({ scope: "a", revision: 1, parts })
        await steady()
        // Dezesseis blocos inteiros ocupariam oito vezes o limite; no quarto da resolução, todos cabem.
        expect(get.mock.calls.map(([, { params }]) => params.scale)).toEqual([4])
        expect(table.used).toBe(full + (16 * full) / 16)
        drawImage.mockClear()
        draw()
        expect(drawImage).toHaveBeenCalledTimes(16)
        // Com metade do orçamento, nada passa do limite, e os pedidos param.
        table.strain("context")
        expect(table.budget.level()).toBe(1)
        await steady()
        const asked = get.mock.calls.length
        await steady()
        expect(get).toHaveBeenCalledTimes(asked)
    } finally {
        layer.reset()
        expect(table.usage.snapshot().active).toBeLessThanOrEqual(full)
        table.budget.reset()
        vi.unstubAllGlobals()
    }
})
it("sem lugar algum, o bloco não é pedido e continua coberto", () => {
    get.mockReset()
    const table = new TableResources(() => ({ bytes: 10, concurrency: 4 })),
        drawImage = vi.fn(),
        layer = memoryLayer({ ready: true, version: 1, base: "/table" } as TableSession, vi.fn(), { width: 300, height: 300 }, () => still, table.scope(Rank.seen).track)
    layer.update({ scope: "a", revision: 1, parts: { "0:0": 1 } })
    layer.draw({ drawImage } as unknown as CanvasRenderingContext2D, { map: { width: 300, height: 300 }, view: { width: 100, height: 100 }, camera: { x: 0, y: 0, zoom: 1 } } as Frame)
    expect(get).not.toHaveBeenCalled()
    expect(drawImage).not.toHaveBeenCalled()
})
it("enquanto só há a miniatura, a máscara guardada também ocupa a cota, e sai dela quando o original chega", async () => {
    const { remember } = await import("@/features/campaigns/vision/light-mask"),
        block = 256 * 256 * 4
    let scale = 1
    vi.mocked(remember).mockImplementation(() => ({ width: 256 / scale, height: 256 / scale }) as HTMLCanvasElement)
    vi.stubGlobal("Image", class { async decode() {} })
    get.mockReset().mockImplementation(async (_: string, { params }: { params: { keys: string; scale: number } }) => {
        scale = params.scale
        return { data: { data: Object.fromEntries(params.keys.split(",").map((key) => [key, "imagem"])) } }
    })
    // Cabem quatro blocos inteiros, mas não com as máscaras deles.
    const table = new TableResources(() => ({ bytes: 6 * block, concurrency: 4 })),
        source = { detailed: false, image: undefined, paint: vi.fn() },
        size = { width: 512, height: 512 },
        paint = vi.fn(),
        layer = memoryLayer({ ready: true, version: 1, base: "/table" } as TableSession, paint, size, () => source, table.scope(Rank.seen).track),
        steady = () =>
            settled(paint, () => {
                layer.draw({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D, { map: size, view: size, camera: { x: 0, y: 0, zoom: 1 } } as Frame)
                expect(table.used).toBeLessThanOrEqual(table.budget.bytes)
            })
    try {
        layer.update({ scope: "a", revision: 1, parts: { "0:0": 1, "0:256": 1, "256:0": 1, "256:256": 1 } })
        // Original pendente ou recusado: o custo dobrado continua contado.
        await steady()
        expect(get.mock.calls.map(([, { params }]) => params.scale)).toEqual([2])
        expect(table.used).toBe(4 * (block / 4) * 2)
        source.detailed = true
        get.mockReturnValue(new Promise(() => {}))
        layer.draw({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D, { map: size, view: size, camera: { x: 0, y: 0, zoom: 0.5 } } as Frame)
        expect(table.used).toBe(4 * (block / 4))
    } finally {
        layer.reset()
        vi.unstubAllGlobals()
    }
})
it("refazer o bloco com o original não solta o lugar da versão maior que ainda está sendo pedida", async () => {
    const { remember } = await import("@/features/campaigns/vision/light-mask"),
        block = 256 * 256 * 4,
        answers: (() => void)[] = []
    vi.mocked(remember).mockImplementation((_source, _map, _x, _y, mask) => ({ width: mask.naturalWidth, height: mask.naturalHeight }) as HTMLCanvasElement)
    vi.stubGlobal("Image", class {
        src = ""
        get naturalWidth() {
            return Number(this.src.split(",")[1])
        }
        get naturalHeight() {
            return this.naturalWidth
        }
        async decode() {}
    })
    get.mockReset().mockImplementation((_: string, { params }: { params: { scale: number } }) => new Promise((done) => answers.push(() => done({ data: { data: { "0:0": String(256 / params.scale) } } }))))
    const table = new TableResources(() => ({ bytes: 4 * block, concurrency: 4 })),
        map = table.scope(Rank.seen),
        source = { detailed: false, image: undefined, paint: vi.fn() },
        size = { width: 256, height: 256 },
        paint = vi.fn(),
        layer = memoryLayer({ ready: true, version: 1, base: "/table" } as TableSession, paint, size, () => source, map.track),
        draw = (zoom: number) => {
            const drawImage = vi.fn()
            layer.draw({ drawImage } as unknown as CanvasRenderingContext2D, { map: size, view: size, camera: { x: 0, y: 0, zoom } } as Frame)
            return drawImage.mock.calls.map(([img]) => (img as HTMLCanvasElement).width)
        },
        answer = () => finished(paint, answers.shift()!)
    try {
        layer.update({ scope: "a", revision: 1, parts: { "0:0": 1 } })
        draw(0.5)
        await answer()
        expect(table.used).toBe((block / 4) * 2)
        // Outra região em preparo: ela não pode ser tirada do lugar.
        expect(typeof table.reserve(map, 2 * block, Rank.seen, 0, vi.fn())).toBe("object")
        expect(draw(1)).toEqual([128])
        expect(get.mock.calls.map(([, { params }]) => params.scale)).toEqual([2, 1])
        expect(table.used).toBe(4 * block)

        source.detailed = true
        draw(1)
        expect(remember).toHaveBeenCalled()
        expect(table.used).toBe(4 * block)
        expect(table.reserve(map, 1.5 * block, Rank.seen, 1, vi.fn())).toBe("full")

        await answer()
        expect(draw(1)).toEqual([256])
        // Terminado o pedido, a sobra é devolvida.
        expect(table.used).toBe(3 * block)
        expect(get).toHaveBeenCalledTimes(2)
    } finally {
        layer.reset()
        expect(table.used).toBe(2 * block)
        vi.unstubAllGlobals()
    }
})
