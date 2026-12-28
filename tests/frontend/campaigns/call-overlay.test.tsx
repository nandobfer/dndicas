/** @vitest-environment happy-dom */
import { it, expect, vi, afterEach } from "vitest"
import { fireEvent, screen, act, waitFor } from "@testing-library/react"
import { CampaignCallProvider } from "@/features/campaigns/components/call/CampaignCallProvider"
import { TableCallControls } from "@/features/campaigns/components/call/CallControls"
import { TableCallOverlay } from "@/features/campaigns/components/call/TableCallOverlay"
import type { Snapshot } from "@/features/livekit/client/session"
import { renderWithQueryClient } from "../test-utils"
const mock = vi.hoisted(() => ({ post: vi.fn(), stop: vi.fn() }))
let update: (value: Snapshot) => void
vi.mock("@/features/livekit/client/session", () => ({
    session: (signal: AbortSignal, cb: typeof update) => {
        update = cb
        signal.addEventListener("abort", mock.stop)
        return { connect: () => cb(snapshot) }
    },
}))
vi.mock("@/lib/api", () => ({ api: mock, unwrapApi: (value: unknown) => value }))
const me = { id: "m", userId: "u", name: "Ana", primaryColor: "#ffffff", role: "owner" as const, avatarUrl: null }
const other = { ...me, id: "p", name: "Bia", role: "player" as const }
const campaign = {
    id: "c",
    accessVersion: 1,
    me,
    members: [me, other],
    status: "active" as const,
    name: "C",
    ownerName: "Ana",
    description: "",
    system: "dnd" as const,
    coverUrl: null,
    updatedAt: "",
}
const track = { attach: vi.fn(), detach: vi.fn(), setVolume: vi.fn() }
const snapshot = {
    peers: [
        { identity: "x", mic: true, local: true, speaking: true },
        { identity: "y", mic: true, local: false, speaking: true, audio: track },
    ],
    blocked: false,
    reconnecting: false,
} as unknown as Snapshot
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
    localStorage.clear()
})
it("arrasta fora do mapa, preserva volume ao trocar faixa e recolhe e oculta sem cortar o som", async () => {
    vi.stubGlobal("isSecureContext", true)
    vi.stubGlobal("RTCPeerConnection", class {})
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(920)
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(620)
    mock.post.mockResolvedValue({ data: { participants: [{ identity: "y", memberId: "p" }] } })
    const map = vi.fn(),
        view = (name: string) => (
            <CampaignCallProvider campaign={{ ...campaign, members: [me, { ...other, name }] }}>
                <section>
                    <header>
                        <TableCallControls />
                    </header>
                    <TableCallOverlay />
                    <canvas onPointerDown={map} />
                </section>
            </CampaignCallProvider>
        )
    const v = renderWithQueryClient(view("Bia"))
    expect(mock.post).not.toHaveBeenCalled()
    click("Entrar na chamada")
    await screen.findByText("Bia")
    expect(screen.getAllByLabelText("Falando")).toHaveLength(2)
    const grip = screen.getByTitle("Arrastar painel de vídeos")
    grip.setPointerCapture = vi.fn()
    fireEvent.pointerDown(grip, { clientX: 736, clientY: 1, button: 0, isPrimary: true, pointerId: 1 })
    fireEvent.pointerMove(grip, { clientX: 236, clientY: 181, pointerId: 1 })
    fireEvent.pointerUp(grip, { pointerId: 1 })
    expect(map).not.toHaveBeenCalled()
    // Encostado à direita em 920 - 198 = 722, andou 500 px.
    expect(JSON.parse(localStorage.getItem("call:c:u:m")!).panel).toMatchObject({ x: 222, y: 180 })
    // Recolher o grupo é só visual.
    click("Recolher painel")
    expect(screen.queryByText("Bia")).toBeNull()
    expect(screen.getByText("2 na chamada")).toBeTruthy()
    expect(track.detach).not.toHaveBeenCalled()
    click("Expandir painel")
    click("Recolher vídeo de Bia")
    click("Expandir vídeo de Bia")
    click("Opções de Bia")
    click("Silenciar para mim")
    expect(track.detach).toHaveBeenCalledOnce()
    expect(track.setVolume).toHaveBeenLastCalledWith(0)
    expect(mock.post).toHaveBeenCalledOnce()
    click("Silenciar microfone")
    expect(mock.post).toHaveBeenLastCalledWith(
        "/campaigns/c/call/mute",
        { memberId: "p", accessVersion: 1 },
        expect.objectContaining({ signal: expect.any(AbortSignal) }),
    )
    fireEvent.keyDown(document, { key: "Escape" })
    click("Ocultar vídeos")
    await waitFor(() => expect(screen.queryByRole("group", { name: "Vídeos da chamada" })).toBeNull())
    const replacement = { attach: vi.fn(), detach: vi.fn(), setVolume: vi.fn() }
    act(() =>
        update({
            ...snapshot,
            peers: [snapshot.peers[0], { ...snapshot.peers[1], audio: replacement as unknown as (typeof snapshot.peers)[number]["audio"] }],
        }),
    )
    expect(track.detach).toHaveBeenCalledOnce()
    expect(replacement.attach).not.toHaveBeenCalled()
    expect(replacement.setVolume).toHaveBeenCalledWith(0)
    v.rerender(view("Beatriz"))
    click("Mostrar vídeos")
    expect(screen.getByText("Beatriz")).toBeTruthy()
    click("Opções de Beatriz")
    click("Voltar a ouvir")
    expect(replacement.setVolume).toHaveBeenLastCalledWith(1)
    expect(replacement.attach).toHaveBeenCalledOnce()
    expect(track.attach).toHaveBeenCalledOnce()
    expect(mock.stop).not.toHaveBeenCalled()
    v.unmount()
    expect(replacement.detach).toHaveBeenCalledOnce()
    expect(mock.stop).toHaveBeenCalledOnce()
})
