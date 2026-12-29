/** @vitest-environment happy-dom */
import { act, fireEvent, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { renderWithQueryClient } from "../test-utils"
import { installDesktop, removeDesktop } from "./fake-desktop"
import { CampaignCall } from "@/features/campaigns/components/call/CampaignCall"
import { CampaignCallProvider } from "@/features/campaigns/components/call/CampaignCallProvider"
import type { Campaign } from "@/features/campaigns/types"
import type { Snapshot } from "@/features/livekit/client/session"

const mock = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), toggle: vi.fn(), connect: vi.fn(), listen: vi.fn(), stop: vi.fn() }))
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

it.each([["Ligar câmera", "câmera"], ["Ligar microfone", "microfone"]])("no aplicativo, negar em %s mantém a chamada e permite repetir", async (name, device) => {
    renderWithQueryClient(<CampaignCallProvider campaign={campaign}><CampaignCall /></CampaignCallProvider>)
    expect(mock.toggle).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Entrar na chamada" }))
    await screen.findByText("Conectado")
    mock.toggle.mockRejectedValueOnce({ name: "NotAllowedError" })
    fireEvent.click(screen.getByRole("button", { name }))
    await screen.findByText(new RegExp(`Permissão de ${device} negada`))
    expect(screen.getByText("Conectado")).toBeTruthy()
    await waitFor(() => expect(screen.getByRole("button", { name })).toBeEnabled())
    await act(async () => fireEvent.click(screen.getByRole("button", { name })))
    expect(mock.toggle).toHaveBeenCalledTimes(2)
    expect(mock.stop).not.toHaveBeenCalled()
})
