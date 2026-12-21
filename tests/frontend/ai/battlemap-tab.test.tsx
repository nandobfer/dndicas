/** @vitest-environment happy-dom */
import { it, expect, vi, beforeEach, afterEach } from "vitest"
import { render, screen, fireEvent, cleanup } from "@testing-library/react"
import { defaults, type BattlemapSettings } from "@/features/ai/battlemaps"

const m = vi.hoisted(() => ({
    data: undefined as unknown,
    mutate: vi.fn(),
}))
vi.mock("@/features/ai/hooks/useAi", () => ({
    battlemapHooks: {
        useSettings: () => ({ data: m.data, isError: false }),
        useSave: () => ({ mutate: m.mutate, isPending: false }),
    },
    useAiProviderStatuses: () => ({ providers: [] }),
}))
vi.mock("@/features/ai/components/agents/ProviderModelCard", () => ({ ProviderModelCard: () => <div>Modelo</div> }))
const { BattlemapTab } = await import("@/features/ai/components/agents/BattlemapTab")

const saved: BattlemapSettings = {
    plan: { ...defaults.plan, enabled: false, instructions: "Masmorras" },
    vision: { ...defaults.vision, enabled: false, provider: "openai", model: "gpt-vision", instructions: "Ignore a grade" },
}
beforeEach(() => {
    vi.clearAllMocks()
    m.data = { settings: saved, availability: { plan: { available: false, reason: "Etapa desligada." }, vision: { available: true } } }
})
afterEach(cleanup)

it("mostra skeleton enquanto carrega", () => {
    m.data = undefined
    render(<BattlemapTab onDirtyChange={vi.fn()} />)
    expect(screen.getByLabelText("Carregando Battlemaps")).toBeTruthy()
})
it("usa um interruptor por etapa, alterna de forma independente e salva sem campos de cota", () => {
    render(<BattlemapTab onDirtyChange={vi.fn()} />)
    const [plan, vision] = screen.getAllByRole("switch")
    expect(screen.getAllByRole("switch")).toHaveLength(2)
    expect(screen.queryByText(/24 h|Análises por|cota/i)).toBeNull()
    expect(screen.getByText(/Planta: Etapa desligada/)).toBeTruthy()
    fireEvent.click(vision)
    expect(vision).toBeChecked()
    expect(plan).not.toBeChecked()
    fireEvent.click(screen.getByRole("button", { name: /Salvar/ }))
    expect(m.mutate).toHaveBeenCalledOnce()
    const payload = m.mutate.mock.calls[0][0]
    expect(payload).not.toHaveProperty("campaign")
    expect(payload).not.toHaveProperty("user")
    expect(payload.plan).toMatchObject({ enabled: false, instructions: "Masmorras" })
})
it("desfaz as alterações locais", () => {
    render(<BattlemapTab onDirtyChange={vi.fn()} />)
    const plan = screen.getAllByRole("switch")[0]
    fireEvent.click(plan)
    expect(plan).toBeChecked()
    fireEvent.click(screen.getByRole("button", { name: /Desfazer/ }))
    expect(screen.getAllByRole("switch")[0]).not.toBeChecked()
    expect(screen.getByRole("button", { name: /Salvar/ })).toBeDisabled()
})
