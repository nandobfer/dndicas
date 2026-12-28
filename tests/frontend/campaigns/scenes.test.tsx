/** @vitest-environment happy-dom */
import { expect, it, vi, beforeEach, afterEach } from "vitest"
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react"
import { renderWithQueryClient } from "../test-utils"
import { WindowProvider } from "@/core/context/window-context"
import { CampaignScenes } from "@/features/campaigns/components/scenes/CampaignScenes"
import { PreparationWindow } from "@/features/campaigns/components/table/PreparationWindow"
import type { Campaign } from "@/features/campaigns/types"
import type { Library, Scene } from "@/features/campaigns/scenes/schema"
import { initialGrid } from "@/features/campaigns/maps/schema"
const save = vi.fn(),
    campaign = { id: "c", status: "active", me: { userId: "u" } } as Campaign
const http = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }))
vi.mock("@/lib/api", async (original) => ({ ...(await original<typeof import("@/lib/api")>()), api: http }))
vi.mock("@/lib/observability/umami", () => ({ trackCampaignAction: vi.fn() }))
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn(), dismiss: vi.fn() } }))
const scene: Scene = {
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
    width: 100,
    height: 100,
    state: "ready",
    missing: [],
    pending: null,
    live: null,
}
const shelf = (...items: Scene[]): Library => {
    const active = items.find((row) => row.state === "active") ?? null
    return { items, broken: [], version: 3, selection: 7, active, published: items.flatMap((row) => (row.state === "active" || row.state === "floor" ? [row.id] : [])) }
}
const none = { tokens: { added: 0, changed: 0, removed: 0 }, walls: 0, doors: 0, settings: [], reserved: 0, conflict: false }
/** Na mesa com outro nome e outro mapa guardados: os jogadores continuam vendo “Original”. */
const original: Scene = {
    ...scene,
    state: "active",
    live: { name: "Original", mapName: "Ilha", mapVersion: 4, thumbnail: "/ilha" },
    pending: { ...none, tokens: { added: 1, changed: 2, removed: 0 }, walls: 3, name: { from: "Original", to: "Torre" }, map: { from: "Ilha · v4", to: "Planta · v1" } },
}
const vila: Scene = { ...scene, id: "v", name: "Vila", state: "active" }
const places = vi.hoisted(() => ({ refetch: vi.fn() }))
const state = vi.hoisted(() => ({ list: undefined as Record<string, unknown> | undefined }))
const initialList = () => ({
    data: shelf(scene, vila),
    refetch: async () => ({ data: shelf({ ...scene, name: "Nova torre", revision: 3 }, vila) }),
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
    renderWithQueryClient(<CampaignScenes campaign={campaign} paused={false} visible maps={maps} />)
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
    standalone({ data: { ...shelf(), version: 1 }, refetch: vi.fn() }, maps)
    expect(screen.getByText("Nenhuma cena ainda.")).toBeTruthy()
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
    http.get.mockReset()
    http.post.mockReset().mockResolvedValue({ data: { success: true, data: null } })
    close.mockReset()
    renderWithQueryClient(
        <WindowProvider>
            <PreparationWindow title="Biblioteca" close={close}>
                <CampaignScenes campaign={campaign} paused={false} visible maps={vi.fn()} />
            </PreparationWindow>
        </WindowProvider>,
    )
})
it("na cena da mesa, o card mostra o que os jogadores veem, e o que está guardado aparece à parte", () => {
    standalone({ data: shelf(original), refetch: vi.fn() })
    const card = within(screen.getByRole("article", { name: "Original" }))
    expect(card.getByAltText("Original").getAttribute("src")).toBe("/ilha")
    expect(card.getByText("Ativa")).toBeTruthy()
    expect(card.getByText("Ilha · v4")).toBeTruthy()
    expect(screen.queryByText("Planta · v1")).toBeNull()
    const pending = within(card.getByRole("region", { name: /Alterações fora da mesa/ }))
    expect(pending.getAllByRole("listitem").map((line) => line.textContent)).toEqual(["Nome: Original → Torre", "Mapa: Ilha · v4 → Planta · v1", "Tokens: 1 novo, 2 alterados", "Diferenças em 3 paredes"])
})
it("sem diferença, a cena da mesa não mostra o bloco extra", () => {
    standalone({ data: shelf(vila), refetch: vi.fn() })
    expect(screen.queryByText("Alterações fora da mesa")).toBeNull()
    expect(screen.queryByRole("button", { name: "Ativar cena" })).toBeNull()
})
it("fechar a biblioteca com editor minimizado exige autorização para descartar", async () => {
    fireEvent.click(within(screen.getByRole("article", { name: "Torre" })).getByText("Preparar"))
    fireEvent.change(screen.getByLabelText("Nome da cena"), { target: { value: "Rascunho" } })
    const header = (title: string) => screen.getByText(title).closest("[data-glass-window]")!
    const closeParent = () => fireEvent.click(header("Biblioteca").querySelector("button:has(.lucide-x)")!)
    fireEvent.click(header("Preparando: Rascunho").querySelector("button:has(.lucide-minus)")!)
    closeParent()
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByText("Voltar"))
    expect(close).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole("button", { name: "Restaurar janela Preparando: Rascunho" }))
    expect(screen.getByDisplayValue("Rascunho")).toBeTruthy()
    closeParent()
    fireEvent.click(within(await screen.findByRole("alertdialog")).getByText("Descartar"))
    expect(close).toHaveBeenCalledOnce()
})
const url = "/campaigns/c/scenes/s/activate"
const press = () => fireEvent.click(screen.getByRole("button", { name: "Ativar cena" }))
it("ativa num toque, sem diálogo, e o toque duplo faz um pedido só", async () => {
    press()
    press()
    expect(screen.queryByRole("alertdialog")).toBeNull()
    await waitFor(() => expect(http.post).toHaveBeenCalledOnce())
    expect(http.post).toHaveBeenCalledWith(url, undefined, { headers: { "X-Operation": expect.any(String), "If-Match": 2, "X-Table-Version": 3, "X-Table-Selection": 7 } })
    expect(save).not.toHaveBeenCalled()
})
it("só pergunta quando há um mapa “Só mestre”, e voltar não envia nada", async () => {
    standalone({ data: shelf({ ...scene, exposure: "master" }, vila), refetch: vi.fn() })
    press()
    const dialog = within(await screen.findByRole("alertdialog"))
    expect(dialog.getByRole<HTMLButtonElement>("button", { name: "Ativar cena" }).disabled).toBe(true)
    fireEvent.click(dialog.getByRole("button", { name: "Voltar" }))
    // Só o aviso de que o mestre desistiu, que não muda nada (DND-108).
    expect(http.post.mock.calls).toEqual([["/campaigns/c/scenes/dismiss", undefined, { headers: { "X-Operation": expect.stringMatching(/^[0-9a-f-]{36}$/) } }]])
})
it("um mapa trocado por baixo mostra o que há agora e pergunta de novo", async () => {
    http.post.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409, data: { success: false, error: "O que vai para a mesa mudou.", code: "PUBLICATION_CHANGED" } } })
    places.refetch.mockResolvedValue({ data: [] })
    const secret = { ...scene, mapVersionId: "nova", mapName: "Planta secreta", exposure: "master" as const }
    standalone({ data: shelf({ ...scene, exposure: "master" }, vila), refetch: async () => ({ data: shelf(secret, vila) }) })
    press()
    const allow = async () => {
        const dialog = within(await screen.findByRole("alertdialog"))
        fireEvent.click(dialog.getByRole("checkbox", { name: /mesmo assim/ }))
        await act(async () => void fireEvent.click(dialog.getByRole("button", { name: "Ativar cena" })))
    }
    await allow()
    expect(await screen.findByText(/“Planta secreta”/)).toBeTruthy()
    expect(screen.getByRole("alert").textContent).toContain("mudou")
    await allow()
    expect(http.post.mock.calls.map(([, , { headers }]) => headers["X-Publication"])).toEqual(["s:version:master", "s:nova:master"])
})
it("a recusa aparece e pode ser repetida", async () => {
    http.post.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409, data: { success: false, error: "A mesa mudou.", code: "TABLE_CHANGED" } } })
    press()
    fireEvent.click(within((await screen.findByText("A mesa mudou.")).closest<HTMLElement>("[role=alert]")!).getByRole("button", { name: "Tentar de novo" }))
    await waitFor(() => expect(http.post).toHaveBeenCalledTimes(2))
})
it("sem resposta, pergunta o desfecho pelo mesmo pedido e não deixa ativar às cegas", async () => {
    const offline = Object.assign(new Error("Network Error"), { isAxiosError: true })
    const settle = "/campaigns/c/scenes/settle"
    http.post.mockRejectedValueOnce(offline).mockRejectedValueOnce(offline)
    press()
    const alert = within((await screen.findByText(/ainda não dá para saber se “Torre” foi para a mesa/)).closest<HTMLElement>("[role=alert]")!)
    expect(alert.queryByRole("button", { name: "Tentar de novo" })).toBeNull()
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Ativar cena" }).disabled).toBe(true)
    http.post.mockResolvedValueOnce({ data: { success: true, data: { applied: true } } })
    fireEvent.click(alert.getByRole("button", { name: "Conferir a mesa" }))
    await waitFor(() => expect(screen.queryByText(/ainda não dá para saber/)).toBeNull())
    expect(http.post.mock.calls.map(([to]) => to)).toEqual([url, settle, settle])
    expect(new Set(http.post.mock.calls.map(([, , { headers }]) => headers["X-Operation"])).size).toBe(1)
})
it("cena pendente explica o que falta e leva até lá, sem oferecer a ativação", () => {
    const maps = vi.fn()
    standalone({ data: shelf({ ...scene, state: "pending", missing: [{ reason: "grid", sceneId: "s" }] }, vila), refetch: vi.fn() }, maps)
    expect(screen.getByText("Pendente")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Ativar cena" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Abrir mapas" }))
    expect(maps).toHaveBeenCalledOnce()
})
it("uma cena sem mapa fica à parte e não esconde as outras", () => {
    standalone({ data: { ...shelf(vila), broken: [{ id: "x", name: "Porão", revision: 1 }] }, refetch: vi.fn() })
    expect(screen.getByRole("article", { name: "Vila" })).toBeTruthy()
    const broken = within(screen.getByRole("region", { name: "Cenas sem mapa" }))
    expect(broken.getByText("Porão")).toBeTruthy()
    fireEvent.click(broken.getByRole("button", { name: "Escolher mapa" }))
    expect(screen.getByText(/O mapa desta cena não existe mais/)).toBeTruthy()
    expect(screen.getByDisplayValue("Porão")).toBeTruthy()
})
it("o que ficou fora da mesa só entra, sai ou vira cópia a pedido", async () => {
    standalone({ data: shelf(original), refetch: vi.fn() })
    expect(save).not.toHaveBeenCalled()
    for (const [button, action] of [["Aplicar na mesa", "apply"], ["Descartar", "discard-pending"]] as const) {
        fireEvent.click(screen.getByRole("button", { name: button }))
        const dialog = within(await screen.findByRole("alertdialog"))
        expect(save).not.toHaveBeenCalled()
        await act(async () => void fireEvent.click(dialog.getByRole("button", { name: button })))
        expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action, version: 3, scene: original }))
        await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())
        save.mockClear()
    }
    fireEvent.click(screen.getByRole("button", { name: "Guardar como nova cena" }))
    await waitFor(() => expect(save).toHaveBeenCalledWith(expect.objectContaining({ action: "duplicate", scene: original })))
})
it("com conflito, não oferece aplicar: copiar e descartar continuam", () => {
    standalone({ data: shelf({ ...original, pending: { ...original.pending!, conflict: true } }), refetch: vi.fn() })
    expect(screen.queryByRole("button", { name: "Aplicar na mesa" })).toBeNull()
    expect(screen.getByRole("button", { name: "Guardar como nova cena" })).toBeTruthy()
    expect(screen.getByRole("button", { name: "Descartar" })).toBeTruthy()
})
it("o editor da cena da mesa diz que salvar vale na hora e envia a versão da mesa", async () => {
    standalone({ data: shelf(vila), refetch: vi.fn() })
    fireEvent.click(screen.getByRole("button", { name: "Editar" }))
    expect(screen.getByText(/aparece para o grupo na hora/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText("Nome da cena"), { target: { value: "Vila em festa" } })
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Salvar na mesa" })))
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ action: "edit", version: 3, input: expect.objectContaining({ name: "Vila em festa" }) }))
})
it("alerta que excluir a ativa deixa a mesa vazia", async () => {
    fireEvent.keyDown(screen.getByLabelText("Ações de Vila"), { key: "Enter" })
    fireEvent.click(await screen.findByText("Excluir"))
    const dialog = within(await screen.findByRole("alertdialog"))
    expect(dialog.getByText(/sem cena na mesa/)).toBeTruthy()
    expect(save).not.toHaveBeenCalled()
    fireEvent.click(dialog.getByText("Excluir"))
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ version: 3, action: "delete" }))
})
it("preserva texto após conflito e exige revisão explícita", async () => {
    save.mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } })
    fireEvent.click(within(screen.getByRole("article", { name: "Torre" })).getByText("Preparar"))
    const name = screen.getByLabelText("Nome da cena") as HTMLInputElement
    fireEvent.change(name, { target: { value: "Rascunho" } })
    fireEvent.click(screen.getByText("Salvar preparação"))
    fireEvent.click(await screen.findByText("Recarregar sem perder rascunho"))
    fireEvent.click(await screen.findByText("Usar revisão atual e manter rascunho"))
    expect(name.value).toBe("Rascunho")
    fireEvent.click(screen.getByText("Salvar preparação"))
    expect(save.mock.calls[1][0].scene.revision).toBe(3)
})
