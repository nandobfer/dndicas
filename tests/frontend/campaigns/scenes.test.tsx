/** @vitest-environment happy-dom */
import { expect, it, vi, beforeEach } from "vitest"
import { fireEvent, render, screen, within } from "@testing-library/react"
import { CampaignScenes } from "@/features/campaigns/components/scenes/CampaignScenes"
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
vi.mock("@/features/campaigns/hooks/useCampaignScenes", () => ({
    useCampaignScenes: () => ({
        list: {
            data: { items: [scene], version: 3, active: { id: "s", name: "Original", revision: 1 } },
            refetch: async () => ({ data: { items: [{ ...scene, name: "Nova torre", revision: 3 }] } }),
        },
        save,
    }),
}))
vi.mock("@/features/campaigns/hooks/useCampaignMaps", () => ({ useCampaignMaps: () => ({ q: "", list: { data: { items: [] } } }) }))
vi.mock("@/features/rules/components/entity-renderers", () => ({ renderEntity: vi.fn() }))
vi.mock("@/features/campaigns/components/maps/SceneViewport", () => ({ SceneViewport: () => <canvas /> }))
beforeEach(() => {
    save.mockReset()
    render(<CampaignScenes campaign={campaign} paused={false} visible maps={vi.fn()} />)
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
