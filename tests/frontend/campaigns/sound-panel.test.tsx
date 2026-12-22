/** @vitest-environment happy-dom */
import { act, fireEvent, renderHook, screen, waitFor, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { AxiosError, type AxiosResponse } from "axios"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { renderWithQueryClient } from "../test-utils"
import { SoundPanel } from "@/features/campaigns/components/sound/SoundWindow"
import { useCampaignSound, type CampaignSoundState } from "@/features/campaigns/hooks/useCampaignSound"
import { initialChannels } from "@/features/campaigns/sound/playback"
import { personalDefaults } from "@/features/campaigns/sound/preferences"
import { silentHeard } from "@/features/campaigns/sound/engine"
import { soundLibrary, type SoundRequest, type SoundView } from "@/features/campaigns/sound/schema"
import type { TableSession } from "@/features/campaigns/table/realtime/session"
import type { Campaign } from "@/features/campaigns/types"

const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<object>()), api: http }))

const campaign = (role: "owner" | "player") => ({ id: "c", me: { id: "m", userId: "u", role }, members: [] }) as unknown as Campaign
const music = soundLibrary.find((t) => t.canal === "musica")!
const sound = (over: Partial<CampaignSoundState> = {}): CampaignSoundState => ({
    channels: {
        ...initialChannels(),
        musica: { ...initialChannels().musica, trackId: music.id, title: music.titulo, durationMs: music.duracaoMs, status: "tocando", startedAt: Date.now(), revision: 1 },
    },
    offset: 0,
    heard: { ...silentHeard, channels: { musica: "tocando", ambiente: "parado" } },
    personal: personalDefaults,
    adjust: vi.fn(),
    command: vi.fn(async () => {}),
    busy: false,
    error: undefined,
    dismiss: vi.fn(),
    retry: vi.fn(),
    activate: vi.fn(),
    takeTab: vi.fn(),
    ...over,
})
const show = (role: "owner" | "player", state = sound()) => {
    renderWithQueryClient(<SoundPanel campaign={campaign(role)} sound={state} />)
    return state
}
const button = (name: string | RegExp) => screen.getByRole("button", { name })
beforeEach(() => {
    vi.clearAllMocks()
    localStorage.clear()
})

describe("janela de som", () => {
    it("o jogador vê o que toca e ajusta só o próprio volume", () => {
        const state = show("player")
        expect(screen.getByText(music.titulo)).toBeTruthy()
        for (const name of [/Pausar/, /Parar/, /Repetir/]) expect(screen.queryByRole("button", { name })).toBeNull()
        expect(screen.queryByText("Volume da mesa · todos ouvem")).toBeNull()
        expect(screen.queryByLabelText("Buscar no acervo")).toBeNull()
        fireEvent.click(button("Silenciar Música só para você"))
        expect(state.adjust).toHaveBeenCalledWith({ ...personalDefaults, muted: { ...personalDefaults.muted, musica: true } })
        expect(state.command).not.toHaveBeenCalled()
    })
    it("o mestre comanda cada canal e separa volume da mesa e pessoal", () => {
        const state = show("owner")
        expect(screen.getByText("Volume da mesa · todos ouvem")).toBeTruthy()
        expect(screen.getByText("Só para você")).toBeTruthy()
        fireEvent.click(button("Pausar Música"))
        fireEvent.click(button("Parar Música"))
        fireEvent.click(button("Repetir Música"))
        expect(vi.mocked(state.command).mock.calls.map(([cmd]) => cmd)).toEqual([
            { action: "pause", channel: "musica" },
            { action: "stop", channel: "musica" },
            { action: "loop", channel: "musica", loop: false },
        ])
        expect((button("Tocar Ambiente") as HTMLButtonElement).disabled).toBe(true)
        fireEvent.keyDown(screen.getByRole("slider", { name: "Volume da mesa: Ambiente" }), { key: "Home" })
        expect(state.command).toHaveBeenLastCalledWith({ action: "volume", channel: "ambiente", volume: 0 })
        // Os ajustes pessoais do mestre começam recolhidos e não comandam a mesa.
        expect(button("Ajustar só para você").getAttribute("aria-expanded")).toBe("false")
        fireEvent.click(button("Ajustar só para você"))
        const sent = vi.mocked(state.command).mock.calls.length
        fireEvent.click(button("Silenciar Música só para você"))
        expect(state.adjust).toHaveBeenCalledOnce()
        expect(state.command).toHaveBeenCalledTimes(sent)
    })
    it("busca, filtra, limpa e toca uma faixa do acervo", async () => {
        const state = show("owner")
        expect(screen.getByText("27 faixas")).toBeTruthy()
        fireEvent.change(screen.getByLabelText("Buscar no acervo"), { target: { value: "ruinas" } })
        await waitFor(() => expect(screen.queryByText("27 faixas")).toBeNull())
        const [first] = screen.getAllByRole("button", { name: /^Tocar .+ em Música$/ })
        fireEvent.click(first!)
        expect(state.command).toHaveBeenCalledWith({ action: "play", channel: "musica", trackId: expect.stringMatching(/^dnd-/) })
        // O SearchInput devolve o valor confirmado ao campo num efeito: digitar no mesmo instante seria sobrescrito.
        await act(async () => {})
        fireEvent.change(screen.getByLabelText("Buscar no acervo"), { target: { value: "nada assim" } })
        fireEvent.click(await screen.findByRole("button", { name: "Limpar filtros" }))
        await waitFor(() => expect(screen.getByText("27 faixas")).toBeTruthy())
    })
    it("mostra falha e bloqueio no canal afetado, com a ação de cada um", () => {
        const heard = { ...silentHeard, channels: { musica: "falha", ambiente: "bloqueado" } } as const
        const channels = sound().channels!
        const state = show("player", sound({ heard, channels: { musica: channels.musica, ambiente: { ...channels.musica, title: undefined } } }))
        fireEvent.click(within(screen.getByRole("region", { name: "Canal Música" })).getByRole("button", { name: "Tentar novamente" }))
        expect(state.retry).toHaveBeenCalledWith("musica")
        const ambience = within(screen.getByRole("region", { name: "Canal Ambiente" }))
        expect(ambience.getByText("Faixa escolhida pelo mestre")).toBeTruthy()
        fireEvent.click(ambience.getByRole("button", { name: "Ativar som" }))
        expect(state.activate).toHaveBeenCalled()
    })
    it("avisa quando outra aba está tocando", () => {
        const state = show("player", sound({ heard: { ...silentHeard, elsewhere: true } }))
        fireEvent.click(button("Ouvir nesta aba"))
        expect(state.takeTab).toHaveBeenCalled()
    })
    it("dispara efeito, edita e só exclui depois de confirmar", async () => {
        const track = { id: "e".repeat(24), title: "Rugido", kind: "efeito", durationMs: 2000, tags: [], size: 10, revision: 4 }
        http.get.mockResolvedValue({ data: { data: { items: [track], used: 10, quota: 500 * 1024 * 1024 } } })
        http.delete.mockResolvedValue({})
        const state = show("owner")
        fireEvent.click(screen.getByText("Efeitos", { selector: "[role=radio], [role=tab], [role=radio] *, [role=tab] *" }))
        fireEvent.click(await screen.findByRole("button", { name: "Disparar Rugido" }))
        expect(state.command).toHaveBeenCalledWith({ action: "effect", trackId: track.id })
        fireEvent.click(button("Excluir Rugido"))
        expect(http.delete).not.toHaveBeenCalled()
        fireEvent.click(await screen.findByRole("button", { name: "Excluir" }))
        await waitFor(() => expect(http.delete).toHaveBeenCalledWith(`/campaigns/c/sound/tracks/${track.id}`, { headers: { "If-Match": "4" } }))
    })
})

describe("comandos do som", () => {
    const view = (revision: number): SoundView => ({ now: Date.now(), channels: { ...initialChannels(), musica: { ...initialChannels().musica, revision } } })
    const mount = (room: Partial<TableSession> | null) =>
        renderHook(() => useCampaignSound(campaign("owner"), room as TableSession, false, false), {
            wrapper: ({ children }) => <Provider>{children}</Provider>,
        })
    const client = new QueryClient()
    const Provider = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>

    it("arrastar o volume envia um por vez e só o último que espera", async () => {
        const sent: SoundRequest[] = [],
            release: (() => void)[] = []
        const room = {
            ready: true,
            soundCommand: vi.fn((request: SoundRequest) => {
                sent.push(request)
                return new Promise((resolve) => release.push(() => resolve({ type: "sound-ack", operation: request.operation, state: view(sent.length) })))
            }),
        } as unknown as TableSession
        const { result } = mount(room)
        act(() => room.sound!({ type: "sound-state", state: view(0) }))
        act(() => {
            for (const volume of [10, 20, 30, 40]) void result.current.command({ action: "volume", channel: "musica", volume })
        })
        expect(result.current.channels!.musica.volume).toBe(40)
        expect(sent).toHaveLength(1)
        await act(async () => release[0]!())
        expect(sent.map((r) => (r.cmd as { volume: number }).volume)).toEqual([10, 40])
        expect(sent.map((r) => r.revision)).toEqual([0, 1])
        await act(async () => release[1]!())
        await waitFor(() => expect(result.current.busy).toBe(false))
        expect(sent).toHaveLength(2)
    })
    it("sem resposta da sala, repete por HTTP com o mesmo UUID", async () => {
        http.post.mockResolvedValue({ data: { data: { state: view(1) } } })
        const soundCommand = vi.fn<TableSession["soundCommand"]>(async () => undefined)
        const { result } = mount({ ready: true, soundCommand } as unknown as TableSession)
        await act(() => result.current.command({ action: "stop", channel: "musica" }))
        expect(http.post).toHaveBeenCalledWith("/campaigns/c/sound/commands", soundCommand.mock.calls[0]![0])
        expect(result.current.channels!.musica.revision).toBe(1)
    })
    it("sem sala, lê o estado por HTTP; conflito mostra o motivo e aplica o estado atual", async () => {
        http.get.mockResolvedValue({ data: { data: view(2) } })
        const { result } = mount(null)
        await waitFor(() => expect(result.current.channels?.musica.revision).toBe(2))
        http.post.mockRejectedValue(
            new AxiosError("conflito", "409", undefined, undefined, {
                status: 409,
                data: { success: false, error: "O som mudou em outro lugar.", code: "SOUND_STALE", details: { state: view(7) } },
            } as AxiosResponse),
        )
        await act(() => result.current.command({ action: "stop", channel: "musica" }))
        expect(result.current.error).toBe("O som mudou em outro lugar.")
        expect(result.current.channels!.musica.revision).toBe(7)
    })
})
