/** @vitest-environment happy-dom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { WindowProvider } from "@/core/context/window-context"
import CampaignTable from "@/features/campaigns/components/table/CampaignTable"
import { TableLight } from "@/features/campaigns/engine/light"
import { mapUsage } from "@/features/campaigns/engine/map-telemetry"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import { fragments } from "@/features/campaigns/vision/reconciliation"
import { newToken, type Board } from "@/features/campaigns/tokens/schema"
import { daylight } from "@/features/campaigns/vision/schema"
import type { Campaign } from "@/features/campaigns/types"
import { setEnginePreference } from "@/features/vtt-engine/preferences"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { loadWasmCore } from "@/features/vtt-engine/wasm-loader"
import { fakeExports } from "../../backend/vtt-engine/fake-wasm"

/** A mesa de verdade, do contêiner ao Canvas. Só rede, sala, binário e contexto 2D são simulados. */
const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), table: {} as object, session: {} as object }))
vi.mock("@/lib/api", () => ({ api: { get: m.get, post: m.post }, unwrapApi: (x: unknown) => x, apiErrorMessage: (_: unknown, text: string) => text }))
vi.mock("@/features/vtt-engine/wasm-loader", () => ({ loadWasmCore: vi.fn() }))
vi.mock("@/features/campaigns/hooks/useCampaignTable", async (original) => ({
    ...(await original<typeof import("@/features/campaigns/hooks/useCampaignTable")>()),
    useCampaignResource: () => m.table,
}))
vi.mock("@/features/campaigns/hooks/useTokenRealtime", () => ({ useTokenRealtime: () => ({ frames: [], send: vi.fn() }) }))
vi.mock("@/features/campaigns/table/realtime/session", async (original) => ({
    ...(await original<typeof import("@/features/campaigns/table/realtime/session")>()),
    useTableSession: () => m.session,
}))

const me = { id: "m", userId: "u", name: "Ana", role: "owner", primaryColor: "#ff0000" }
const campaign = { id: "c", name: "Sal", me, members: [me] } as unknown as Campaign
const scene = {
    id: "s", name: "Torre", revision: 2, width: 800, height: 600, mapId: "a", mapVersion: 1, mapVersionId: "v1", image: "/map",
    imageRevision: 1, grid: { ...initialGrid, x: 13, y: -7, rotation: 32 },
}
let texts: string[], frames: Map<number, () => void>, client: QueryClient, room: TableSession, unmount: (() => void) | undefined
const frame = () => act(() => {
    const due = [...frames.values()]
    frames.clear()
    texts = []
    due.forEach((run) => run())
})
beforeEach(() => {
    localStorage.clear()
    setEnginePreference("grid", "auto")
    setEnginePreference("measurement", "auto")
    vi.mocked(loadWasmCore).mockReset().mockImplementation(async () => createWasmCore(fakeExports()))
    m.get.mockImplementation(() => new Promise(() => {}))
    m.post.mockImplementation(() => new Promise(() => {}))
    texts = []
    frames = new Map()
    let id = 0
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => (frames.set(++id, run), id))
    vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key))
    // Sem cópia do mapa no navegador: a volta rápida não guarda nada, e nenhum pedido sai para a rede.
    vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 504 })))
    vi.spyOn(HTMLCanvasElement.prototype, "clientWidth", "get").mockReturnValue(800)
    vi.spyOn(HTMLCanvasElement.prototype, "clientHeight", "get").mockReturnValue(600)
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600))
    HTMLCanvasElement.prototype.setPointerCapture = vi.fn()
    HTMLImageElement.prototype.decode = async () => {}
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
        const known: Record<string | symbol, unknown> = {
            canvas: this,
            measureText: () => ({ width: 40 }),
            fillText: (text: string) => void texts.push(text),
            getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        }
        return new Proxy(known, { get: (target, key) => (key in target ? target[key] : vi.fn(() => ({ addColorStop: vi.fn() }))) }) as never
    })
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    room = new TableSession(campaign, "s", 1, client, vi.fn())
    room.ready = true
    room.bindCanvas(vi.fn())
    const board: Board = { version: 1, revision: 1, sequence: 1, conflicts: [], items: [] }
    for (const part of fragments({ board, revision: 1, replace: true }, 1)) room.receive(part as unknown as Parameters<TableSession["receive"]>[0])
    m.table = { data: { version: 1, activeScene: scene } }
    m.session = { room, hidden: false, hide: vi.fn(), publish: false, toggle: vi.fn() }
})
afterEach(() => {
    unmount?.()
    room.disconnect()
    client.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})

const at = (clientX: number, clientY: number) => ({ pointerId: 1, button: 0, buttons: 1, pointerType: "mouse", clientX, clientY })
/** Mesa aberta com Medir escolhida. */
async function mount() {
    ;({ unmount } = render(
        <QueryClientProvider client={client}>
            <WindowProvider>
                <CampaignTable campaign={campaign} paused={false} presence={null} />
            </WindowProvider>
        </QueryClientProvider>,
    ))
    const map = await screen.findByLabelText("Mapa")
    await waitFor(() => expect(map).toHaveAttribute("aria-busy", "false"))
    act(() => map.focus())
    fireEvent.keyDown(map, { code: "KeyR", key: "r" })
    frame()
    return map
}

it("medir na mesa montada usa o motor escolhido no painel, e a amostra vem do Canvas", async () => {
    const map = await mount()
    /** Uma régua por movimentos, com um quadro do Canvas a cada um. Devolve o último rótulo pintado. */
    const ruler = () => {
        fireEvent.pointerDown(map, at(120, 130))
        for (const [x, y] of [[200, 180], [320, 260], [470, 390]] as const) {
            fireEvent.pointerMove(map, at(x, y))
            frame()
        }
        const label = texts.find((text) => / m$| ft$/.test(text))
        // Outra coisa redesenha a mesa com a régua parada: não é quadro de movimento.
        fireEvent.pointerLeave(map, at(470, 390))
        expect(frames.size).toBe(1)
        frame()
        fireEvent.pointerUp(map, at(470, 390))
        frame()
        return label
    }
    const resource = (name: string) => within(document.querySelector<HTMLElement>(`[data-engine-resource="${name}"]`)!)
    const drawn = (mix: string) => document.querySelector(`[data-engine-frames="${mix}"]`)?.textContent ?? ""

    // Passar o ponteiro com Medir escolhida pinta o marcador e não baixa nada.
    fireEvent.pointerMove(map, { ...at(90, 90), buttons: 0 })
    frame()
    expect(loadWasmCore).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole("button", { name: "Diagnóstico" }))
    await screen.findByRole("dialog", { name: "Diagnóstico" })
    for (const name of ["grid", "measurement"]) fireEvent.click(resource(name).getByText("Clássico"))
    const classic = ruler()
    expect(classic).toBeTruthy()
    expect(loadWasmCore).not.toHaveBeenCalled()
    await waitFor(() => expect(drawn("classic")).toMatch(/Amostra3 quadros/))
    expect(drawn("rust")).toBe("")

    for (const name of ["grid", "measurement"]) fireEvent.click(resource(name).getByText("Rust"))
    await waitFor(() => expect(resource("measurement").getByText(/Motor Rust disponível/)).toBeTruthy())
    expect(ruler()).toBe(classic)
    await waitFor(() => expect(drawn("rust")).toMatch(/Amostra3 quadros/))
    expect(drawn("classic")).toMatch(/Amostra3 quadros/)
    for (const name of ["grid", "measurement"]) expect(resource(name).getByText("Rust (WASM)")).toBeTruthy()
    expect(document.querySelector('[data-engine-operations="measurement-rust"]')).toBeTruthy()
})

it("a conclusão é do motor que calculou os pontos finais, mesmo soltando antes do quadro", async () => {
    let broken = false
    const base = fakeExports() as unknown as Record<string, (x: number, y: number) => number>,
        reach = vi.fn((x: number, y: number) => {
            if (broken) throw new Error("trap")
            return base.meridiano_trail_reach(x, y)
        })
    vi.mocked(loadWasmCore).mockImplementation(async () => createWasmCore({ ...base, meridiano_trail_reach: reach } as never))
    const map = await mount()
    fireEvent.click(screen.getByRole("button", { name: "Diagnóstico" }))
    const dialog = await screen.findByRole("dialog", { name: "Diagnóstico" })
    const resource = within(document.querySelector<HTMLElement>('[data-engine-resource="measurement"]')!)
    fireEvent.click(resource.getByText("Rust"))
    await waitFor(() => expect(resource.getByText(/Motor Rust disponível/)).toBeTruthy())
    reach.mockClear()

    // Nenhum quadro entre pressionar e soltar: a ponta final é calculada ao concluir.
    fireEvent.pointerDown(map, at(120, 130))
    fireEvent.pointerMove(map, at(320, 260))
    fireEvent.pointerUp(map, at(470, 390))
    expect(reach).toHaveBeenCalledOnce()
    frame()
    await waitFor(() => expect(dialog.textContent).toMatch(/1 de 1 concluídas/))

    // A prévia saiu no Rust, e a conta da ponta final falhou: a conclusão é do clássico.
    fireEvent.pointerDown(map, at(120, 130))
    fireEvent.pointerMove(map, at(320, 260))
    frame()
    expect(reach.mock.calls.length).toBeGreaterThan(1)
    broken = true
    fireEvent.pointerUp(map, at(470, 390))
    frame()
    await waitFor(() => expect(dialog.textContent).toMatch(/1 de 2 concluídas/))
    expect(dialog.textContent).toMatch(/Iniciadas no Rust e concluídas no clássico1/)
    expect(dialog.textContent).toMatch(/voltas ao clássico1 · 1/)
})

it("um mapa grande abre pela miniatura, refina no Rust e não interfere na régua em curso", async () => {
    setEnginePreference("map", "auto")
    mapUsage.clear()
    const decode = new Map<string, () => void>()
    HTMLImageElement.prototype.decode = function (this: HTMLImageElement) {
        return new Promise((resolve) => decode.set(this.getAttribute("src")!, resolve))
    }
    // O binário e os recortes só chegam quando o teste mandar.
    let ready!: () => void
    vi.mocked(loadWasmCore).mockImplementation(() => new Promise((resolve) => (ready = () => resolve(createWasmCore(fakeExports())))))
    const blocks: (() => void)[] = []
    vi.spyOn(HTMLImageElement.prototype, "naturalWidth", "get").mockReturnValue(4000)
    vi.spyOn(HTMLImageElement.prototype, "naturalHeight", "get").mockReturnValue(3000)
    vi.stubGlobal("createImageBitmap", (...args: unknown[]) => {
        const { resizeWidth: width, resizeHeight: height } = args[5] as { resizeWidth: number; resizeHeight: number }
        return new Promise((resolve) => blocks.push(() => resolve({ width, height, close: vi.fn() })))
    })
    m.table = { data: { version: 1, activeScene: { ...scene, width: 4000, height: 3000, thumbnail: "/mini" } } }
    ;({ unmount } = render(
        <QueryClientProvider client={client}>
            <WindowProvider>
                <CampaignTable campaign={campaign} paused={false} presence={null} />
            </WindowProvider>
        </QueryClientProvider>,
    ))
    const map = await screen.findByLabelText("Mapa")
    await waitFor(() => expect(decode.size).toBe(2))
    expect(map).toHaveAttribute("aria-busy", "true")
    await act(async () => decode.get("/mini")!())
    expect(map).toHaveAttribute("aria-busy", "false")
    expect(loadWasmCore).not.toHaveBeenCalled()

    // O original chega com a régua no meio do gesto.
    act(() => map.focus())
    fireEvent.keyDown(map, { code: "KeyR", key: "r" })
    fireEvent.pointerDown(map, at(120, 130))
    fireEvent.pointerMove(map, at(320, 260))
    frame()
    expect(texts.some((text) => / m$/.test(text))).toBe(true)
    await act(async () => decode.get("/map")!())
    frame()
    expect(screen.getByText("Refinando mapa…")).toBeTruthy()
    // Com a câmera parada, o Rust fica pronto antes dos recortes e assume o plano.
    await act(async () => ready())
    frame()
    for (let i = 0; i < 10 && blocks.length; i++) {
        await act(async () => blocks.splice(0).forEach((settle) => settle()))
        frame()
    }
    expect(screen.queryByText("Refinando mapa…")).toBeNull()
    fireEvent.pointerMove(map, at(470, 390))
    frame()
    expect(texts.some((text) => / m$/.test(text))).toBe(true)
    fireEvent.pointerUp(map, at(470, 390))
    const { started, modes } = mapUsage.snapshot().table
    expect([started, modes.typescript.opened, modes.rust.completed]).toEqual([1, 0, 1])
    expect(screen.getByLabelText("Mapa")).toBe(map)
})

it("a luz do mestre passa pelo motor da mesa, e a porta que abre muda a sombra sem remontar", async () => {
    setEnginePreference("light", "auto")
    const images: { data: Uint8ClampedArray; width: number }[] = []
    vi.stubGlobal("ImageData", class {
        constructor(public data: Uint8ClampedArray, public width: number) {
            images.push(this)
        }
    })
    const base = fakeExports() as unknown as Record<string, (...n: number[]) => number>,
        rust = vi.fn(base.meridiano_light_master)
    vi.mocked(loadWasmCore).mockImplementation(async () => createWasmCore({ ...base, meridiano_light_master: rust } as never))
    m.table = { data: { version: 1, activeScene: { ...scene, grid: { ...initialGrid, size: 50, distance: 5 } } } }
    const torch = { enabled: true, bright: 5, dim: 5, angle: 360, direction: 0, intensity: 1, color: "#ffffff" }
    let revision = 1
    /** O que a sala entrega ao mestre: uma tocha e, ao lado, uma parede com porta. */
    const publish = (open: boolean, x = 128) => act(() => {
        revision++
        const board = {
            version: 1, revision, sequence: revision, conflicts: [],
            items: [{ ...newToken({ kind: "pseudo", name: "Tocha" }, "a".repeat(24), revision, { x, y: 128 }, 0), light: torch, color: "#ffffff", canMove: true, canFrame: false }],
            vision: { shared: true, empty: false },
            barriers: { stamp: `s${revision}`, enabled: true, doors: [], graph: {
                enabled: true,
                ambient: { ...daylight, level: "dark" },
                vertices: [{ id: "a", x: 180, y: 0, revision: 0 }, { id: "b", x: 180, y: 256, revision: 0 }],
                walls: [{ id: "w", a: "a", b: "b", revision: 0 }],
                doors: [{ id: "d", wall: "w", start: 0.4, end: 0.6, open, locked: false, secret: false, revision: 0 }],
            } },
        } as unknown as Board
        for (const part of fragments({ board, revision, replace: true }, revision)) room.receive(part as unknown as Parameters<TableSession["receive"]>[0])
    })
    /** Claridade num ponto do bloco da tocha, o único com luz, no último cálculo. */
    const at = (x: number, y = 128) => {
        const { data, width } = images.at(-1)!,
            step = 256 / width
        return data[(Math.floor(y / step) * width + Math.floor(x / step)) * 4]
    }
    /** Desenha até a mesa parar de pedir quadros. */
    const settle = () => {
        for (let i = 0; i < 40 && frames.size; i++) frame()
    }
    const opened = vi.spyOn(TableLight.prototype, "open")
    publish(false)
    await mount()
    await waitFor(() => {
        settle()
        expect(images.length).toBeGreaterThan(0)
    })
    expect(at(200)).toBe(107)
    await waitFor(() => expect(loadWasmCore).toHaveBeenCalled())
    await act(async () => {})
    const mounted = opened.mock.calls.length
    expect(mounted).toBeGreaterThan(0)

    rust.mockClear()
    images.length = 0
    publish(true)
    await waitFor(() => {
        settle()
        expect(images.length).toBeGreaterThan(0)
    })
    expect(at(200)).toBeGreaterThan(107)
    expect(rust).toHaveBeenCalled()
    expect(opened).toHaveBeenCalledTimes(mounted)

    // A posição vem do desenho dos tokens da mesa.
    images.length = 0
    publish(false, 100)
    await waitFor(() => {
        settle()
        expect(images.length).toBeGreaterThan(0)
        expect(at(100)).toBeGreaterThan(250)
    })
    expect(at(200)).toBe(107)
    expect(opened).toHaveBeenCalledTimes(mounted)
})
