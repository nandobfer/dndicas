/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { MapEngine } from "@/features/campaigns/engine/map"
import type { MapState } from "@/features/campaigns/maps/progressive-loader"
import type { ProgressiveSource } from "@/features/campaigns/maps/map-source"
import type { Frame } from "@/features/campaigns/maps/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { classicCore } from "@/features/campaigns/engine/classic"
import { EngineRuntime } from "@/features/vtt-engine/runtime"

const size = { width: 4096, height: 3000 }
/** Quem o servidor deixa abrir cada mapa, e o arquivo atual dele. */
let tags: Record<string, string | undefined>
let asked: { url: string; cache?: string }[]
let bitmaps: { close: ReturnType<typeof vi.fn> }[]
let held: (() => void)[] | undefined
let maps: MapEngine
const flush = () => new Promise<void>((next) => setTimeout(next))

beforeEach(() => {
    tags = { "/a": '"1"', "/b": '"2"' }
    asked = []
    bitmaps = []
    held = undefined
    vi.stubGlobal("devicePixelRatio", 1)
    vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(async function (this: HTMLImageElement) {
        Object.defineProperties(this, { naturalWidth: { value: size.width }, naturalHeight: { value: size.height } })
    })
    vi.stubGlobal("createImageBitmap", vi.fn(async (...args: unknown[]) => {
        const { resizeWidth: width, resizeHeight: height } = args[5] as { resizeWidth: number; resizeHeight: number },
            bitmap = { width, height, close: vi.fn() }
        bitmaps.push(bitmap)
        if (held) await new Promise<void>((go) => held!.push(go))
        return bitmap
    }))
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
        asked.push({ url, cache: init.cache })
        const tag = tags[url]
        if (init.cache === "only-if-cached") return new Response("x", { headers: { ETag: tag ?? "" } })
        if (!tag) return new Response(null, { status: 404 })
        return new Response(null, { status: new Headers(init.headers).get("If-None-Match") === tag ? 304 : 200 })
    }))
    maps = new MapEngine(new EngineRuntime({ classic: classicCore, load: () => new Promise(() => {}), preference: () => "auto" }))
    maps.resources.identify("ana")
})
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})
function open(image = "/a", retain: string | undefined = image) {
    const states: MapState[] = []
    let source!: ProgressiveSource
    const map = maps.open({ ...size, image, thumbnail: `${image}-mini`, video: false, retain }, "table", (state, from) => (states.push(state), (source = from as ProgressiveSource)), vi.fn())
    const paint = () => {
        const drawn: unknown[] = []
        const frame: Frame = { camera: { x: 0, y: 0, zoom: 0.2 }, grid: initialGrid, tool: "move", pointer: { x: 0, y: 0 }, free: false, selected: false, view: { width: 800, height: 600 }, map: size }
        source.paint({ drawImage: (from: unknown) => drawn.push(from) } as unknown as CanvasRenderingContext2D, frame)
        return drawn
    }
    const refine = async () => {
        for (let i = 0; i < 40 && states.at(-1) !== "ready"; i++) {
            await flush()
            paint()
        }
        await flush()
        expect(states.at(-1)).toBe("ready")
        expect(bitmaps.length).toBeGreaterThan(0)
    }
    return { map, states, paint, refine }
}
const closed = () => bitmaps.filter((b) => b.close.mock.calls.length).length

it("A → B → A aproveita as regiões, sem preparar de novo, depois de o servidor confirmar", async () => {
    const first = open()
    await first.refine()
    const prepared = bitmaps.length
    first.map.destroy()
    expect(closed()).toBe(0)
    const b = open("/b")
    await b.refine()
    b.map.destroy()
    const total = bitmaps.length
    const again = open()
    await again.refine()
    expect(bitmaps).toHaveLength(total)
    expect(asked).toContainEqual({ url: "/a", cache: "no-store" })
    expect(maps.resources.usage.snapshot().reused.count).toBe(prepared)
    // Uma limpeza atrasada da primeira A não mexe na nova.
    first.map.destroy()
    expect(closed()).toBe(0)
})
it.each([["acesso retirado", undefined], ["arquivo trocado", '"9"']])("%s: nada guardado é desenhado", async (_, tag) => {
    const first = open()
    await first.refine()
    const prepared = bitmaps.length
    first.map.destroy()
    tags["/a"] = tag
    open()
    await flush()
    await flush()
    expect(closed()).toBe(prepared)
    expect(maps.resources.usage.snapshot().reused.count).toBe(0)
})
it("outra pessoa, papel ou acesso não encontra nada", async () => {
    const first = open()
    await first.refine()
    first.map.destroy()
    maps.resources.identify("bia")
    expect(closed()).toBe(bitmaps.length)
    expect(maps.resources.used).toBe(0)
})
it("perder o acesso com o mapa aberto impede guardá-lo", async () => {
    const first = open()
    await first.refine()
    maps.resources.identify("ana:sem acesso")
    first.map.destroy()
    expect(closed()).toBe(bitmaps.length)
    expect(maps.resources.used).toBe(0)
})
it("perder o acesso durante a confirmação descarta a volta", async () => {
    const first = open()
    await first.refine()
    first.map.destroy()
    open()
    maps.resources.identify("bia")
    await flush()
    await flush()
    expect(maps.resources.usage.snapshot().reused.count).toBe(0)
})
it("sem identidade de cena, como na Preparação, fechar solta tudo", async () => {
    const first = open("/a", "")
    await first.refine()
    first.map.destroy()
    expect(closed()).toBe(bitmaps.length)
    expect(asked).toEqual([])
})
it("a região que termina depois da troca é fechada", async () => {
    held = []
    const first = open()
    await flush()
    await flush()
    first.paint()
    expect(held.length).toBeGreaterThan(0)
    first.map.destroy()
    expect(maps.resources.used).toBeGreaterThan(0)
    held.forEach((go) => go())
    await flush()
    expect(closed()).toBe(bitmaps.length)
    expect(maps.resources.used).toBe(0)
})
it("sob falta de memória, o guardado sai primeiro e a volta prepara de novo", async () => {
    const first = open()
    await first.refine()
    first.map.destroy()
    const prepared = bitmaps.length
    maps.resources.strain("context")
    expect(closed()).toBe(prepared)
    expect(maps.resources.budget.level()).toBe(0)
    await open().refine()
    expect(bitmaps.length).toBeGreaterThan(prepared)
    maps.resources.budget.reset()
})
it("vinte trocas não acumulam memória, e a saída da mesa solta tudo", async () => {
    maps.resources.enter()
    const sizes: number[] = []
    for (let i = 0; i < 20; i++) {
        const url = `/m${i % 5}`
        tags[url] = `"${url}"`
        const current = open(url)
        await current.refine()
        current.map.destroy()
        sizes.push(maps.resources.used)
    }
    expect(Math.max(...sizes.slice(5))).toBeLessThanOrEqual(maps.resources.budget.bytes / 2)
    expect(new Set(sizes.slice(5)).size).toBe(1)
    maps.resources.leave()
    expect(maps.resources.used).toBe(0)
    expect(closed()).toBe(bitmaps.length)
    expect(maps.resources.usage.snapshot().afterExit).toBe(0)
})
it("um mapa sem área na tela entrega os Canvas e o original quando falta memória; o visível não", async () => {
    let shown = true
    const empty = vi.fn(() => !shown),
        reads = vi.mocked(HTMLImageElement.prototype.decode),
        map = maps.open({ ...size, image: "/a", video: false }, "preparation", vi.fn(), vi.fn(), () => shown, empty)
    await flush()
    const original = size.width * size.height * 4,
        held = () => maps.resources.usage.snapshot().estimated
    expect([reads.mock.calls.length, held()]).toEqual([1, original])
    maps.resources.strain("context")
    expect([empty.mock.calls.length, held()]).toEqual([0, original])
    shown = false
    maps.resources.strain("context")
    expect([empty.mock.calls.length, held()]).toEqual([1, 0])
    map.destroy()
    maps.resources.budget.reset()
})
