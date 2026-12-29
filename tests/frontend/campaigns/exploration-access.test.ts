/** @vitest-environment happy-dom */
import { AxiosError, type AxiosResponse } from "axios"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { FogScene } from "@/features/campaigns/engine/fog"
import { memoryLayer } from "@/features/campaigns/exploration/renderer"
import type { Frame } from "@/features/campaigns/maps/renderer"
import type { TableSession } from "@/features/campaigns/table/realtime/session"

const get = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api", () => ({ api: { get } }))
vi.mock("@/features/campaigns/vision/light-mask", () => ({
    VEIL: "#060811",
    remember: vi.fn((_source, _map, _x, _y, _mask, darken?: (a: Uint8ClampedArray, b: Uint8ClampedArray) => unknown) => {
        darken?.(new Uint8ClampedArray(4), new Uint8ClampedArray(4))
        return { width: 1, height: 1 }
    }),
}))

const refused = (status: number) => new AxiosError("x", undefined, undefined, undefined, { status } as AxiosResponse)
const frame = { map: { width: 300, height: 300 }, view: { width: 200, height: 200 }, camera: { x: 0, y: 0, zoom: 1 } } as Frame
const manifest = (scope = "a", revision = 1) => ({ scope, revision, parts: { "0:0": revision } })
type Answer = { scope?: () => unknown; keys?: () => unknown }
/** O manifesto e os fragmentos saem do mesmo endereço: só o segundo diz quais quer. */
const server = (answer: Answer) =>
    get.mockImplementation(async (_url: string, { params }: { params: { keys?: string } }) => ({ data: { data: params.keys ? answer.keys!() : answer.scope!() } }))
const throwing = (error: unknown) => () => {
    throw error
}
function open(fog?: FogScene) {
    const room = { ready: true, version: 4, base: "/table", sceneId: "andar-1", presentation: "p1", resync: vi.fn() },
        ctx = { drawImage: vi.fn(), fillRect: vi.fn() },
        painted = new Map<string, HTMLCanvasElement>(),
        layer = memoryLayer(room as unknown as TableSession, vi.fn(), { width: 300, height: 300 }, () => ({ detailed: true, image: undefined, paint: vi.fn() }) as never, undefined, fog),
        draw = () => layer.draw(ctx as unknown as CanvasRenderingContext2D, frame, painted)
    /** Desenha, espera a resposta e a próxima tentativa, e desenha de novo. */
    const turn = async (ms = 0) => {
        draw()
        await vi.advanceTimersByTimeAsync(ms)
        draw()
    }
    return { room, ctx, painted, layer, draw, turn }
}
beforeEach(() => {
    vi.useFakeTimers()
    get.mockReset()
    vi.stubGlobal("Image", class { async decode() {} })
})
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
})
async function remembered(fog?: FogScene) {
    const own = open(fog)
    server({ keys: () => ({ "0:0": "x" }) })
    own.layer.update(manifest())
    await own.turn()
    expect(own.painted.size).toBe(1)
    own.layer.update(manifest("a", 2))
    return own
}

it("pede os fragmentos do andar aberto", async () => {
    const { layer } = await remembered()
    expect(get).toHaveBeenCalledWith("/table/exploration", expect.objectContaining({ headers: { "X-Scene": "andar-1" }, params: expect.objectContaining({ keys: "0:0", version: 4 }) }))
    layer.destroy()
})
it("queda de rede, prazo e 5xx mantêm a lembrança na tela e não pedem sincronização", async () => {
    const { layer, room, painted, turn, ctx } = await remembered()
    for (const error of [new AxiosError("rede"), refused(503), refused(408), refused(429), new AxiosError("prazo", "ECONNABORTED")]) {
        server({ keys: throwing(error), scope: () => manifest() })
        await turn(10_000)
    }
    expect(painted.size).toBe(1)
    expect(ctx.fillRect).not.toHaveBeenCalled()
    expect(room.resync).not.toHaveBeenCalled()
    layer.destroy()
})
it.each([403, 404, 409])("recusa %i: cobre na primeira, confere o manifesto e pede uma sincronização só na terceira", async (status) => {
    const { layer, room, painted, turn } = await remembered()
    server({ keys: throwing(refused(status)), scope: throwing(refused(status)) })
    get.mockClear()
    await turn()
    expect(painted.size).toBe(0)
    await turn(300)
    await turn(0)
    expect(room.resync).not.toHaveBeenCalled()
    expect(get.mock.calls.at(-1)![1].params).toEqual({ as: undefined, version: 4 })
    expect(painted.size).toBe(0)
    for (let i = 0; i < 5; i++) await turn(10_000)
    expect(room.resync).toHaveBeenCalledOnce()
    layer.destroy()
    expect(vi.getTimerCount()).toBe(0)
})
it.each([["prazo", new AxiosError("prazo", "ECONNABORTED")], ["503", refused(503)]])("403 seguido de %s na conferência: continua coberta até uma leitura autorizada", async (_name, error) => {
    const { layer, room, painted, turn } = await remembered()
    server({ keys: throwing(refused(403)), scope: throwing(error) })
    await turn()
    expect(painted.size).toBe(0)
    for (let i = 0; i < 4; i++) {
        await turn(10_000)
        expect(painted.size).toBe(0)
    }
    expect(room.resync).not.toHaveBeenCalled()
    server({ keys: () => ({ "0:0": "x" }), scope: () => manifest("a", 2) })
    await turn(10_000)
    await turn()
    expect(painted.size).toBe(1)
    layer.destroy()
})
it("recusa passageira com o mesmo escopo volta sozinha, sem sincronizar", async () => {
    const { layer, room, painted, turn, ctx } = await remembered()
    let refusals = 1
    server({ scope: () => manifest("a", 2), keys: () => (refusals-- > 0 ? throwing(refused(409))() : { "0:0": "x" }) })
    await turn(300)
    await turn(0)
    expect(ctx.drawImage).toHaveBeenCalledTimes(2)
    expect(painted.size).toBe(1)
    expect(room.resync).not.toHaveBeenCalled()
    layer.destroy()
})
it("o escopo mudou no servidor: não pede fragmentos com o escopo vencido", async () => {
    const { layer, painted, turn } = await remembered()
    server({ keys: throwing(refused(409)), scope: () => manifest("outro", 2) })
    await turn(300)
    get.mockClear()
    await turn(600)
    expect(get.mock.calls.length).toBeGreaterThan(0)
    expect(get.mock.calls.every(([, { params }]) => !params.keys)).toBe(true)
    expect(painted.size).toBe(0)
    layer.destroy()
})
it("uma resposta de outra apresentação da mesa é descartada", async () => {
    const { layer, room, painted, draw } = open()
    let answer!: (value: unknown) => void
    get.mockReturnValue(new Promise((done) => (answer = done)))
    layer.update(manifest())
    draw()
    room.presentation = "p2"
    answer({ data: { data: { "0:0": "x" } } })
    await vi.advanceTimersByTimeAsync(0)
    get.mockReturnValue(new Promise(() => {}))
    draw()
    expect(painted.size).toBe(0)
    layer.destroy()
})
it("o motor falhou depois: o que ele compôs sai da tela e é pedido de novo; câmera não recompõe nada", async () => {
    let valid = true
    const fog: FogScene = { darken: vi.fn((pixels) => pixels), origin: 0, holds: () => valid, release: vi.fn() },
        { layer, painted, draw, turn, ctx } = await remembered(fog)
    await turn()
    const composed = vi.mocked(fog.darken).mock.calls.length
    for (let i = 0; i < 20; i++) draw()
    expect(fog.darken).toHaveBeenCalledTimes(composed)
    get.mockClear()
    valid = false
    draw()
    expect(ctx.fillRect).toHaveBeenCalled()
    expect(painted.size).toBe(0)
    valid = true
    await turn()
    expect(get).toHaveBeenCalledOnce()
    expect(painted.size).toBe(1)
    layer.destroy()
    expect(fog.release).toHaveBeenCalledOnce()
})
