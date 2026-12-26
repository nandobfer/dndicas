/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { AxiosError, AxiosHeaders } from "axios"
import Layout from "@/app/(dashboard)/campanhas/[id]/layout"
import { CampaignPage } from "@/features/campaigns/components/CampaignPage"
import { emptyLobby } from "../campaigns/lobby-api"
import { Collected, collected, connectCollector, leavePage } from "./collector"

type Update = (snapshot: { reconnecting: boolean; peers: object[] }) => void
const mocks = vi.hoisted(() => ({ access: vi.fn(), connect: vi.fn(), signedIn: true }))
vi.mock("@/core/auth/server", () => ({ auth: async () => ({ userId: "u" }) }))
vi.mock("@/core/hooks/useAuth", () => ({ useAuth: () => ({ isSignedIn: mocks.signedIn, user: null, can: () => false, canAny: () => false }) }))
vi.mock("@/lib/pusher/client", () => ({ isPusherClientAvailable: () => false, acquireChannel: () => ({ bind: vi.fn(), unbind: vi.fn() }), releaseChannel: vi.fn() }))
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }))
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({ CampaignPreparation: () => null }))
vi.mock("@/features/campaigns/hooks/useCampaignRealtime", () => ({ useCampaignPresence: () => null, presenceLabel: () => "" }))
vi.mock("@/features/campaigns/hooks/useCampaigns", () => ({ useCampaign: () => ({ data: campaign }), useCampaignAction: () => ({}) }))
vi.mock("@/lib/api", () => ({ api: { get: async (path: string) => emptyLobby(path)?.data ?? { data: {} }, post: mocks.access }, unwrapApi: (v: unknown) => v }))
let update: Update, ended: (reason: "lost" | "removed" | "duplicate") => void
vi.mock("@/features/livekit/client/session", () => ({
    mediaError: () => "",
    session: (_: AbortSignal, onUpdate: Update, onEnd: typeof ended) => {
        update = onUpdate
        ended = onEnd
        return { connect: mocks.connect }
    },
}))

const me = { userId: "a", id: "1", name: "Ana", role: "player", primaryColor: "#123456" }
const campaign = { id: "c", status: "active", accessVersion: 1, me, members: [me] }
const connected = (reconnecting = false) => update({ reconnecting, peers: [{ local: true, identity: "l" }] })
const join = "campaigns.call.join",
    back = "campaigns.call.reconnect"
const count = () => ({ ok: collected(join, "ok"), error: collected(join, "error"), cancelled: collected(join, "cancelled"), back: collected(back, "ok"), lost: collected(back, "error") })

const page = async () => <Collected>{await Layout({ params: Promise.resolve({ id: "c" }), children: <CampaignPage campaignId="c" /> })}</Collected>
let before: ReturnType<typeof count>
const gained = () => Object.fromEntries(Object.entries(count()).map(([key, value]) => [key, value - before[key as keyof typeof before]]).filter(([, value]) => value))
beforeEach(() => {
    connectCollector()
    vi.stubGlobal("isSecureContext", true)
    vi.stubGlobal("RTCPeerConnection", class {})
    mocks.signedIn = true
    mocks.access.mockReset().mockResolvedValue({ data: { participants: [] } })
    mocks.connect.mockReset().mockImplementation(() => connected())
    before = count()
})
// Desmonta antes de devolver o `fetch` do ambiente: sair também entrega a fila.
afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
})

it("o botão de entrar na chamada chega às métricas uma vez, e revalidar o acesso não é outra entrada", async () => {
    const view = render(await page())
    fireEvent.click(screen.getByText("Entrar na chamada"))
    await waitFor(() => expect(mocks.connect).toHaveBeenCalledOnce())
    campaign.accessVersion++
    view.rerender(await page())
    await waitFor(() => expect(mocks.connect).toHaveBeenCalledTimes(2))
    act(() => connected(true))
    act(() => connected(true))
    act(() => connected())
    view.rerender(<Collected />)
    leavePage()
    await waitFor(() => expect(gained()).toEqual({ ok: 1, back: 1 }))
})

it("o servidor da chamada fora do ar é falha; a queda definitiva é uma reconexão que falhou", async () => {
    mocks.access.mockRejectedValueOnce(new AxiosError("x", "ERR", undefined, undefined, { status: 503, statusText: "", data: {}, headers: {}, config: { headers: new AxiosHeaders() } }))
    const view = render(await page())
    fireEvent.click(screen.getByText("Entrar na chamada"))
    await screen.findByText(/Chamada indisponível/)
    fireEvent.click(screen.getByText("Tentar novamente"))
    await waitFor(() => expect(mocks.connect).toHaveBeenCalledOnce())
    act(() => ended("lost"))
    view.rerender(<Collected />)
    leavePage()
    await waitFor(() => expect(gained()).toEqual({ error: 1, ok: 1, lost: 1 }))
})

it("desistir antes de conectar é cancelamento", async () => {
    mocks.connect.mockImplementation(() => {})
    const view = render(await page())
    fireEvent.click(screen.getByText("Entrar na chamada"))
    await waitFor(() => expect(mocks.connect).toHaveBeenCalledOnce())
    view.rerender(<Collected />)
    leavePage()
    await waitFor(() => expect(gained()).toEqual({ cancelled: 1 }))
})

it("visitante e quem recusa rastreamento não enviam nada, e a chamada funciona igual", async () => {
    const send = connectCollector()
    for (const block of [() => (mocks.signedIn = false), () => Object.defineProperty(navigator, "globalPrivacyControl", { value: true, configurable: true })]) {
        mocks.signedIn = true
        block()
        mocks.connect.mockClear()
        const view = render(await page())
        fireEvent.click(screen.getByText("Entrar na chamada"))
        await waitFor(() => expect(mocks.connect).toHaveBeenCalledOnce())
        view.rerender(<Collected />)
        leavePage()
        view.unmount()
    }
    Object.defineProperty(navigator, "globalPrivacyControl", { value: undefined, configurable: true })
    expect(send).not.toHaveBeenCalled()
})
