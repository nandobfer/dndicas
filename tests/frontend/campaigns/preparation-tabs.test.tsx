/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { CampaignPreparation } from "@/features/campaigns/components/preparation/CampaignPreparation"
import type { Campaign, CampaignMember } from "@/features/campaigns/types"

const state = vi.hoisted(() => ({
    loading: false,
    rows: { characters: [] as unknown[], npcs: [] as unknown[] },
    calls: [] as { kind: string; active?: boolean }[],
    library: Promise.withResolvers<void>(),
}))
vi.mock("@/features/campaigns/hooks/usePreparation", () => ({
    usePreparation: (_: unknown, kind: "characters" | "npcs", __: unknown, options?: { active?: boolean }) => {
        state.calls.push({ kind, active: options?.active })
        return {
            rows: state.loading ? [] : state.rows[kind],
            query: { isLoading: state.loading, isError: false, isFetching: false, refetch: vi.fn() },
            save: vi.fn(),
            submit: vi.fn(),
            pending: false,
        }
    },
}))
vi.mock("@/features/campaigns/components/preparation/pregens/PregenBank", () => ({ PregenBank: () => null }))
vi.mock("@/features/campaigns/components/preparation/pregens/PregenPicker", () => ({ PregenPicker: () => null }))
vi.mock("@/features/campaigns/hooks/usePregens", () => ({ usePregenClaim: () => ({ claim: vi.fn(), pending: false, opened: vi.fn() }) }))
vi.mock("@/features/campaigns/hooks/useCampaignImageGeneration", () => ({ useNpcDraftImageCleanup: () => undefined }))
vi.mock("@/features/monsters/components/npc-preview", () => ({ NpcPreview: () => null }))
vi.mock("@/features/campaigns/components/maps/CampaignMaps", () => ({
    CampaignMaps: ({ visible }: { visible: boolean }) => <p>Lista de mapas {visible ? "visível" : "oculta"}</p>,
}))
vi.mock("@/features/campaigns/components/scenes/CampaignScenes", () => ({
    CampaignScenes: ({ maps }: { maps: () => void }) => <button onClick={maps}>Ir para Mapas</button>,
}))
vi.mock("@/features/campaigns/components/media/CampaignMediaLibrary", async () => {
    await state.library.promise
    return { default: () => <p>Materiais da campanha</p> }
})

const me: CampaignMember = { id: "m", userId: "a", role: "owner", name: "Ana", primaryColor: "#ffffff", avatarUrl: null },
    player: CampaignMember = { ...me, id: "p", userId: "b", role: "player", name: "Bia" }
const campaign: Campaign = {
    id: "c",
    me,
    members: [me, player],
    name: "Ilha",
    ownerName: "Ana",
    system: "dnd",
    description: "",
    accessVersion: 1,
    status: "active",
    updatedAt: "",
    coverUrl: null,
}
const goblin = {
    id: "n",
    hpMax: 9,
    hpCurrent: 9,
    hpTemp: 0,
    sourceKind: "monster",
    source: { name: "Goblin" },
    access: { read: true, edit: true, move: true },
    revision: 1,
    instanceNumber: 1,
}
beforeEach(() => {
    state.loading = false
    state.rows = { characters: [], npcs: [goblin] }
    state.calls = []
})
afterEach(cleanup)
const tab = (name: string) => screen.getByRole("tab", { name })
const panel = (id: string, root: ParentNode = document) => root.querySelector<HTMLElement>(`[data-preparation-panel="${id}"]`)!

it("mostra cinco abas ao mestre e três ao jogador, sem montar Mapas e Cenas para o jogador", () => {
    render(<CampaignPreparation campaign={campaign} />)
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Personagens", "NPCs", "Mapas", "Cenas", "Biblioteca"])
    cleanup()
    render(<CampaignPreparation campaign={{ ...campaign, me: player }} />)
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Personagens", "NPCs", "Biblioteca"])
    expect(screen.queryByText(/Lista de mapas/)).toBeNull()
})

it("abre com o skeleton acessível da aba em vez de texto solto", () => {
    state.loading = true
    render(<CampaignPreparation campaign={campaign} />)
    expect(screen.getByRole("status", { name: "Carregando personagens" })).toHaveAttribute("aria-busy", "true")
    expect(screen.queryByText("Carregando personagens…")).toBeNull()
})

it("liga cada painel à sua aba e oculta os inativos sem desmontar", () => {
    render(<CampaignPreparation campaign={campaign} />)
    const characters = panel("characters")
    expect(characters).toHaveAttribute("role", "tabpanel")
    expect(characters).toHaveAttribute("aria-labelledby", tab("Personagens").id)
    expect(characters).not.toHaveAttribute("hidden")
    fireEvent.click(tab("NPCs"))
    expect(panel("characters")).toBe(characters)
    expect(characters).toHaveAttribute("hidden")
    expect(panel("npcs")).toHaveAttribute("aria-labelledby", tab("NPCs").id)
    expect(panel("npcs")).not.toHaveAttribute("hidden")
})

it("aponta aria-controls da aba ativa para o painel visível", () => {
    render(<CampaignPreparation campaign={campaign} />)
    for (const [name, id] of [
        ["Personagens", "characters"],
        ["NPCs", "npcs"],
        ["Mapas", "maps"],
        ["Biblioteca", "media"],
    ]) {
        fireEvent.click(tab(name))
        const target = document.getElementById(tab(name).getAttribute("aria-controls")!)
        expect(target).toBe(panel(id))
        expect(target).not.toHaveAttribute("hidden")
        expect(target).toHaveAttribute("role", "tabpanel")
    }
    expect(document.getElementById(tab("Personagens").getAttribute("aria-controls")!)).toBe(panel("characters"))
})

it("isola abas e painéis de duas Preparações montadas ao mesmo tempo, com uma minimizada", () => {
    render(
        <>
            <div data-testid="cenas" hidden>
                <CampaignPreparation campaign={campaign} />
            </div>
            <div data-testid="combate">
                <CampaignPreparation campaign={campaign} />
            </div>
        </>,
    )
    const minimized = screen.getByTestId("cenas"),
        visible = screen.getByTestId("combate")
    fireEvent.click(within(minimized).getByRole("tab", { name: "NPCs", hidden: true }))
    fireEvent.click(within(visible).getByRole("tab", { name: "Mapas" }))
    fireEvent.click(within(visible).getByRole("tab", { name: "Personagens" }))
    const ids = [...document.querySelectorAll("[id]")].map((el) => el.id).filter((id) => id.startsWith("preparation-"))
    expect(new Set(ids).size).toBe(ids.length)
    for (const [root, other] of [
        [visible, minimized],
        [minimized, visible],
    ]) {
        for (const t of within(root).getAllByRole("tab", { hidden: true })) {
            const controls = t.getAttribute("aria-controls")
            if (!controls) continue
            const target = document.getElementById(controls)!
            expect(root.contains(target)).toBe(true)
            expect(other.contains(target)).toBe(false)
            expect(document.getElementById(target.getAttribute("aria-labelledby")!)).toBe(t)
        }
    }
    const characters = within(visible).getByRole("tab", { name: "Personagens" })
    expect(document.getElementById(characters.getAttribute("aria-controls")!)).toBe(panel("characters", visible))
    expect(panel("characters", visible)).not.toHaveAttribute("hidden")
})

it("preserva a busca de NPCs ao trocar de aba e voltar", async () => {
    render(<CampaignPreparation campaign={campaign} />)
    fireEvent.click(tab("NPCs"))
    fireEvent.change(screen.getByLabelText("Buscar NPCs"), { target: { value: "orc" } })
    await screen.findByText("Nenhum NPC encontrado.")
    fireEvent.click(tab("Mapas"))
    expect(screen.getByText("Lista de mapas visível")).toBeInTheDocument()
    fireEvent.click(tab("NPCs"))
    expect(screen.getByLabelText("Buscar NPCs")).toHaveValue("orc")
    expect(screen.getByText("Nenhum NPC encontrado.")).toBeInTheDocument()
    expect(screen.queryByRole("status", { name: "Carregando NPCs" })).toBeNull()
})

it("desliga a atualização periódica das abas ocultas", () => {
    render(<CampaignPreparation campaign={campaign} />)
    fireEvent.click(tab("NPCs"))
    state.calls = []
    fireEvent.click(tab("Mapas"))
    expect(state.calls).toEqual(expect.arrayContaining([{ kind: "characters", active: false }, { kind: "npcs", active: false }]))
    expect(state.calls.some((c) => c.active)).toBe(false)
    expect(screen.getByText("Lista de mapas visível")).toBeInTheDocument()
    fireEvent.click(tab("NPCs"))
    expect(state.calls.at(-1)).toEqual({ kind: "npcs", active: true })
    expect(screen.getByText("Lista de mapas oculta")).toBeInTheDocument()
})

it("abre em Cenas com start e troca para Mapas pela própria cena", async () => {
    render(<CampaignPreparation campaign={campaign} start="scenes" />)
    expect(tab("Cenas")).toHaveAttribute("aria-selected", "true")
    fireEvent.click(await screen.findByRole("button", { name: "Ir para Mapas" }))
    expect(tab("Mapas")).toHaveAttribute("aria-selected", "true")
    expect(screen.getByText("Lista de mapas visível")).toBeInTheDocument()
})

it("mostra o skeleton da Biblioteca enquanto o módulo carrega", async () => {
    render(<CampaignPreparation campaign={campaign} />)
    fireEvent.click(tab("Biblioteca"))
    const media = panel("media")
    expect(within(media).getByRole("status", { name: "Carregando biblioteca" })).toBeInTheDocument()
    expect(within(media).queryByText("Carregando biblioteca…")).toBeNull()
    await act(async () => state.library.resolve())
    await waitFor(() => expect(within(media).getByText("Materiais da campanha")).toBeInTheDocument())
})
