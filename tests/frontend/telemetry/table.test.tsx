/** @vitest-environment happy-dom */
import { TableOpeningContext, useTableOpening, TableOpening } from "@/features/campaigns/hooks/useTableTelemetry"
import { useLayoutEffect } from "react"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import CampaignTable from "@/features/campaigns/components/table/CampaignTable"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { toolScope } from "@/features/campaigns/table/extensions"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import { newToken, type Board } from "@/features/campaigns/tokens/schema"
import type { Campaign } from "@/features/campaigns/types"
import { fragments } from "@/features/campaigns/vision/reconciliation"
import { Collected, collected, client, connectCollector, leavePage } from "./collector"

const campaign = { id: "c", name: "Mesa", me: { id: "m", role: "player", userId: "u" }, members: [] } as unknown as Campaign
const scene = { id: "s", name: "Torre", revision: 2, width: 600, height: 400, mapId: "a", mapVersionId: "v1", grid: initialGrid, image: "/map", imageRevision: 1, state: "ready" }
const m = vi.hoisted(() => ({ room: undefined as unknown, scene: null as unknown, draw: undefined as ((ms: number) => void) | undefined, canvas: undefined as HTMLCanvasElement | undefined }))
vi.mock("@/core/auth/server", () => ({ auth: async () => ({ userId: "u" }) }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ isSignedIn: true, user: null, can: () => false, canAny: () => false }) }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: { get: vi.fn(async (url: string) => ({ data: url.endsWith("/checks") ? { data: { items: [] } } : {} })), post: vi.fn() }, unwrapApi: (x: unknown) => x }))
vi.mock("@/features/campaigns/hooks/useCampaignTable", () => ({ denied: () => false, useCampaignResource: () => ({ data: { version: 2, activeScene: m.scene } }) }))
vi.mock("@/features/campaigns/hooks/useTokenRealtime", () => ({ useTokenRealtime: () => ({ frames: [] }) }))
vi.mock("@/features/campaigns/hooks/useTokenInteraction", () => ({ useTokenInteraction: vi.fn() }))
vi.mock("@/features/campaigns/table/realtime/session", async (original) => ({
    ...(await original<typeof import("@/features/campaigns/table/realtime/session")>()),
    useTableSession: () => ({ room: m.room, publish: vi.fn(), toggle: vi.fn(), hidden: false, hide: vi.fn() }),
}))
const tools = toolScope()
vi.mock("@/features/campaigns/components/maps/MapViewport", () => ({
    MapViewport: ({ onControl }: { onControl: (control: object) => void }) => {
        useLayoutEffect(() => {
            const still = document.createElement("img"),
                element = (m.canvas = document.createElement("canvas")),
                drawn = new Set<(ms: number) => void>()
            m.draw = (ms) => drawn.forEach((callback) => callback(ms))
            onControl({
                element: () => element,
                addTool: tools.add,
                camera: () => ({ zoom: 1 }),
                toScreen: () => ({ x: 10, y: 10 }),
                toWorldClient: () => ({ x: 0, y: 0 }),
                // Como no mapa de verdade, vários ouvintes: a telemetria e a visão.
                onDraw: (callback: (ms: number) => void) => {
                    drawn.add(callback)
                    return () => void drawn.delete(callback)
                },
                focus: vi.fn(), cancel: vi.fn(), interrupt: vi.fn(), invalidate: vi.fn(), register: () => vi.fn(), source: () => still, still: () => still,
            })
        }, [onControl])
        return <canvas aria-label="Mapa" />
    },
}))

const operations = ["open", "scene", "reconnect", "command", "render"].map((name) => `campaigns.table.${name}`)
const count = () => Object.fromEntries(operations.flatMap((operation) => ["ok", "error", "cancelled"].map((outcome) => [`${operation.split(".")[2]}:${outcome}`, collected(operation, outcome)])))
let before: Record<string, number>, room: TableSession
const gained = () => Object.fromEntries(Object.entries(count()).map(([key, value]) => [key, value - before[key]!]).filter(([, value]) => value))
beforeEach(() => {
    connectCollector()
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage: vi.fn(), clearRect: vi.fn(), fillRect: vi.fn() } as unknown as CanvasRenderingContext2D)
    m.scene = scene
    m.room = room = new TableSession(campaign, scene.id, 2, client, vi.fn())
    room.ready = true
    room.bindCanvas(vi.fn())
    before = count()
})
afterEach(() => {
    cleanup()
    room.disconnect()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
})
const hero = { ...newToken({ kind: "character", characterId: "a", name: "Lia" }, "a".repeat(24), 1, { x: -35, y: 0 }, 1), color: "#ffffff", canFrame: true, canMove: true }
function publish(revision: number) {
    const door = { id: "porta", a: { x: 0, y: -35 }, b: { x: 0, y: 35 }, open: false, locked: false, revision: 0, reach: [hero.id] }
    const board: Board = { version: 2, revision, conflicts: [], items: [hero], vision: { shared: true, empty: false }, barriers: { stamp: `s${revision}`, enabled: true, doors: [door] } }
    for (const message of fragments({ board, revision, replace: true }, revision)) act(() => room.receive(message as unknown as Parameters<TableSession["receive"]>[0]))
}
/** A mesa como a página a mostra: a espera nasce fora dela. */
function Opened() {
    return <CampaignTable campaign={campaign} paused={false} presence={null} signals={useTableOpening(true, { absent: false })} />
}
const opening = new TableOpening()
const shown = () => (
    <Collected>
        <TableOpeningContext.Provider value={opening}>
            <Opened />
        </TableOpeningContext.Provider>
    </Collected>
)

it("a mesa só conta como aberta quando aceita a primeira ação, e o comando do menu chega às métricas", async () => {
    vi.spyOn(room, "send").mockImplementation((message) => {
        const { operation } = message as { operation?: string }
        if (operation) queueMicrotask(() => room.pending.get(operation)?.({ revision: 1, synced: true } as never))
    })
    const view = render(shown())
    // O mapa já está na tela, mas os tokens ainda não chegaram.
    expect(screen.getByLabelText("Mapa")).toBeTruthy()
    leavePage()
    expect(gained()).toEqual({})
    publish(1)
    await waitFor(() => {
        leavePage()
        expect(gained()).toEqual({ "open:ok": 1 })
    })
    screen.getByLabelText("Mapa").after(m.canvas!)
    fireEvent.contextMenu(m.canvas!, { clientX: 1, clientY: 1 })
    fireEvent.click(await screen.findByRole("menuitem", { name: "Abrir" }))
    act(() => {
        m.draw!(12)
        m.draw!(30)
    })
    await act(async () => {})
    view.rerender(<Collected />)
    await waitFor(() => {
        leavePage()
        expect(gained()).toEqual({ "open:ok": 1, "command:ok": 1, "render:ok": 1 })
    })
})

it("sair antes de a mesa responder é cancelamento, e a mesa sem cena não espera nada", async () => {
    const view = render(shown())
    view.rerender(<Collected />)
    await waitFor(() => {
        leavePage()
        expect(gained()).toEqual({ "open:cancelled": 1 })
    })
    m.scene = null
    m.room = null
    view.rerender(shown())
    await screen.findByText("Aguardando uma cena")
    view.rerender(<Collected />)
    leavePage()
    await act(async () => {})
    expect(gained()).toEqual({ "open:cancelled": 1 })
})
