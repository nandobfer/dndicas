/** @vitest-environment happy-dom */
import { it, beforeEach, afterEach, expect, vi } from "vitest"
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { renderWithQueryClient } from "../test-utils"
import { CampaignCall as LobbyCard } from "@/features/campaigns/components/call/CampaignCall"
import { CampaignCallProvider } from "@/features/campaigns/components/call/CampaignCallProvider"
function CampaignCall({ campaign }: { campaign: Campaign }) {
    return (
        <CampaignCallProvider campaign={campaign}>
            <LobbyCard />
        </CampaignCallProvider>
    )
}
import type { Campaign } from "@/features/campaigns/types"
import type { Snapshot } from "@/features/livekit/client/session"
const mock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), microphone: vi.fn(), toggleCamera: vi.fn(), connect: vi.fn(), listen: vi.fn(), stop: vi.fn() }))
vi.mock("@/lib/api", () => ({
    api: { post: mock.post, get: mock.get },
    unwrapApi: (x: unknown) => x,
}))
let update: (s: Snapshot) => void, end: (reason: string) => void
vi.mock("@/features/campaigns/components/call/CallSettingsWindow", async () => {
    const { useCall } = await import("@/features/campaigns/components/call/CampaignCallProvider")
    return {
        CallSettingsWindow: () => {
            const call = useCall()
            return <button onClick={() => call.changeSilenced(true)}>Silenciar</button>
        },
    }
})
vi.mock("@/features/livekit/client/session", async (orig) => ({
    ...(await orig<typeof import("@/features/livekit/client/session")>()),
    session: (signal: AbortSignal, u: typeof update, e: typeof end) => {
        signal.addEventListener("abort", mock.stop)
        update = u
        end = e
        return mock
    },
}))
const me = { userId: "a", id: "1", name: "Ana", role: "owner", avatarUrl: null, primaryColor: "#ff0000" } as const
const campaign: Campaign = {
    id: "c",
    me,
    members: [me, { ...me, id: "2", name: "Bia", role: "player" }],
    name: "Teste",
    status: "active",
    accessVersion: 1,
    description: "",
    coverUrl: null,
    ownerName: "Ana",
    updatedAt: "",
    system: "dnd",
}
const snapshot: Snapshot = {
    blocked: true,
    reconnecting: false,
    peers: [
        { identity: "me", mic: false, local: true },
        { identity: "peer", mic: false, local: false },
    ],
}
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
beforeEach(() => {
    vi.resetAllMocks()
    vi.stubGlobal("isSecureContext", true)
    vi.stubGlobal("RTCPeerConnection", class {})
    mock.post.mockResolvedValue({ data: { participants: [{ identity: "peer", memberId: "2" }] } })
    mock.connect.mockImplementation(() => update(snapshot))
})
afterEach(() => vi.unstubAllGlobals())
it("recupera o áudio após falha na associação, sem alteração de IDs ou reingresso", async () => {
    const audio = { attach: vi.fn(), detach: vi.fn(), setVolume: vi.fn() }
    mock.post.mockResolvedValue({ data: { participants: [] } })
    mock.get.mockRejectedValueOnce(Error("offline")).mockResolvedValue({ data: [{ identity: "peer", memberId: "2" }] })
    mock.connect.mockImplementation(() => update({ ...snapshot, peers: [snapshot.peers[0]] }))
    renderWithQueryClient(<CampaignCall campaign={campaign} />)
    click("Entrar na chamada")
    await screen.findByText("Conectado")
    act(() => update({ ...snapshot, peers: [snapshot.peers[0], { ...snapshot.peers[1], audio }] } as unknown as Snapshot))
    expect(screen.queryByText("Bia")).toBeNull()
    await screen.findByText("Bia")
    expect(mock.get).toHaveBeenCalledTimes(2)
    expect(mock.connect).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(audio.attach).toHaveBeenCalledTimes(1))
})
it("entra como ouvinte, trata autoplay, negativa de câmera e outra aba", async () => {
    renderWithQueryClient(<CampaignCall campaign={campaign} />)
    expect(mock.post).not.toHaveBeenCalled()
    click("Entrar na chamada")
    await screen.findByText("Conectado")
    expect(screen.getByText("Bia")).toBeTruthy()
    expect(mock.microphone).not.toHaveBeenCalled()
    expect(mock.toggleCamera).not.toHaveBeenCalled()
    click("Ouvir chamada")
    expect(mock.listen).toHaveBeenCalled()
    await waitFor(() => expect(screen.getByText("Ligar câmera")).toBeEnabled())
    mock.toggleCamera.mockRejectedValueOnce({ name: "NotAllowedError" })
    click("Ligar câmera")
    await screen.findByText(/Permissão de câmera negada/)
    click("Ligar microfone")
    expect(mock.microphone).toHaveBeenCalledWith(true)
    act(() => update({ ...snapshot, reconnecting: true }))
    expect(screen.getByText("Reconectando à chamada…")).toBeTruthy()
    act(() => end("duplicate"))
    expect(screen.getByText(/outra aba/)).toBeTruthy()
    expect(mock.stop).toHaveBeenCalledTimes(1)
})
it("descarta ingresso tardio após saída", async () => {
    const delayed = Promise.withResolvers<unknown>()
    mock.post.mockReturnValue(delayed.promise)
    renderWithQueryClient(<CampaignCall campaign={campaign} />)
    click("Entrar na chamada")
    click("Sair da chamada")
    await act(async () => delayed.resolve({ data: { participants: [] } }))
    expect(mock.connect).not.toHaveBeenCalled()
    expect(mock.stop).toHaveBeenCalled()
})
it("mantém somente um elemento de áudio e solta as faixas ao desmontar", async () => {
    const v = renderWithQueryClient(<CampaignCall campaign={campaign} />)
    click("Entrar na chamada")
    await screen.findByText("Conectado")
    const audio = { attach: vi.fn(), detach: vi.fn(), setVolume: vi.fn() }
    const peers = snapshot.peers.map((p) => ({ ...p, audio })) as unknown as Snapshot["peers"]
    act(() => update({ ...snapshot, peers }))
    act(() => update({ ...snapshot, peers, reconnecting: true }))
    expect(document.querySelectorAll("audio")).toHaveLength(1)
    expect(audio.attach).toHaveBeenCalledTimes(1)
    v.unmount()
    expect(audio.detach).toHaveBeenCalledTimes(1)
    expect(mock.stop).toHaveBeenCalled()
})
it("renovar o acesso mantém o mudo pedido; só a pessoa o tira", async () => {
    localStorage.setItem("call:audio:a", JSON.stringify({ ptt: true }))
    const v = renderWithQueryClient(<CampaignCall campaign={campaign} />)
    const hold = () => {
        fireEvent.keyDown(window, { code: "KeyM" })
        fireEvent.keyUp(window, { code: "KeyM" })
    }
    click("Entrar na chamada")
    await screen.findByText("Conectado")
    hold()
    expect(mock.microphone).toHaveBeenCalledWith(true)
    click("Configurar chamada")
    click("Silenciar")
    mock.microphone.mockClear()
    v.rerender(<CampaignCall campaign={{ ...campaign, accessVersion: 2 }} />)
    await waitFor(() => expect(mock.connect).toHaveBeenCalledTimes(2))
    await screen.findByText("Conectado")
    hold()
    expect(mock.microphone).not.toHaveBeenCalledWith(true)
    click("Tirar o microfone do mudo")
    hold()
    expect(mock.microphone).toHaveBeenCalledWith(true)
    localStorage.clear()
})
