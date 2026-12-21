/** @vitest-environment happy-dom */
import { it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup, waitFor } from "@testing-library/react"
import { defaults, type SessionTranscriptionSettings } from "@/features/ai/session-transcription"

const m = vi.hoisted(() => ({
    data: undefined as unknown,
    mutate: vi.fn(),
}))
vi.mock("@/features/ai/hooks/useAi", () => ({
    sessionTranscriptionHooks: {
        useSettings: () => ({ data: m.data, isError: false }),
        useSave: () => ({ mutate: m.mutate, isPending: false }),
    },
    useAiModels: () => ({ data: [] }),
    useAiProviderStatuses: () => ({ providers: [{ id: "openai", connected: true }] }),
}))
vi.mock("@/features/ai/components/agents/ProviderModelCard", () => ({ ProviderModelCard: () => <div>Modelo da sugestão</div> }))
const { SessionTranscriptionTab } = await import("@/features/ai/components/agents/SessionTranscriptionTab")

const saved: SessionTranscriptionSettings = {
    transcription: { ...defaults.transcription, provider: "openai", model: "whisper-1" },
    attribution: { ...defaults.attribution, enabled: false },
}
beforeEach(() => {
    vi.clearAllMocks()
    m.data = { settings: saved, availability: { transcription: { available: false, reason: "Transcrição de sessões está desligada" }, attribution: { available: false } } }
})
afterEach(cleanup)

it("mostra skeleton enquanto carrega", () => {
    m.data = undefined
    render(<SessionTranscriptionTab onDirtyChange={vi.fn()} />)
    expect(screen.getByLabelText("Carregando Transcrição de sessões")).toBeTruthy()
})

it("liga a transcrição, altera os limites e salva o payload validado", () => {
    const dirty = vi.fn()
    render(<SessionTranscriptionTab onDirtyChange={dirty} />)
    expect(screen.getByText(/Transcrição: Transcrição de sessões está desligada/)).toBeTruthy()
    const [transcription] = screen.getAllByRole("switch")
    fireEvent.click(transcription!)
    fireEvent.change(screen.getByLabelText("Trechos em paralelo"), { target: { value: "3" } })
    expect(dirty).toHaveBeenLastCalledWith(true)
    fireEvent.click(screen.getByRole("button", { name: /Salvar/ }))
    expect(m.mutate).toHaveBeenCalledOnce()
    expect(m.mutate.mock.calls[0]![0]).toMatchObject({ transcription: { enabled: true, provider: "openai", model: "whisper-1", concurrency: 3 }, attribution: { enabled: false } })
})

it("não salva configuração inválida e explica o motivo", () => {
    m.data = { settings: { ...saved, transcription: { ...saved.transcription, model: null } }, availability: {} }
    render(<SessionTranscriptionTab onDirtyChange={vi.fn()} />)
    fireEvent.click(screen.getAllByRole("switch")[0]!)
    fireEvent.click(screen.getByRole("button", { name: /Salvar/ }))
    expect(m.mutate).not.toHaveBeenCalled()
    expect(screen.getByRole("alert").textContent).toBe("Confira a configuração: Selecione o modelo.")
})

it("escolhe o modelo pelo seletor com busca (padrão das features de IA)", async () => {
    render(<SessionTranscriptionTab onDirtyChange={vi.fn()} />)
    fireEvent.click(screen.getAllByRole("switch")[0]!)
    fireEvent.click(screen.getByLabelText("Modelo · principal"))
    fireEvent.change(await screen.findByLabelText("Buscar modelo"), { target: { value: "mini" } })
    await waitFor(() => expect(screen.getAllByRole("option")).toHaveLength(1))
    const options = screen.getAllByRole("option")
    expect(options[0]!.textContent).toContain("GPT-4o mini Transcribe")
    fireEvent.click(options[0]!)
    fireEvent.click(screen.getByRole("button", { name: /Salvar/ }))
    expect(m.mutate.mock.calls[0]![0]).toMatchObject({ transcription: { provider: "openai", model: "gpt-4o-mini-transcribe", modo: "dedicado" } })
})

it("adiciona e remove reservas e mostra a etapa de sugestão com modelo e instruções", () => {
    render(<SessionTranscriptionTab onDirtyChange={vi.fn()} />)
    fireEvent.click(screen.getByText("Adicionar reserva"))
    expect(screen.getByLabelText("Remover reserva 1")).toBeTruthy()
    fireEvent.click(screen.getByLabelText("Remover reserva 1"))
    expect(screen.queryByLabelText("Remover reserva 1")).toBeNull()
    fireEvent.click(screen.getByText("Sugestão de personagem"))
    expect(screen.getByText("Modelo da sugestão")).toBeTruthy()
    expect(screen.getByText(/Instruções complementares/)).toBeTruthy()
})
