/** @vitest-environment happy-dom */
import { expect, it, vi, afterEach } from "vitest"
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import Layout from "@/app/(dashboard)/campanhas/[id]/layout"
import { renderWithQueryClient } from "../test-utils"
import { emptyLobby } from "./lobby-api"
import { CampaignPage } from "@/features/campaigns/components/CampaignPage"
import { EventEmitter } from "node:events"
import { RecordingPanel } from "@/features/campaigns/components/recordings/RecordingPanel"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import type { Campaign } from "@/features/campaigns/types"
const bus = new EventEmitter()
const current = vi.hoisted(() => vi.fn())
vi.mock("@/lib/pusher/client", () => ({
    isPusherClientAvailable: () => true,
    acquireChannel: () => ({ bind: bus.on.bind(bus), unbind: bus.off.bind(bus) }),
    releaseChannel: vi.fn(),
}))
const mocks = vi.hoisted(() => ({ stop: vi.fn(), connect: vi.fn(), attach: vi.fn(), detach: vi.fn(), setVolume: vi.fn(), click: vi.fn() }))
let pusher = true,
    published = false,
    ready = true,
    media: (reconnecting: boolean) => void
const page = (table = false) =>
    Layout({ params: Promise.resolve({ id: "c" }), children: <CampaignPage key={table ? "mesa" : "lobby"} campaignId="c" table={table} /> })
vi.mock("next/navigation", () => {
    const router = {}
    return { useRouter: () => router }
})
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({ CampaignPreparation: () => null }))
vi.mock("@/features/campaigns/hooks/useCampaignRealtime", () => ({
    useCampaignPresence: () => (pusher ? { online: ["a"] } : null),
    presenceLabel: (presence: unknown) => (presence ? "Online" : "Presença indisponível"),
}))
vi.mock("@/features/campaigns/hooks/useCampaignTable", () => ({
    useCampaignResource: () => ({ data: { version: 1, activeScene: published ? { id: "scene", name: "Praça" } : null } }),
}))
vi.mock("@/features/campaigns/table/realtime/session", async () => ({
    TableContext: (await import("react")).createContext(null),
    useTableSession: () => ({ room: published ? { ready, members: new Map(), bindSignals: vi.fn() } : undefined }),
}))
vi.mock("@/features/campaigns/components/tokens/TokenWorkspace", () => ({
    TokenWorkspace: () => <canvas aria-label="Mapa" onClick={mocks.click} />,
}))
vi.mock("@/features/campaigns/hooks/useCampaigns", () => ({ useCampaign: () => ({ data: campaign }), useCampaignAction: () => ({}) }))
vi.mock("@/lib/api", () => ({
    api: {
        get: current,
        post: async (path: string) =>
            path.endsWith("/realtime/access")
                ? { data: { data: { url: "ws://test.invalid", name: "table", token: "mock" } } }
                : { data: { participants: [{ identity: "r", memberId: "2" }] } },
    },
    unwrapApi: (v: unknown) => v,
}))
vi.mock("@/features/livekit/client/session", () => ({
    session: (signal: AbortSignal, update: (s: unknown) => void) => {
        signal.addEventListener("abort", mocks.stop)
        return {
            connect() {
                mocks.connect()
                media = (reconnecting) =>
                    update({
                        reconnecting,
                        peers: [
                            { local: true, identity: "l" },
                            { identity: "r", audio: mocks, speaking: true },
                        ],
                    })
                media(false)
            },
        }
    },
}))
const me = { userId: "a", id: "1", name: "Ana", role: "player", primaryColor: "#123456" }
const campaign = { id: "c", status: "active", accessVersion: 1, me, members: [me, { ...me, id: "2", name: "Bia" }] }
afterEach(() => vi.unstubAllGlobals())
it("preserva uma sala e o mesmo áudio entre lobby, mesa vazia e retorno", async () => {
    vi.stubGlobal("isSecureContext", true)
    vi.stubGlobal("RTCPeerConnection", class {})
    const v = renderWithQueryClient(await page())
    fireEvent.click(screen.getByText("Entrar na chamada"))
    await waitFor(() => expect(mocks.attach).toHaveBeenCalledOnce())
    const audio = document.querySelector("audio")
    const preserved = () => {
        expect(mocks.connect).toHaveBeenCalledOnce()
        expect(mocks.attach).toHaveBeenCalledOnce()
        expect(mocks.detach).not.toHaveBeenCalled()
        expect(mocks.stop).not.toHaveBeenCalled()
        expect(Array.from(document.querySelectorAll("audio"))).toHaveLength(1)
        expect(document.querySelector("audio")).toBe(audio)
    }
    for (pusher of [false, true]) {
        v.rerender(await page())
        expect(screen.getAllByText(pusher ? "Online" : "Presença indisponível").length).toBeGreaterThan(0)
        preserved()
    }
    v.rerender(await page(true))
    await screen.findByText("Aguardando uma cena")
    expect(mocks.stop).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Recolher vídeos" }))
    expect(document.querySelector("audio")).toBe(audio)
    published = true
    v.rerender(await page(true))
    const map = screen.getByLabelText("Mapa")
    for (ready of [false, true]) {
        v.rerender(await page(true))
        expect(!!screen.queryByText("Reconectando à mesa…")).toBe(!ready)
        preserved()
    }
    for (const reconnecting of [true, false]) {
        act(() => media(reconnecting))
        expect(!!screen.queryByText("Reconectando à chamada…")).toBe(reconnecting)
        expect(screen.getByLabelText("Mapa")).toBe(map)
        fireEvent.click(map)
        preserved()
    }
    expect(mocks.click).toHaveBeenCalledTimes(2)
    published = false
    v.rerender(await page(true))
    expect(screen.getByText("Aguardando uma cena")).toBeTruthy()
    preserved()
    v.rerender(await page())
    preserved()
    expect(mocks.connect).toHaveBeenCalledOnce()
    expect(mocks.attach).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByText("Sair da chamada"))
    expect(mocks.stop).toHaveBeenCalledOnce()
    expect(mocks.detach).toHaveBeenCalledOnce()
})
it("abre mesa por gesto, revalida versão e encerra ao arquivar", async () => {
    vi.clearAllMocks()
    vi.stubGlobal("isSecureContext", true)
    vi.stubGlobal("RTCPeerConnection", class {})
    const page = () => <CampaignPage campaignId="c" table />
    const v = renderWithQueryClient(page())
    fireEvent.click(await screen.findByText("Entrar na chamada"))
    await waitFor(() => expect(mocks.connect).toHaveBeenCalledOnce())
    campaign.accessVersion++
    v.rerender(page())
    await waitFor(() => expect(mocks.connect).toHaveBeenCalledTimes(2))
    expect(mocks.stop).toHaveBeenCalledOnce()
    campaign.status = "archived"
    v.rerender(page())
    expect(mocks.stop).toHaveBeenCalledTimes(2)
    expect(document.querySelector("audio")).toBeNull()
    campaign.status = "active"
    campaign.accessVersion = 1
})
it("reabre o transporte da mesa, reconcilia a revisão e mantém a mesma faixa na chamada", async () => {
    vi.clearAllMocks()
    vi.stubGlobal("isSecureContext", true)
    vi.stubGlobal("RTCPeerConnection", class {})
    const sockets: EventTarget[] = []
    vi.stubGlobal(
        "WebSocket",
        class extends EventTarget {
            static OPEN = 1
            readyState = 1
            send() {}
            close() {
                this.readyState = 3
            }
            constructor() {
                super()
                sockets.push(this)
                queueMicrotask(() => this.dispatchEvent(new Event("open")))
            }
        },
    )
    const { useCampaignRealtime } = await vi.importActual<typeof import("@/features/campaigns/hooks/useCampaignRealtime")>(
        "@/features/campaigns/hooks/useCampaignRealtime",
    )
    const { useTableSession } = await vi.importActual<typeof import("@/features/campaigns/table/realtime/session")>(
        "@/features/campaigns/table/realtime/session",
    )
    let room: ReturnType<typeof useTableSession>["room"] = null
    function Probe() {
        useCampaignRealtime("a", "c")
        room = useTableSession(campaign as Campaign, "scene", 1).room
        return <RecordingPanel compact />
    }
    let revision = 3
    current.mockImplementation(async (path: string) => emptyLobby(path)?.data ?? ({
        data: { id: "rec", revision, status: "recording", elapsed: revision * 10000, now: Date.now() },
    }))
    const v = renderWithQueryClient(
        await Layout({
            params: Promise.resolve({ id: "c" }),
            children: (
                <>
                    <CampaignPage campaignId="c" />
                    <Probe />
                </>
            ),
        }),
    )
    fireEvent.click(await screen.findByText("Entrar na chamada"))
    await waitFor(() => expect(mocks.attach).toHaveBeenCalledOnce())
    const audio = document.querySelector("audio")
    const admit = () =>
        act(() => {
            room!.provider!.configuration.onStateless({ payload: JSON.stringify({ type: "roster", members: [] }) })
        })
    await waitFor(() => expect(sockets).toHaveLength(1))
    admit()
    expect(room!.ready).toBe(true)
    expect(screen.getAllByText(/Gravando.*00:00:3/).length).toBeGreaterThan(0)
    const dropped = vi.fn()
    room!.signals = { dropped } as never
    act(() => {
        sockets[0].dispatchEvent(new CloseEvent("close", { code: 1006 }))
    })
    expect(room!.ready).toBe(false)
    expect(dropped).toHaveBeenCalledOnce()
    revision++
    act(() => {
        bus.emit(CAMPAIGN_EVENTS.recording, { campaignId: "c", revision })
    })
    await screen.findAllByText(/Gravando.*00:00:4/)
    await waitFor(() => expect(sockets).toHaveLength(2))
    admit()
    expect(room!.ready).toBe(true)
    const reads = current.mock.calls.length
    act(() => {
        bus.emit(CAMPAIGN_EVENTS.recording, { campaignId: "c", revision: 3 })
    })
    expect(current).toHaveBeenCalledTimes(reads)
    expect(screen.getAllByText(/Gravando.*00:00:4/).length).toBeGreaterThan(0)
    expect(document.querySelector("audio")).toBe(audio)
    expect(mocks.connect).toHaveBeenCalledOnce()
    expect(mocks.attach).toHaveBeenCalledOnce()
    expect(mocks.stop).not.toHaveBeenCalled()
    v.unmount()
})
