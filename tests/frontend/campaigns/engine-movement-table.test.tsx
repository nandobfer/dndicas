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
const m = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), table: {} as object, session: {} as object }))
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
    setEnginePreference("movement", "auto")
    vi.mocked(loadWasmCore).mockReset().mockImplementation(async () => createWasmCore(fakeExports()))
    m.get.mockImplementation(() => new Promise(() => {}))
    m.post.mockImplementation(() => new Promise(() => {}))
    texts = []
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
