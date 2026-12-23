/** @vitest-environment happy-dom */
import { expect, it, vi, beforeEach, afterEach } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { CampaignScenes } from "@/features/campaigns/components/scenes/CampaignScenes"
import { PreparationWindow } from "@/features/campaigns/components/table/PreparationWindow"
import type { Campaign } from "@/features/campaigns/types"
import { initialGrid } from "@/features/campaigns/maps/schema"
const save = vi.fn(),
    campaign = { id: "c", status: "active" } as Campaign
const scene = {
    id: "s",
    name: "Torre",
    revision: 2,
    mapName: "Planta",
    mapVersion: 1,
    mapVersionId: "version",
    mapId: "map",
    grid: initialGrid,
    thumbnail: "/thumb",
    image: "/map",
}
const places = vi.hoisted(() => ({ refetch: vi.fn() }))
const state = vi.hoisted(() => ({ list: undefined as Record<string, unknown> | undefined }))
const initialList = () => ({
    data: {
        items: [scene],
        version: 3,
        active: { id: "s", name: "Original", revision: 1, mapName: "Ilha", mapVersion: 4, thumbnail: "/ilha" },
    },
    refetch: async () => ({ data: { items: [{ ...scene, name: "Nova torre", revision: 3 }] } }),
})
vi.mock("@/features/campaigns/hooks/useCampaignScenes", () => ({
    useCampaignScenes: () => ({
        requiredRevision: {},
        isCurrent: () => true,
        list: state.list ?? initialList(),
        save,
    }),
}))
vi.mock("@/features/campaigns/hooks/useCampaignPlaces", () => ({
    useCampaignPlaces: () => ({ items: [], ready: true, failed: false, busy: false, refetch: places.refetch, save: vi.fn() }),
}))
vi.mock("@/features/campaigns/hooks/useCampaignMaps", () => ({ useCampaignMaps: () => ({ q: "", list: { data: { items: [] } } }) }))
vi.mock("@/features/rules/components/entity-renderers", () => ({ renderEntity: vi.fn() }))
vi.mock("@/features/campaigns/components/maps/SceneViewport", () => ({ SceneViewport: () => <canvas /> }))
vi.mock('@/features/campaigns/components/tokens/TokenWorkspace',()=>({TokenWorkspace:()=> <canvas/>}))
const close = vi.fn()
function standalone(list: Record<string, unknown>, maps = vi.fn()) {
    cleanup()
    state.list = list
    render(<CampaignScenes campaign={campaign} paused={false} visible maps={maps} />)
}
afterEach(() => {
    state.list = undefined
})
it("mostra o skeleton das cenas no primeiro carregamento", () => {
    standalone({ isLoading: true, refetch: vi.fn() })
    expect(screen.getByRole("status", { name: /Carregando cenas/ })).toBeTruthy()
    expect(screen.queryByText("Carregando cenas…", { selector: "p,div" })).toBeNull()
})
it("vazio oferece Nova cena e Ir para Mapas", () => {
    const maps = vi.fn()
    standalone({ data: { items: [], version: 1 }, refetch: vi.fn() }, maps)
    expect(screen.getByText("Nenhuma cena preparada.")).toBeTruthy()
    expect(screen.getAllByRole("button", { name: /Nova cena/ }).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByRole("button", { name: "Ir para Mapas" }))
    expect(maps).toHaveBeenCalledOnce()
})
it("erro sem dados oferece nova tentativa", () => {
    const refetch = vi.fn()
    standalone({ paused: true, refetch })
    fireEvent.click(screen.getByRole("button", { name: /Tentar novamente/ }))
    expect(refetch).toHaveBeenCalled()
})
it("põe Duplicar e Excluir no menu ⋯ sobre a miniatura", async () => {
    const card = screen.getByRole("article", { name: "Torre" })
    const trigger = within(card).getByRole("button", { name: "Ações de Torre" })
    expect(within(card).getByAltText("Torre").parentElement!.contains(trigger)).toBe(true)
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
    expect(await screen.findByRole("menuitem", { name: "Duplicar" })).toBeTruthy()
    expect(screen.getByRole("menuitem", { name: "Excluir" })).toBeTruthy()
})
beforeEach(() => {
    save.mockReset()
    close.mockReset()
    render(
        <PreparationWindow title="Biblioteca" close={close}>
            <CampaignScenes campaign={campaign} paused={false} visible maps={vi.fn()} />
        </PreparationWindow>,
    )
})
it("separa nome, versão e miniatura da publicação e do rascunho", () => {
    const published = screen.getByAltText("Original")
    expect(published.getAttribute("src")).toBe("/ilha")
    const panel = within(published.parentElement!)
    expect(panel.getByText("Ativa")).toBeTruthy()
    expect(panel.getByText("Na mesa: Original")).toBeTruthy()
    expect(panel.getByText("Ilha · v4")).toBeTruthy()
    const draft = screen.getByAltText("Torre")
    expect(draft.getAttribute("src")).toBe("/thumb")
    expect(within(draft.parentElement!).getByText("Em preparação")).toBeTruthy()
    expect(screen.getByText("Planta · v1")).toBeTruthy()
})
it("fechar a biblioteca com editor minimizado exige autorização para descartar", async () => {
    fireEvent.click(screen.getByText("Preparar"))
    fireEvent.change(screen.getByLabelText("Nome da cena"), { target: { value: "Rascunho" } })
    const header = (title: string) => screen.getByText(title).closest("[data-glass-window]")!
    const closeParent = () => fireEvent.click(header("Biblioteca").querySelector("button:has(.lucide-x)")!)
    fireEvent.click(header("Preparando: Rascunho").querySelector("button:has(.lucide-minus)")!)
    closeParent()
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByText("Voltar"))
    expect(close).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText(/Restaurar · Preparando/))
    expect(screen.getByDisplayValue("Rascunho")).toBeTruthy()
    closeParent()
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByText("Descartar"))
    expect(close).toHaveBeenCalledOnce()
})
it("confirma a publicação de alterações com a versão apresentada", async () => {
    expect(screen.getByText("Ativa")).toBeTruthy()
    expect(screen.getByText("Alterações não publicadas")).toBeTruthy()
    fireEvent.click(screen.getByText("Publicar alterações"))
    expect(save).not.toHaveBeenCalled()
    const dialog = within(await screen.findByRole("alertdialog"))
    expect(dialog.getByText(/Original/)).toBeTruthy()
    fireEvent.click(dialog.getByText("Publicar alterações"))
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ version: 3, scene, action: "activate" }))
})
it("publicar algo que mudou com a janela aberta mostra o que há agora e pergunta de novo", async () => {
    save.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409, data: { success: false, error: "O que vai para a mesa mudou.", code: "PUBLICATION_CHANGED" } } })
    places.refetch.mockResolvedValue({ data: [] })
    standalone({ ...initialList(), refetch: async () => ({ data: { ...initialList().data, items: [{ ...scene, mapVersionId: "nova", mapName: "Planta secreta", exposure: "master" }] } }) })
    fireEvent.click(screen.getByText("Publicar alterações"))
    const dialog = within(await screen.findByRole("alertdialog"))
    fireEvent.click(dialog.getByText("Publicar alterações"))
    fireEvent.click(await dialog.findByRole("checkbox", { name: /mesmo assim/ }))
    expect(dialog.getByRole("alert").textContent).toContain("mudou")
    expect(dialog.getByText(/“Planta secreta”/)).toBeTruthy()
    fireEvent.click(dialog.getByText("Publicar alterações"))
    expect(save.mock.calls.map(([command]) => [command.publication, command.confirmed])).toEqual([["s:version:none", false], ["s:nova:master", true]])
})
it("alerta que excluir a ativa deixa a mesa vazia", async () => {
    fireEvent.keyDown(screen.getByLabelText("Ações de Torre"), { key: "Enter" })
    fireEvent.click(await screen.findByText("Excluir"))
    const dialog = within(await screen.findByRole("alertdialog"))
    expect(dialog.getByText(/sem uma cena publicada/)).toBeTruthy()
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(dialog.getByText("Excluir"))
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ version: 3, action: "delete" }))
})
it("preserva texto após conflito e exige revisão explícita", async () => {
    save.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
    fireEvent.click(screen.getByText("Preparar"))
    const name = screen.getByLabelText("Nome da cena") as HTMLInputElement
    fireEvent.change(name, { target: { value: "Rascunho" } })
    fireEvent.click(screen.getByText("Salvar preparação"))
    fireEvent.click(await screen.findByText("Recarregar sem perder rascunho"))
    fireEvent.click(await screen.findByText("Usar revisão atual e manter rascunho"))
    expect(name.value).toBe("Rascunho")
    fireEvent.click(screen.getByText("Salvar preparação"))
    expect(save.mock.calls[1][0].scene.revision).toBe(3)
})
