/** @vitest-environment happy-dom */
import { beforeEach, afterEach, vi, it, expect } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup, act } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { CampaignPreparation } from "@/features/campaigns/components/preparation/CampaignPreparation"
import { initialGrid, type MapItem } from "@/features/campaigns/maps/schema"
import type { Campaign } from "@/features/campaigns/types"
import type { ReactNode } from "react"
import type { Change } from "@/features/campaigns/hooks/useCampaignMaps"
import { MapUploadDialog } from "@/features/campaigns/components/maps/MapUploadDialog"
const m = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn(), update: vi.fn(), destroy: vi.fn(), fit: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: m }))
vi.mock("@/features/campaigns/components/preparation/CampaignCharacters", () => ({ CampaignCharacters: () => null }))
vi.mock("@/features/campaigns/components/preparation/CampaignNpcs", () => ({ CampaignNpcs: () => null }))
vi.mock("@/features/campaigns/maps/interaction", () => ({ attachMap: () => ({ ...m, cancel: () => false }) }))
vi.mock("@/components/ui/glass-window", () => ({
    GlassWindow: ({ isMinimized, onMinimize, children }: { isMinimized: boolean; onMinimize: () => void; children: ReactNode }) => (
        <>
            <button onClick={onMinimize}>Alternar janela</button>
            {!isMinimized && children}
        </>
    ),
}))
const me = { id: "m", role: "owner" as const, userId: "user", avatarUrl: null, primaryColor: "#ffffff", name: "Ana" }
const campaign: Campaign = {
    id: "c",
    name: "Ilha",
    status: "active",
    me,
    members: [me],
    updatedAt: "",
    description: "",
    coverUrl: null,
    ownerName: "Ana",
    system: "dnd",
    accessVersion: 1,
}
const map: MapItem = {
    id: "a",
    name: "Praia",
    status: "active",
    width: 2100,
    height: 1400,
    revision: 1,
    versionId: "v1",
    version: 1,
    grid: initialGrid,
    calibrated: false,
    thumbnail: "/thumb",
    image: "/img",
    updatedAt: "2026-01-01",
}
const ok = (data: unknown) => ({ data: { success: true, data } })
const client = new QueryClient()
function mount(c = campaign) {
    return render(
        <QueryClientProvider client={client}>
            <CampaignPreparation campaign={c} />
        </QueryClientProvider>,
    )
}
beforeEach(() => {
    vi.resetAllMocks()
    vi.spyOn(HTMLImageElement.prototype, "decode").mockResolvedValue(undefined)
    m.get.mockResolvedValue(ok({ items: [map], total: 1, page: 1 }))
})
afterEach(() => {
    cleanup()
    client.clear()
    vi.restoreAllMocks()
})
async function open() {
    mount()
    fireEvent.click(screen.getByText("Mapas"))
    fireEvent.click(await screen.findByText("Abrir editor"))
    return screen.findByLabelText("Colunas")
}
it("mantém as outras abas e não consulta mapas para jogador", () => {
    mount({ ...campaign, me: { ...me, role: "player" } })
    expect(screen.getByText("NPCs")).toBeTruthy()
    expect(screen.getByText("Personagens")).toBeTruthy()
    expect(screen.queryByText("Mapas")).toBeNull()
    expect(m.get).not.toHaveBeenCalled()
})
it("busca mapas e limita campanha arquivada à leitura", async () => {
    mount({ ...campaign, status: "archived" })
    fireEvent.click(screen.getByText("Mapas"))
    fireEvent.change(screen.getByLabelText("Buscar mapa"), { target: { value: "Mar" } })
    fireEvent.click(screen.getByText("Arquivados"))
    await waitFor(() =>
        expect(m.get).toHaveBeenCalledWith("/campaigns/c/maps", expect.objectContaining({ params: { q: "Mar", page: 1, status: "archived" } })),
    )
    expect(screen.queryByText("Enviar mapa")).toBeNull()
    fireEvent.click(await screen.findByText("Visualizar"))
    await screen.findByLabelText("Colunas")
    expect(screen.queryByText("Salvar")).toBeNull()
})
it("sincroniza campos e histórico, preserva o rascunho ao minimizar e confirma descarte", async () => {
    const cols = await open()
    fireEvent.change(cols, { target: { value: "15" } })
    fireEvent.blur(cols)
    expect(screen.getByLabelText("Linhas")).toHaveValue("10")
    fireEvent.keyDown(cols, { key: "z", ctrlKey: true })
    expect(cols).toHaveValue("15")
    fireEvent.click(screen.getByLabelText("Desfazer"))
    expect(cols).toHaveValue("30")
    fireEvent.click(screen.getByLabelText("Refazer"))
    fireEvent.click(screen.getByLabelText("Alinhar grade"))
    await waitFor(() => expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ size: 140 }), "align"))
    fireEvent.click(screen.getByText("Alternar janela"))
    expect(m.destroy).toHaveBeenCalled()
    fireEvent.click(screen.getByText("Alternar janela"))
    expect(screen.getByLabelText("Colunas")).toHaveValue("15")
    fireEvent.click(screen.getByText("Cancelar"))
    fireEvent.click(screen.getByText("Descartar"))
    expect(screen.queryByLabelText("Colunas")).toBeNull()
})
it("preserva conflito, reusa operação na nova tentativa e descarta dados ao perder acesso", async () => {
    const cols = await open()
    fireEvent.change(cols, { target: { value: "15" } })
    fireEvent.blur(cols)
    m.request
        .mockRejectedValueOnce({ isAxiosError: true, response: { status: 409, data: { error: "Revisão em conflito" } } })
        .mockResolvedValueOnce(ok({ ...map, grid: { ...map.grid, size: 140 }, revision: 2, version: 2 }))
    fireEvent.keyDown(screen.getByLabelText("Mapa"), { key: "s", ctrlKey: true })
    await screen.findByText("Revisão em conflito")
    expect(cols).toHaveValue("15")
    fireEvent.click(screen.getByText("Salvar"))
    await screen.findByText("v2")
    expect(m.request.mock.calls[0][0].headers["X-Operation"]).toEqual(m.request.mock.calls[1][0].headers["X-Operation"])
    m.get.mockRejectedValue({ isAxiosError: true, response: { status: 403 } })
    await act(async () => {
        await client.invalidateQueries()
    })
    await screen.findByText("Acesso à biblioteca indisponível.")
    expect(screen.queryByLabelText("Mapa")).toBeNull()
    expect(m.destroy).toHaveBeenCalled()
})
it("prévia, falha e reenvio da imagem mantêm a operação até abrir o editor", async () => {
    const save = vi.fn<(change: Change) => Promise<MapItem>>().mockResolvedValue(map).mockRejectedValueOnce(Error("Falha de envio")),
        done = vi.fn()
    render(<MapUploadDialog busy={false} save={save} done={done} close={vi.fn()} cancel={vi.fn()} />)
    fireEvent.change(screen.getByLabelText("Arquivo do mapa"), { target: { files: [new File(["f"], "praia.png", { type: "image/png" })] } })
    fireEvent.load(await screen.findByAltText("Nova imagem"))
    fireEvent.click(screen.getByText("Enviar"))
    await screen.findByText("Falha de envio")
    fireEvent.click(screen.getByText("Enviar"))
    await waitFor(() => expect(done).toHaveBeenCalledWith(map))
    expect(save.mock.calls[1][0].operation).toBe(save.mock.calls[0][0].operation)
})
