/** @vitest-environment happy-dom */
import { expect, it, vi, afterEach } from "vitest"
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import Layout from "@/app/(dashboard)/campanhas/[id]/layout"
import { renderWithQueryClient } from "../test-utils"
import { CampaignPage } from "@/features/campaigns/components/CampaignPage"
const mocks = vi.hoisted(() => ({ stop: vi.fn(), connect: vi.fn(), attach: vi.fn(), detach: vi.fn(), setVolume: vi.fn(), click: vi.fn() }))
let pusher = true,
    published = false,
    ready = true,
    media: (reconnecting: boolean) => void
const page = (table = false) =>
    Layout({ params: Promise.resolve({ id: "c" }), children: <CampaignPage key={table ? "mesa" : "lobby"} campaignId="c" table={table} /> })
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }))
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
    useTableSession: () => ({ room: published ? { ready, members: new Map() } : undefined }),
}))
vi.mock("@/features/campaigns/components/tokens/TokenWorkspace", () => ({
    TokenWorkspace: () => <canvas aria-label="Mapa" onClick={mocks.click} />,
}))
vi.mock("@/features/campaigns/hooks/useCampaigns", () => ({ useCampaign: () => ({ data: campaign }), useCampaignAction: () => ({}) }))
vi.mock("@/lib/api", () => ({
    api: { post: async () => ({ data: { participants: [{ identity: "r", memberId: "2" }] } }) },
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
    await screen.findByText("Aguardando uma cena.", {}, { timeout: 8000 })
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
    expect(screen.getByText("Aguardando uma cena.")).toBeTruthy()
    preserved()
    v.rerender(await page())
    preserved()
    expect(mocks.connect).toHaveBeenCalledOnce()
    expect(mocks.attach).toHaveBeenCalledOnce()
    fireEvent.click(screen.getByText("Sair da chamada"))
    expect(mocks.stop).toHaveBeenCalledOnce()
    expect(mocks.detach).toHaveBeenCalledOnce()
}, 10000)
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
