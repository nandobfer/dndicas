/** @vitest-environment happy-dom */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { WindowProvider } from "@/core/context/window-context"
import CampaignTable from "@/features/campaigns/components/table/CampaignTable"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import { fragments } from "@/features/campaigns/vision/reconciliation"
import { newToken, type Board, type View } from "@/features/campaigns/tokens/schema"
import type { Campaign } from "@/features/campaigns/types"
import { setEnginePreference } from "@/features/vtt-engine/preferences"
import { createWasmCore } from "@/features/vtt-engine/wasm-adapter"
import { loadWasmCore } from "@/features/vtt-engine/wasm-loader"
import { fakeExports } from "../../backend/vtt-engine/fake-wasm"

/** A mesa de verdade, do contêiner ao Canvas. Só rede, sala, binário e contexto 2D são simulados. */
type Socket = { reply: (m: object) => void; onClose: () => void }
const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), table: {} as object, session: {} as object, sockets: [] as Socket[] }))
vi.mock("@hocuspocus/provider", () => ({
    HocuspocusProvider: class {
        destroy = vi.fn()
        sendStateless = vi.fn()
        reply: Socket["reply"]
        onClose: () => void
        constructor(options: { onStateless: (m: { payload: string }) => void; onClose: () => void }) {
            this.reply = (data) => options.onStateless({ payload: JSON.stringify(data) })
            this.onClose = options.onClose
            m.sockets.push(this)
        }
    },
}))
vi.mock("@/lib/api", () => ({ api: { get: m.get, post: m.post }, unwrapApi: (x: unknown) => x, apiErrorMessage: (_: unknown, text: string) => text }))
vi.mock("@/features/vtt-engine/wasm-loader", () => ({ loadWasmCore: vi.fn() }))
vi.mock("@/features/campaigns/hooks/useCampaignTable", async (original) => ({
    ...(await original<typeof import("@/features/campaigns/hooks/useCampaignTable")>()),
    useCampaignResource: () => m.table,
}))
vi.mock("@/features/campaigns/table/realtime/session", async (original) => ({
    ...(await original<typeof import("@/features/campaigns/table/realtime/session")>()),
    useTableSession: () => m.session,
}))

const me = { id: "m", userId: "u", name: "Ana", role: "owner", primaryColor: "#ff0000" }
const campaign = { id: "c", name: "Sal", me, members: [me] } as unknown as Campaign
const scene = {
    id: "s", name: "Torre", revision: 2, width: 800, height: 600, mapId: "a", mapVersion: 1, mapVersionId: "v1", image: "/map",
    imageRevision: 1, grid: initialGrid,
}
const token = (id: string, x: number, revision = 1): View => ({
    ...newToken({ kind: "pseudo", name: id }, id, revision, { x, y: 210 }, 1), color: "#ffffff", canMove: true, canFrame: false, groupId: "g",
})
let texts: string[], translated: { x: number; y: number }[], frames: Map<number, () => void>, client: QueryClient, room: TableSession, unmount: (() => void) | undefined
const frame = () => act(() => {
    const due = [...frames.values()]
    frames.clear()
    texts = []
    translated = []
    due.forEach((run) => run())
})
beforeEach(() => {
    localStorage.clear()
    setEnginePreference("grid", "auto")
    setEnginePreference("measurement", "auto")
    setEnginePreference("movement", "auto")
    vi.mocked(loadWasmCore).mockReset().mockImplementation(async () => createWasmCore(fakeExports()))
    m.get.mockImplementation(() => new Promise(() => {}))
    m.post.mockImplementation(() => new Promise(() => {}))
    texts = []
    translated = []
    m.sockets.length = 0
    frames = new Map()
    let id = 0
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => (frames.set(++id, run), id))
    vi.stubGlobal("cancelAnimationFrame", (key: number) => frames.delete(key))
    vi.spyOn(HTMLCanvasElement.prototype, "clientWidth", "get").mockReturnValue(800)
    vi.spyOn(HTMLCanvasElement.prototype, "clientHeight", "get").mockReturnValue(600)
    vi.spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600))
    HTMLCanvasElement.prototype.setPointerCapture = vi.fn()
    HTMLImageElement.prototype.decode = async () => {}
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function (this: HTMLCanvasElement) {
        const known: Record<string | symbol, unknown> = {
            canvas: this,
            measureText: () => ({ width: 40 }),
            translate: (x: number, y: number) => void translated.push({ x, y }),
            fillText: (text: string) => void texts.push(text),
            getImageData: (_x: number, _y: number, w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        }
        return new Proxy(known, { get: (target, key) => (key in target ? target[key] : vi.fn(() => ({ addColorStop: vi.fn() }))) }) as never
    })
    client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    room = new TableSession(campaign, "s", 1, client, vi.fn())
    room.ready = true
    room.bindCanvas(vi.fn())
    const board: Board = { version: 1, revision: 1, sequence: 1, conflicts: [], items: [token("a", 210), token("b", 280)] }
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
/** Mesa aberta na ferramenta de seleção. */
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
    fireEvent.keyDown(map, { code: "KeyV", key: "v" })
    frame()
    return map
}

it("arrastar o grupo na mesa montada responde na hora, segura o destino e conta um arraste no Diagnóstico", async () => {
    const answer = Promise.withResolvers<{ revision: number; synced: boolean }>(),
        command = vi.spyOn(room, "command").mockReturnValue(answer.promise as never),
        begin = vi.spyOn(room, "begin")
    const map = await mount()
    fireEvent.click(screen.getByRole("button", { name: "Diagnóstico" }))
    await screen.findByRole("dialog", { name: "Diagnóstico" })
    const movement = within(document.querySelector<HTMLElement>('[data-engine-resource="movement"]')!)
    fireEvent.click(movement.getByText("Rust"))
    await waitFor(() => expect(movement.getByText(/Motor Rust disponível/)).toBeTruthy())
    const rows = () => document.querySelector('[data-engine-operations="movement-rust"]')?.textContent ?? ""
    fireEvent.pointerDown(map, at(210, 210))
    for (const x of [240, 300, 350]) {
        fireEvent.pointerMove(map, at(x, 210))
        frame()
    }
    // A sala nem respondeu à reserva e o gesto já está na tela.
    expect(begin).toHaveBeenCalledOnce()
    expect(command).not.toHaveBeenCalled()
    fireEvent.pointerUp(map, at(350, 210))
    frame()
    await waitFor(() => expect(command).toHaveBeenCalledOnce())
    expect(command.mock.calls[0][1]).toMatchObject({ action: "move", targets: [{ id: "a", revision: 1 }] })
    await waitFor(() => expect(rows()).toContain("Arrastes iniciados1"))
    expect(rows()).not.toContain("Confirmados")
    const x = (command.mock.calls[0][1] as { position: { x: number } }).position.x
    await act(async () => answer.resolve({ revision: 2, synced: true }))
    const board: Board = { version: 1, revision: 2, sequence: 2, conflicts: [], items: [token("a", x, 2), token("b", x + 70, 2)] }
    await act(async () => fragments({ board, revision: 2 }, 2).forEach((part) => room.receive(part as unknown as Parameters<TableSession["receive"]>[0])))
    await waitFor(() => expect(rows()).toContain("Confirmados1"))
    await waitFor(() => expect(rows()).toContain("Do ponteiro ao desenho (3)"))
    expect(m.post).not.toHaveBeenCalledWith(expect.stringContaining("/tokens"), expect.anything(), expect.anything())
})

/** Onde o quadro pintou os dois tokens, na linha em que eles andam. */
const painted = () => {
    act(() => room.paint?.())
    frame()
    return [...new Set(translated.filter((p) => p.y === 210).map((p) => p.x))].sort((a, b) => a - b)
}
const official = (revision: number, x: number): Board => ({
    version: 1, revision, sequence: revision, conflicts: [], items: [token("a", x, revision), token("b", x + 70, revision)],
})
type Message = Parameters<TableSession["receive"]>[0]
const deliver = (send: (m: object) => void, board: Board, generation: number, replace = false) =>
    act(async () => fragments({ board, revision: board.revision, ...(replace ? { replace } : {}) }, generation).forEach((part) => send(part)))

it("o grupo pintado segue o ponteiro, não volta à origem na soltura e volta inteiro ao desfazer", async () => {
    const answers = [Promise.withResolvers<object>(), Promise.withResolvers<object>()],
        command = vi.spyOn(room, "command").mockImplementation((() => answers[command.mock.calls.length - 1].promise) as never),
        receive = (part: object) => room.receive(part as Message)
    const map = await mount()
    expect(painted()).toEqual([210, 280])
    const drag = (type: "pointerDown" | "pointerMove" | "pointerUp", x: number) => fireEvent[type](map, { ...at(x, 210), shiftKey: true })
    drag("pointerDown", 210)
    for (const x of [240, 300]) {
        drag("pointerMove", x)
        expect(painted()).toEqual([x, x + 70])
    }
    drag("pointerUp", 300)
    // Enviado, respondido e só depois publicado: nenhum quadro mostra a origem.
    expect(painted()).toEqual([300, 370])
    await waitFor(() => expect(command).toHaveBeenCalledOnce())
    await act(async () => answers[0].resolve({ revision: 2, synced: true }))
    expect(painted()).toEqual([300, 370])
    await deliver(receive, { ...official(2, 300), undo: crypto.randomUUID() }, 2)
    expect(painted()).toEqual([300, 370])
    fireEvent.keyDown(map, { code: "KeyZ", key: "z", ctrlKey: true })
    await waitFor(() => expect(command).toHaveBeenCalledTimes(2))
    expect(command.mock.calls[1][1]).toMatchObject({ action: "undo" })
    await act(async () => answers[1].resolve({ revision: 3, synced: true }))
    await deliver(receive, official(3, 210), 3)
    expect(painted()).toEqual([210, 280])
})
it("a reconexão recomeça pelo quadro da nova admissão, e o gesto anterior não reaparece", async () => {
    m.post.mockImplementation(async (url: string) =>
        url.endsWith("/realtime/access") ? { data: { data: { url: "ws://mesa", name: "n", token: "t" } } } : new Promise(() => {}))
    const board = client.getQueryData<Board>(room.key)
    room.disconnect()
    client.setQueryData(room.key, board)
    const stop = room.connect(false)
    try {
        const roster = { type: "roster", members: [{ id: "x", member: "q" }], diceSince: 0 }
        const enter = async (index: number, state: Board) => {
            await waitFor(() => expect(m.sockets).toHaveLength(index + 1), { timeout: 10_000 })
            const { reply } = m.sockets[index]
            await deliver(reply, state, 1, true)
            await act(async () => reply(roster))
            return reply
        }
        const moving = (sequence: number, x: number, extra = {}) => ({
            type: "frame", member: "q", session: "g", sequence, ...extra,
            items: [{ id: "a", revision: 1, position: { x, y: 210 } }, { id: "b", revision: 1, position: { x: x + 70, y: 210 } }],
        })
        const settledAt = () => {
            const later = Date.now() + 1000
            const now = vi.spyOn(Date, "now").mockReturnValue(later)
            try {
                return painted()
            } finally {
                now.mockRestore()
            }
        }
        const first = await enter(0, official(1, 210))
        await mount()
        await act(async () => first(moving(1, 400, { delivery: 1, generation: 1 })))
        expect(settledAt()).toEqual([400, 470])

        await act(async () => m.sockets[0].onClose())
        expect(room.ready).toBe(false)
        expect(settledAt()).toEqual([210, 280])
        const second = await enter(1, official(4, 500))
        expect(room.ready).toBe(true)
        // O soquete antigo ainda fala, e a sala nova repassa um resto do gesto sobre a revisão de antes.
        await act(async () => first(moving(2, 440, { delivery: 2, generation: 1 })))
        await act(async () => second(moving(3, 460, { delivery: 1, generation: 1 })))
        expect(settledAt()).toEqual([500, 570])
        // Um gesto novo, sobre o quadro novo, aparece.
        const next = moving(1, 600, { delivery: 2, generation: 1, session: "h" })
        await act(async () => second({ ...next, items: next.items.map((i) => ({ ...i, revision: 4 })) }))
        expect(settledAt()).toEqual([600, 670])
    } finally {
        stop()
    }
})
