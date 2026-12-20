/** @vitest-environment happy-dom */
import { expect, it, vi, afterEach } from "vitest"
import { fireEvent, screen, waitFor } from "@testing-library/react"
import { renderWithQueryClient } from "../test-utils"
import { CampaignPage } from "@/features/campaigns/components/CampaignPage"
const mocks = vi.hoisted(() => ({ stop: vi.fn(), connect: vi.fn(), attach: vi.fn(), detach: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }))
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({ CampaignPreparation: () => null }))
vi.mock("@/features/campaigns/hooks/useCampaignRealtime", () => ({ useCampaignPresence: () => null, presenceLabel: () => "" }))
vi.mock("@/features/campaigns/hooks/useCampaignTable", () => ({ useCampaignResource: () => ({ data: { version: 0, activeScene: null } }) }))
vi.mock("@/features/campaigns/table/realtime/session", () => ({ useTableSession: () => ({}) }))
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
                update({
                    peers: [
                        { local: true, identity: "l" },
                        { identity: "r", audio: mocks, speaking: true },
                    ],
                })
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
    const page = (table = false) => <CampaignPage campaignId="c" table={table} />
    const v = renderWithQueryClient(page())
    fireEvent.click(screen.getByText("Entrar na chamada"))
    await waitFor(() => expect(mocks.attach).toHaveBeenCalledOnce())
    const audio = document.querySelector("audio")
    v.rerender(page(true))
    await screen.findByText("Aguardando uma cena.", {}, { timeout: 8000 })
    expect(mocks.stop).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Recolher vídeos" }))
    expect(document.querySelector("audio")).toBe(audio)
    v.rerender(page())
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
