/** @vitest-environment happy-dom */
import { beforeEach, afterEach, vi, it, expect } from "vitest"
import { render, screen, fireEvent, waitFor, cleanup, act, within } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { WindowProvider } from "@/core/context/window-context"
import { CampaignPreparation } from "@/features/campaigns/components/preparation/CampaignPreparation"
import { initialGrid, type MapItem } from "@/features/campaigns/maps/schema"
import type { Campaign } from "@/features/campaigns/types"
import type { ReactNode } from "react"
import type { Change } from "@/features/campaigns/hooks/useCampaignMaps"
import { MapUploadDialog } from "@/features/campaigns/components/maps/MapUploadDialog"
const m = vi.hoisted(() => ({ get: vi.fn(), request: vi.fn(), update: vi.fn(), destroy: vi.fn(), fit: vi.fn(), invalidate: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: m }))
vi.mock("@/features/campaigns/components/preparation/CampaignCharacters", () => ({ CampaignCharacters: () => null }))
vi.mock("@/features/campaigns/components/preparation/CampaignNpcs", () => ({ CampaignNpcs: () => null }))
vi.mock("@/features/campaigns/maps/interaction", () => ({ attachMap: () => ({ ...m, cancel: () => false, onDraw: () => () => {} }) }))
vi.mock("@/components/ui/glass-window", () => ({
    GlassWindow: ({ isMinimized, onMinimize, children }: { isMinimized: boolean; onMinimize: () => void; children: ReactNode }) => (
        <>
            <button onClick={onMinimize}>{isMinimized ? "Restaurar" : "Minimizar"}</button>
            {children}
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
            <WindowProvider>
                <CampaignPreparation campaign={c} />
            </WindowProvider>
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
    fireEvent.click(await screen.findByRole("button", { name: "Editar" }))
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
it("põe o menu ⋯ sobre a miniatura e deixa só Editar no rodapé", async () => {
    mount()
    fireEvent.click(screen.getByText("Mapas"))
    const card = await screen.findByRole("article", { name: "Praia" })
    const trigger = within(card).getByRole("button", { name: "Ações de Praia" })
    const thumbnail = within(card).getByRole("img", { name: "Praia" }).parentElement!
    expect(thumbnail.contains(trigger)).toBe(true)
    expect(trigger.className).toContain("absolute")
    expect(within(card).getAllByRole("button").map((b) => b.textContent)).toEqual(["", "Editar"])
    expect(within(card).queryByText("Abrir editor")).toBeNull()
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
    expect(await screen.findByRole("menuitem", { name: "Duplicar" })).toBeInTheDocument()
    expect(screen.getByRole("menuitem", { name: "Arquivar" })).toBeInTheDocument()
    expect(screen.queryByLabelText("Colunas")).toBeNull()
    fireEvent.keyDown(document.activeElement!, { key: "Escape" })
    fireEvent.keyDown(trigger, { key: "Enter" })
    expect(await screen.findByRole("menuitem", { name: "Substituir arquivo" })).toBeInTheDocument()
    expect(screen.queryByLabelText("Colunas")).toBeNull()
})
it("mostra Visualizar e Restaurar no card arquivado", async () => {
    m.get.mockResolvedValue(ok({ items: [{ ...map, status: "archived" }], total: 1, page: 1 }))
    mount()
    fireEvent.click(screen.getByText("Mapas"))
    const card = await screen.findByRole("article", { name: "Praia" })
    expect(within(card).getByRole("button", { name: "Visualizar" })).toBeInTheDocument()
    fireEvent.pointerDown(within(card).getByRole("button", { name: "Ações de Praia" }), { button: 0, ctrlKey: false })
    expect(await screen.findByRole("menuitem", { name: "Restaurar" })).toBeInTheDocument()
    expect(screen.queryByRole("menuitem", { name: "Arquivar" })).toBeNull()
})
it("distingue vazio, arquivados vazios, busca sem resultado e erro", async () => {
    m.get.mockResolvedValue(ok({ items: [], total: 0, page: 1 }))
    mount()
    fireEvent.click(screen.getByText("Mapas"))
    expect(await screen.findByText("Nenhum mapa ainda.")).toBeInTheDocument()
    expect(screen.getAllByRole("button", { name: "Enviar mapa" }).length).toBeGreaterThan(0)
    fireEvent.click(screen.getByText("Arquivados"))
    fireEvent.click(await screen.findByRole("button", { name: "Ver ativos" }))
    await screen.findByText("Nenhum mapa ainda.")
    fireEvent.change(screen.getByLabelText("Buscar mapa"), { target: { value: "Mar" } })
    fireEvent.click(await screen.findByRole("button", { name: "Limpar busca" }))
    await waitFor(() => expect(screen.queryByText("Nenhum mapa encontrado.")).toBeNull())
    await waitFor(() => expect(screen.getByText("Nenhum mapa ainda.")).toBeInTheDocument())
    expect(screen.getByLabelText("Buscar mapa")).toHaveValue("")
    cleanup()
    client.clear()
    m.get.mockReset()
    m.get.mockRejectedValueOnce(new Error("offline")).mockResolvedValue(ok({ items: [map], total: 1, page: 1 }))
    mount()
    fireEvent.click(screen.getByText("Mapas"))
    fireEvent.click(await screen.findByRole("button", { name: /Tentar novamente/ }))
    expect(await screen.findByRole("article", { name: "Praia" })).toBeInTheDocument()
})
it("mantém os cards anteriores enquanto a nova busca carrega", async () => {
    mount()
    fireEvent.click(screen.getByText("Mapas"))
    await screen.findByRole("article", { name: "Praia" })
    const next = Promise.withResolvers<ReturnType<typeof ok>>()
    m.get.mockReturnValueOnce(next.promise)
    fireEvent.change(screen.getByLabelText("Buscar mapa"), { target: { value: "Rio" } })
    await waitFor(() => expect(m.get).toHaveBeenCalledWith("/campaigns/c/maps", expect.objectContaining({ params: expect.objectContaining({ q: "Rio" }) })))
    expect(screen.getByRole("article", { name: "Praia" })).toBeInTheDocument()
    expect(screen.queryByRole("status", { name: /Carregando mapas/ })).toBeNull()
    await act(async () => next.resolve(ok({ items: [{ ...map, id: "b", name: "Rio" }], total: 1, page: 1 })))
    expect(await screen.findByRole("article", { name: "Rio" })).toBeInTheDocument()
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
    // Minimizada, a janela sai da tela sem desmontar: rascunho e câmera continuam.
    fireEvent.click(screen.getAllByText("Minimizar").at(-1)!)
    expect(cols.closest("[hidden]")).toBeTruthy()
    fireEvent.click(screen.getByText("Restaurar"))
    expect(cols.closest("[hidden]")).toBeNull()
    expect(m.destroy).not.toHaveBeenCalled()
    expect(cols).toHaveValue("15")
    fireEvent.click(screen.getByText("Cancelar"))
    fireEvent.click(screen.getByText("Descartar"))
    expect(screen.queryByLabelText("Colunas")).toBeNull()
})
it("preserva Refazer ao aceitar uma renomeação concorrente com a mesma grade", async () => {
    await open()
    const size = screen.getByLabelText("Célula (px)")
    fireEvent.change(size, { target: { value: "84.5" } })
    fireEvent.blur(size)
    fireEvent.click(screen.getByLabelText("Desfazer"))
    expect(size).toHaveValue("70")
    expect(screen.getByLabelText("Refazer")).toBeEnabled()
    fireEvent.click(screen.getByText("Confirmar calibração atual"))

    const current = { ...map, name: "Maré", grid: { ...map.grid }, revision: 2, version: 2, versionId: "v2", image: "/v2/image" }
    m.get.mockImplementation(async (path) => ok(path.endsWith("/a") ? current : { items: [current], total: 1 }))
    m.request.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
    fireEvent.click(screen.getByText("Salvar"))
    fireEvent.click(await screen.findByText("Recarregar sem perder rascunho"))
    const accept = await screen.findByText("Usar revisão atual e manter rascunho")
    await waitFor(() => expect(accept).toBeEnabled())
    fireEvent.click(accept)

    expect(screen.getByLabelText("Nome do mapa")).toHaveValue("Maré")
    expect(screen.getByLabelText("Refazer")).toBeEnabled()
    fireEvent.click(screen.getByLabelText("Refazer"))
    expect(size).toHaveValue("84.5")
})
it.each([true, false])("adota a grade remota após conflito com mera confirmação local (calibrada: %s)", async (calibrated) => {
    await open()
    const grid = { ...initialGrid, size: 83, x: 12.5 }
    const current = { ...map, grid, calibrated, revision: 2, version: 2, versionId: "v2", image: "/nova" }
    m.get.mockImplementation(async (path) => ok(path.endsWith("/a") ? current : { items: [current], total: 1 }))
    m.request
        .mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
        .mockResolvedValueOnce(ok({ ...current, calibrated: true, version: 3, revision: 3 }))
    fireEvent.click(screen.getByText("Confirmar calibração atual"))
    fireEvent.click(screen.getByText("Salvar"))
    fireEvent.click(await screen.findByText("Recarregar sem perder rascunho"))
    const accept = await screen.findByText("Usar revisão atual e manter rascunho")
    await waitFor(() => expect(accept).toBeEnabled())
    fireEvent.click(accept)
    expect(screen.getByLabelText("Célula (px)")).toHaveValue("83")
    expect(screen.getByLabelText("Deslocamento X")).toHaveValue("12.5")
    expect(screen.getByText("Salvar")).toBeDisabled()
    fireEvent.keyDown(screen.getByLabelText("Mapa"), { key: "s", ctrlKey: true })
    expect(m.request).toHaveBeenCalledTimes(1)
    if (calibrated) expect(screen.queryByText("Confirmar calibração atual")).toBeNull()
    else {
        fireEvent.click(screen.getByText("Confirmar calibração atual"))
        fireEvent.click(screen.getByText("Salvar"))
        await screen.findByText("v3")
        expect(m.request.mock.calls[1][0].data).toEqual({ grid })
    }
})
it("confere a imagem substituída e reenvia a grade somente com a revisão atual", async () => {
    const cols = await open()
    fireEvent.change(cols, { target: { value: "15" } })
    fireEvent.blur(cols)
    const current = {
        ...map,
        name: "Outra ilha",
        versionId: "v2",
        version: 2,
        revision: 2,
        width: 4200,
        image: "/nova",
        grid: { ...initialGrid, size: 100 },
    }
    m.get.mockImplementation(async (path) => ok(path.endsWith("/a") ? current : { items: [current], total: 1 }))
    m.request.mockImplementation(async ({ headers, data }) => {
        if (headers["If-Match"] !== 2) throw { isAxiosError: true, response: { status: 409 } }
        return ok({ ...current, ...data, version: 3, versionId: "v3", revision: 3 })
    })
    fireEvent.click(screen.getByText("Salvar"))
    const reload = await screen.findByText("Recarregar sem perder rascunho")
    expect(screen.getByText("Salvar")).toBeDisabled()
    expect(cols).toHaveValue("15")
    fireEvent.click(reload)
    fireEvent.click(await screen.findByText("Ver grade salva"))
    expect(cols).toHaveValue("42")
    fireEvent.click(screen.getByText("Ver meu rascunho"))
    expect(cols).toHaveValue("30")
    expect(screen.getByLabelText("Célula (px)")).toHaveValue("140")
    expect(m.request).toHaveBeenCalledTimes(1)
    // O botão só libera quando a imagem da nova versão termina de carregar.
    await waitFor(() => expect(screen.getByText("Usar revisão atual e manter rascunho")).toBeEnabled())
    fireEvent.click(screen.getByText("Usar revisão atual e manter rascunho"))
    fireEvent.click(screen.getByText("Salvar"))
    await screen.findByText("v3")
    expect(m.request.mock.calls[1][0].data).toEqual({ grid: { ...initialGrid, size: 140 } })
    expect(screen.getByLabelText("Nome do mapa")).toHaveValue("Outra ilha")
})
it.each([
    ["Célula (px)", "0"],
    ["Rotação (°)", "361"],
    ["Hexadecimal", "#xy"],
    ["Linhas", ""],
])("bloqueia gravação com %s inválido até corrigir", async (label, text) => {
    await open()
    fireEvent.change(screen.getByLabelText("Nome do mapa"), { target: { value: "Nova" } })
    const field = screen.getByLabelText(label)
    field.focus()
    fireEvent.change(field, { target: { value: text } })
    fireEvent.click(screen.getByText("Salvar"))
    fireEvent.blur(field)
    fireEvent.keyDown(screen.getByLabelText("Mapa"), { key: "s", ctrlKey: true })
    expect(m.request).not.toHaveBeenCalled()
    expect(field).toHaveValue(text)
    expect(field).toHaveAttribute("aria-invalid", "true")
    fireEvent.click(screen.getAllByText("Minimizar").at(-1)!)
    await act(async () => {
        fireEvent.click(screen.getByText("Restaurar"))
    })
    expect(screen.getByLabelText(label)).toHaveValue(text)
    fireEvent.change(screen.getByLabelText(label), { target: { value: label === "Hexadecimal" ? "#123456" : "2" } })
    expect(screen.getByText("Salvar")).toBeEnabled()
})
it("renomeia sem calibrar e confirma a grade padrão separadamente", async () => {
    await open()
    m.request
        .mockResolvedValueOnce(ok({ ...map, name: "Nova", version: 2, revision: 2 }))
        .mockResolvedValueOnce(ok({ ...map, name: "Nova", calibrated: true, revision: 3, version: 3 }))
    fireEvent.change(screen.getByLabelText("Nome do mapa"), { target: { value: "Nova" } })
    fireEvent.click(screen.getByText("Salvar"))
    await screen.findByText("v2")
    expect(m.request.mock.calls[0][0].data).toEqual({ name: "Nova" })
    fireEvent.click(screen.getByText("Confirmar calibração atual"))
    fireEvent.click(screen.getByText("Salvar"))
    await screen.findByText("v3")
    expect(m.request.mock.calls[1][0].data).toEqual({ grid: initialGrid })
})
it("preserva falha transitória, reusa operação na nova tentativa e descarta dados ao perder acesso", async () => {
    const cols = await open()
    fireEvent.change(cols, { target: { value: "15" } })
    fireEvent.blur(cols)
    m.request
        .mockRejectedValueOnce({ isAxiosError: true, response: { status: 502, data: { error: "Falha transitória" } } })
        .mockResolvedValueOnce(ok({ ...map, grid: { ...map.grid, size: 140 }, revision: 2, version: 2 }))
    fireEvent.keyDown(screen.getByLabelText("Mapa"), { key: "s", ctrlKey: true })
    await screen.findByText("Falha transitória")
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
