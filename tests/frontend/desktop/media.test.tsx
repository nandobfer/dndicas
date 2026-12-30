/** @vitest-environment happy-dom */
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { renderWithQueryClient } from "../test-utils"
import { installDesktop, removeDesktop } from "./fake-desktop"
import { CampaignCall } from "@/features/campaigns/components/call/CampaignCall"
import { CampaignCallProvider } from "@/features/campaigns/components/call/CampaignCallProvider"
import type { Campaign } from "@/features/campaigns/types"
import type { Snapshot } from "@/features/livekit/client/session"

const mock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), microphone: vi.fn(), toggleCamera: vi.fn(), connect: vi.fn(), listen: vi.fn(), stop: vi.fn() }))
vi.mock("@/lib/api", () => ({ api: { post: mock.post, get: mock.get }, unwrapApi: (x: unknown) => x }))
let update: (snapshot: Snapshot) => void
vi.mock("@/features/livekit/client/session", async (original) => ({
    ...(await original<typeof import("@/features/livekit/client/session")>()),
    session: (_signal: AbortSignal, listener: typeof update) => {
        update = listener
        return mock
    },
}))
const me = { userId: "a", id: "1", name: "Ana", role: "owner", avatarUrl: null, primaryColor: "#ff0000" } as const
const campaign: Campaign = { id: "c", me, members: [me], name: "Teste", status: "active", accessVersion: 1, description: "", coverUrl: null, ownerName: "Ana", updatedAt: "", system: "dnd" }
const snapshot: Snapshot = { blocked: false, reconnecting: false, peers: [{ identity: "me", mic: false, local: true }] }

beforeEach(() => {
    vi.resetAllMocks()
    installDesktop()
    vi.stubGlobal("isSecureContext", true)
    vi.stubGlobal("RTCPeerConnection", class {})
    mock.post.mockResolvedValue({ data: { participants: [] } })
    mock.connect.mockImplementation(() => update(snapshot))
})
afterEach(() => {
    vi.unstubAllGlobals()
    removeDesktop()
})

it.each([["Ligar câmera", "câmera", "toggleCamera"], ["Ligar microfone", "microfone", "microphone"]] as const)("no aplicativo, negar em %s mantém a chamada e permite repetir", async (name, device, command) => {
    renderWithQueryClient(<CampaignCallProvider campaign={campaign}><CampaignCall /></CampaignCallProvider>)
    expect(mock.toggleCamera).not.toHaveBeenCalled()
    expect(mock.microphone).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Entrar na chamada" }))
    await screen.findByText("Conectado")
    mock[command].mockRejectedValueOnce({ name: "NotAllowedError" })
    fireEvent.click(screen.getByRole("button", { name }))
    await screen.findByText(new RegExp(`Permissão de ${device} negada`))
    expect(screen.getByText("Conectado")).toBeTruthy()
    await waitFor(() => expect(screen.getByRole("button", { name })).toBeEnabled())
    await act(async () => fireEvent.click(screen.getByRole("button", { name })))
    expect(mock[command].mock.calls.filter(([on]) => on !== false)).toHaveLength(2)
    expect(mock.stop).not.toHaveBeenCalled()
})

it("escuta desligada: em segundo plano o volume vai a zero sem soltar a faixa, e volta como estava", async () => {
    vi.resetModules()
    const { installAudio } = await import("./fake-desktop")
    installAudio()
    localStorage.setItem("call:audio:a", JSON.stringify({ background: false }))
    localStorage.setItem("call:c:a:1", JSON.stringify({ volume: { "2": 40 } }))
    let focused = true
    const focus = vi.spyOn(document, "hasFocus").mockImplementation(() => focused)
    const audio = { attach: vi.fn(), detach: vi.fn(), setVolume: vi.fn() }
    const bia = { ...me, id: "2", name: "Bia", role: "player" as const }
    mock.post.mockResolvedValue({ data: { participants: [{ identity: "peer", memberId: "2" }] } })
    mock.connect.mockImplementation(() => update({ ...snapshot, peers: [...snapshot.peers, { identity: "peer", mic: true, local: false, audio }] } as unknown as Snapshot))
    await (await import("@/features/desktop/runtime")).connectDesktop()
    const { CampaignCallProvider } = await import("@/features/campaigns/components/call/CampaignCallProvider")
    const { CampaignCall } = await import("@/features/campaigns/components/call/CampaignCall")
    const { renderWithQueryClient } = await import("../test-utils")
    renderWithQueryClient(<CampaignCallProvider campaign={{ ...campaign, members: [me, bia] }}><CampaignCall /></CampaignCallProvider>)
    fireEvent.click(screen.getByRole("button", { name: "Entrar na chamada" }))
    await waitFor(() => expect(audio.setVolume).toHaveBeenLastCalledWith(0.4))
    focused = false
    fireEvent.blur(window)
    await waitFor(() => expect(audio.setVolume).toHaveBeenLastCalledWith(0))
    focused = true
    fireEvent.focus(window)
    await waitFor(() => expect(audio.setVolume).toHaveBeenLastCalledWith(0.4))
    expect(audio.detach).not.toHaveBeenCalled()
    focus.mockRestore()
    localStorage.clear()
})
