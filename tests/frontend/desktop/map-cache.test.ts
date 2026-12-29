/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { ProgressiveSource } from "@/features/campaigns/maps/map-source"
import type { MapState } from "@/features/campaigns/maps/progressive-loader"
import type { Frame } from "@/features/campaigns/maps/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { MapAddress, MapEntry } from "@/features/desktop/cache-contract"
import type { PublishedMap } from "@/features/desktop/map-cache"
import { info, installDesktop, removeDesktop } from "./fake-desktop"

const size = { width: 4096, height: 3000 }
const empty = { replaced: 0, space: 0, expired: 0, corrupt: 0, revoked: 0, cleared: 0 }
const status = { available: true, bytes: 0, limit: 1, files: 0, pending: 0, discards: empty, faults: { read: 0, write: 0, integrity: 0, space: 0, index: 0 }, late: 0 }
const flush = async () => {
    for (let i = 0; i < 12; i++) await new Promise<void>((next) => setTimeout(next))
}

/** O disco sobrevive ao recarregamento dos módulos, como numa reabertura do aplicativo. */
let disk: Map<string, { at: MapAddress; tag: string; key: string; bytes: ArrayBuffer }>, generation: number, writing: Promise<void> | undefined
/** O que o servidor tem e para quem abre. */
let server: { tag: string; status?: number; noStore?: boolean; keyless?: boolean; offline?: boolean; held?: Promise<void> }
let asked: { kind: string; tag: string | null; expected: string | null; cache?: string; status: number }[]
let broken: boolean, opened: string[], invoke: ReturnType<typeof installDesktop>["invoke"]
const slotOf = (at: MapAddress) => [at.account, at.campaign, at.slot].join()

beforeEach(() => {
    disk = new Map()
    generation = 1
    writing = undefined
    server = { tag: '"1"' }
    asked = []
    opened = []
    broken = false
    vi.stubGlobal("devicePixelRatio", 1)
    let blobs = 0
    vi.spyOn(URL, "createObjectURL").mockImplementation(() => `blob:${++blobs}`)
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {})
    vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(async function (this: HTMLImageElement) {
        opened.push(this.getAttribute("src")!)
        if (broken) {
            broken = false
            throw new Error("decode")
        }
        Object.defineProperties(this, { naturalWidth: { value: size.width }, naturalHeight: { value: size.height } })
    })
    vi.stubGlobal("createImageBitmap", vi.fn(async (...args: unknown[]) => {
        const { resizeWidth: width, resizeHeight: height } = args[5] as { resizeWidth: number; resizeHeight: number }
        return { width, height, close: vi.fn() }
    }))
    vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string, init: RequestInit) => {
            const headers = new Headers(init.headers),
                tag = headers.get("If-None-Match"),
                kind = url.includes("mini") ? "thumbnail" : "image",
                current = kind === "image" ? server.tag : `${server.tag}-mini`
            await server.held
            if (server.offline) throw new TypeError("Failed to fetch")
            const code = server.status ?? (tag === current ? 304 : 200)
            asked.push({ kind, tag, expected: headers.get("X-Map-Cache"), cache: init.cache, status: code })
            return new Response(code === 200 ? `mapa ${current}` : null, {
                status: code,
                headers: { ETag: current, "Cache-Control": server.noStore ? "no-store" : "private, no-cache", ...(server.keyless ? {} : { "X-Map-Key": `chave ${current}` }) },
            })
        }),
    )
})
afterEach(() => {
    removeDesktop()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

/** Abre o aplicativo do zero: só o disco continua. */
async function launch({ desktop = true, capabilities = [...info.capabilities, "desktop.mapCache"], answers = {} }: { desktop?: boolean; capabilities?: string[]; answers?: Parameters<typeof installDesktop>[0] } = {}) {
    vi.resetModules()
    removeDesktop()
    if (desktop) {
        ;({ invoke } = installDesktop({
            desktop_info: () => ({ ...info, capabilities }),
            desktop_cache_find: ({ at }) => {
                const entry = disk.get(slotOf(at as MapAddress))
                return { generation, entry: entry?.at.access === (at as MapAddress).access ? { tag: entry.tag, bytes: entry.bytes.byteLength } : null }
            },
            desktop_cache_read: ({ at, tag, secret }) => {
                const entry = disk.get(slotOf(at as MapAddress))
                if (!entry || entry.tag !== tag || entry.key !== secret) throw "failed"
                return entry.bytes
            },
            desktop_cache_forget: ({ target }) => {
                generation++
                const gone = target as Record<string, string>
                for (const [slot, { at }] of disk) if (gone.kind === "others" ? at.account !== gone.account : gone.kind === "campaign" ? at.campaign === gone.campaign : at.slot === gone.slot) disk.delete(slot)
                return status
            },
            ...answers,
        }))
        const plain = invoke.getMockImplementation()!
        invoke.mockImplementation((async (command: string, args: Record<string, unknown>, options?: { headers: Record<string, string> }) => {
            if (command !== "desktop_cache_write" || answers.desktop_cache_write) return plain(command, args)
            const { at, tag, key, generation: own } = JSON.parse(options!.headers["x-map-entry"]) as MapEntry
            await writing
            if (own !== generation) throw "stale"
            disk.set(slotOf(at), { at, tag, key, bytes: (args as unknown as Uint8Array).slice().buffer as ArrayBuffer })
        }) as typeof plain)
    }
    await (await import("@/features/desktop/runtime")).connectDesktop()
    const { MapEngine } = await import("@/features/campaigns/engine/map")
    const { EngineRuntime } = await import("@/features/vtt-engine/runtime")
    const { classicCore } = await import("@/features/campaigns/engine/classic")
    const { desktopUsage } = await import("@/features/desktop/cache-telemetry")
    const maps = new MapEngine(new EngineRuntime({ classic: classicCore, load: () => new Promise(() => {}), preference: () => "auto" }))
    maps.resources.identify("ana")
    const outdated = vi.fn()
    async function open({ thumbnail, video = false, origin = "table" as const, ...patch }: Partial<PublishedMap> & { thumbnail?: string; video?: boolean; origin?: "table" | "preparation" } = {}) {
        const states: MapState[] = []
        let source!: ProgressiveSource
        const published: PublishedMap = { account: "ana", campaign: "c", member: "m", role: "player", access: 1, scene: "s", revision: 1, outdated, ...patch }
        const map = maps.open({ ...size, image: "/mapa", thumbnail, video, retain: `c:${published.scene}`, published }, origin, (state, from) => (states.push(state), (source = from as ProgressiveSource)), vi.fn())
        await flush()
        const refine = async () => {
            const frame: Frame = { camera: { x: 0, y: 0, zoom: 0.2 }, grid: initialGrid, tool: "move", pointer: { x: 0, y: 0 }, free: false, selected: false, view: { width: 800, height: 600 }, map: size }
            for (let i = 0; i < 20 && states.at(-1) !== "ready"; i++) {
                source.paint({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D, frame)
                await flush()
            }
            expect(states.at(-1)).toBe("ready")
        }
        return { map, states, refine }
    }
    return { maps, open, outdated, usage: desktopUsage.snapshot }
}
const commands = () => invoke.mock.calls.map(([command]) => command).filter((command) => command.startsWith("desktop_cache"))

it("a primeira abertura baixa uma vez e guarda; reabrir o aplicativo só confirma e lê do disco", async () => {
    const first = await launch()
    expect((await first.open()).states.at(-1)).toBe("refining")
    expect(asked).toEqual([{ kind: "image", tag: null, expected: "s:1", cache: "no-store", status: 200 }])
    expect(disk.size).toBe(1)

    const second = await launch()
    expect((await second.open()).states.at(-1)).toBe("refining")
    expect(asked.slice(1).map(({ tag, status }) => [tag, status])).toEqual([['"1"', 304]])
    expect(second.usage()).toMatchObject({ outcomes: { hit: 1, miss: 0 }, rate: 1, received: 0, reused: 'mapa "1"'.length })
    // Os bytes acompanhados pela mesa saíram depois da decodificação.
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2)
})
it("a miniatura e o original são guardados cada um no seu lugar", async () => {
    await (await launch()).open({ thumbnail: "/mapa-mini" })
    expect([...disk.values()].map(({ at }) => at.slot).sort()).toEqual(["s:image", "s:thumbnail"])
    const again = await launch()
    await again.open({ thumbnail: "/mapa-mini" })
    expect(again.usage().outcomes.hit).toBe(2)
})
it("arquivo novo no servidor substitui a cópia", async () => {
    await (await launch()).open()
    server.tag = '"2"'
    const { open, usage } = await launch()
    await open()
    expect([...disk.values()].map(({ tag }) => tag)).toEqual(['"2"'])
    expect(usage().outcomes).toMatchObject({ hit: 0, miss: 1 })
})
it("com as regiões na memória, uma só confirmação serve ao arquivo e a elas", async () => {
    const { maps, open } = await launch(),
        first = await open()
    await first.refine()
    first.map.destroy()
    asked = []
    const prepared = vi.mocked(createImageBitmap).mock.calls.length
    const back = await open()
    await back.refine()
    expect(asked.map(({ status }) => status)).toEqual([304])
    expect(prepared).toBeGreaterThan(0)
    expect(createImageBitmap).toHaveBeenCalledTimes(prepared)
    expect(maps.resources.usage.snapshot().reused.count).toBe(prepared)
})
it.each([
    ["ilegível no disco", () => disk.forEach((entry) => (entry.key = "outra"))],
    ["que não decodifica", () => void (broken = true)],
])("cópia %s é trocada por um único download", async (_, spoil) => {
    await (await launch()).open()
    spoil()
    asked = []
    const { open, usage } = await launch()
    expect((await open()).states.at(-1)).toBe("refining")
    expect(asked.map(({ tag, status }) => [tag, status])).toEqual([['"1"', 304], [null, 200]])
    expect(usage()).toMatchObject({ outcomes: { hit: 0, miss: 1 }, faults: { read: 1 }, reused: 0 })
})
it("sem servidor nada abre, mesmo com a cópia no disco", async () => {
    await (await launch()).open()
    server.offline = true
    const { open } = await launch()
    expect((await open()).states.at(-1)).toBe("failed")
    expect(commands()).toEqual(["desktop_cache_find"])
    expect(disk.size).toBe(1)
})
it.each([401, 403, 404])("resposta %i fecha o mapa e apaga a campanha do disco", async (code) => {
    await (await launch()).open()
    server.status = code
    const { open, usage, outdated } = await launch()
    expect((await open()).states.at(-1)).toBe("failed")
    expect(disk.size).toBe(0)
    expect(usage().outcomes.refused).toBe(1)
    expect(outdated).not.toHaveBeenCalled()
})
it("mesa que já mudou pede para conferir de novo, sem apagar nada", async () => {
    await (await launch()).open()
    server.status = 409
    const { open, outdated } = await launch()
    expect((await open()).states.at(-1)).toBe("failed")
    expect(outdated).toHaveBeenCalledOnce()
    expect(disk.size).toBe(1)
})
it("limpeza durante a gravação não é desfeita por ela", async () => {
    let go!: () => void
    writing = new Promise((done) => (go = done))
    const { open } = await launch()
    expect((await open()).states.at(-1)).toBe("refining")
    await (await import("@/features/desktop/map-cache")).forgetMaps({ kind: "campaign", campaign: "c" })
    go()
    await flush()
    expect(disk.size).toBe(0)
})
it("limpeza entre a confirmação e a leitura não é desfeita pela volta à rede", async () => {
    await (await launch()).open()
    asked = []
    let fail!: (error: unknown) => void
    const { open } = await launch({ answers: { desktop_cache_read: () => new Promise((_, reject) => (fail = reject)) } })
    const { states } = await open()
    expect(asked.map(({ status }) => status)).toEqual([304])
    await (await import("@/features/desktop/map-cache")).forgetMaps({ kind: "campaign", campaign: "c" })
    fail("stale")
    await flush()
    expect(states.at(-1)).toBe("refining")
    expect(asked.map(({ status }) => status)).toEqual([304, 200])
    expect(disk.size).toBe(0)
})
it("a cópia ilegível é substituída no disco pela mesma abertura", async () => {
    await (await launch()).open()
    disk.forEach((entry) => (entry.key = "outra"))
    await (await launch()).open()
    expect([...disk.values()].map(({ key }) => key)).toEqual(['chave "1"'])
})
it("mudança de acesso durante a leitura não deixa o resultado chegar à tela", async () => {
    let go!: (value: ArrayBuffer) => void
    await (await launch()).open()
    opened = []
    const { maps, open, usage } = await launch({ answers: { desktop_cache_read: () => new Promise<ArrayBuffer>((done) => (go = done)) } })
    const { states } = await open()
    maps.resources.identify("bia")
    go(new ArrayBuffer(8))
    await flush()
    expect(states.at(-1)).toBe("failed")
    expect(opened).toEqual([])
    expect(usage().outcomes).toMatchObject({ cancelled: 1, hit: 0 })
})
it("A → B → A: só a última abertura usa a resposta", async () => {
    let go!: () => void
    server.held = new Promise((done) => (go = done))
    const { open, usage } = await launch()
    const a = await open()
    a.map.destroy()
    const b = await open({ scene: "b" })
    b.map.destroy()
    const last = await open()
    go()
    await flush()
    expect([a, b, last].map(({ states }) => states.at(-1))).toEqual(["cancelled", "cancelled", "refining"])
    expect(opened).toHaveLength(1)
    expect(usage().outcomes).toMatchObject({ miss: 1, cancelled: 2 })
})
it("outra conta ou outro acesso não aproveita a cópia", async () => {
    await (await launch()).open()
    asked = []
    const { open } = await launch()
    await open({ account: "bia" })
    await open({ access: 2 })
    expect(asked.map(({ tag }) => tag)).toEqual([null, null])
})
it.each([
    ["no-store", { noStore: true }],
    ["sem chave, como na simulação do Perfix", { keyless: true }],
])("resposta %s abre o mapa e não guarda nada", async (_, patch) => {
    Object.assign(server, patch)
    const { open, usage } = await launch()
    expect((await open()).states.at(-1)).toBe("refining")
    expect(commands()).not.toContain("desktop_cache_write")
    expect(usage()).toMatchObject({ outcomes: { miss: 1 }, eligible: 0, rate: null })
})
it("falha de rede ou do servidor numa consulta elegível conta na taxa; recusa não", async () => {
    await (await launch()).open()
    const { open, usage } = await launch()
    await open()
    server.offline = true
    await open()
    server.offline = false
    server.status = 500
    await open()
    server.status = 409
    await open()
    expect(usage()).toMatchObject({ outcomes: { hit: 1, failed: 2, refused: 1 }, eligible: 3, rate: 1 / 3 })
})
it("disco cheio ou aplicativo sem resposta não impedem a abertura", async () => {
    const fail = () => {
        throw "failed"
    }
    const { open, usage } = await launch({ answers: { desktop_cache_write: fail } })
    expect((await open()).states.at(-1)).toBe("refining")
    expect(usage().faults.write).toBe(1)
    const other = await launch({ answers: { desktop_cache_find: fail } })
    expect((await other.open()).states.at(-1)).toBe("refining")
    expect(commands()).not.toContain("desktop_cache_write")
})
it("minimizar solta o original, e a volta confirma e lê do disco", async () => {
    const { open } = await launch(),
        { map, states } = await open()
    map.rest(true)
    expect(states.at(-1)).toBe("loading")
    asked = []
    map.wake()
    await flush()
    expect(states.at(-1)).toBe("refining")
    expect(asked.map(({ status }) => status)).toEqual([304])
})
it.each([
    ["web e PWA", { desktop: false }, {}],
    ["aplicativo anterior", { capabilities: info.capabilities }, {}],
    ["Preparação", {}, { origin: "preparation" as const }],
    ["mapa em vídeo", {}, { video: true }],
])("%s: o arquivo vem pelo navegador, sem passar pelo cache", async (_, setup, options) => {
    const { open, usage } = await launch(setup)
    expect(["refining", "ready"]).toContain((await open(options)).states.at(-1))
    expect(opened).toEqual(["/mapa"])
    expect(asked.filter(({ expected }) => expected)).toEqual([])
    if (!("desktop" in setup)) expect(commands()).toEqual([])
    expect(usage().rate).toBeNull()
})
