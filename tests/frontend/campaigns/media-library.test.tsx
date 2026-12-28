/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor, cleanup, within } from "@testing-library/react"
import { renderWithQueryClient as render } from "../test-utils"
import { WindowProvider } from "@/core/context/window-context"
import type { Campaign, CampaignMember } from "@/features/campaigns/types"
import Library from "@/features/campaigns/components/media/CampaignMediaLibrary"
import { ImageSourcePicker } from "@/features/campaigns/components/media/ImageSourcePicker"
import { MediaWindow } from "@/features/campaigns/components/media/MediaWindow"
import type { TableSession } from "@/features/campaigns/table/realtime/session"
import type { Material, Presentation } from "@/features/campaigns/media/schema"
import { MediaShareDialog } from "@/features/campaigns/components/media/MediaShareDialog"
vi.mock("@/features/campaigns/hooks/usePreparation", () => ({ usePreparation: () => ({ rows: [] }) }))
vi.mock("@/features/campaigns/hooks/useCampaignRealtime", () => ({ presenceLabel: () => "Online" }))
const me: CampaignMember = { id: "m", userId: "master", role: "owner", name: "Mestre", primaryColor: "#ffffff", avatarUrl: null }
const player: CampaignMember = { ...me, id: "a", userId: "player", name: "Lia", role: "player" }
const campaign: Campaign = {
    id: "c",
    name: "Ilha",
    description: "",
    coverUrl: null,
    ownerName: "Mestre",
    status: "active",
    me,
    members: [me, player],
    accessVersion: 1,
    updatedAt: "",
    system: "dnd",
}
const item: Material = { id: "file", name: "Castelo", origin: "upload", size: 50, revision: 1, mime: "image/png", createdAt: "" }
const presentation: Presentation = { type: "media-present", shareId: "share", presentationId: "first", revision: 1 }
const fetcher = vi.fn(),
    reply = (data: unknown) => Response.json({ data })
beforeEach(() => {
    vi.stubGlobal("fetch", fetcher)
    fetcher.mockImplementation(async (url: string) => {
        if (url.endsWith("/generator")) return reply({ available: true, references: true })
        if (url.endsWith("/file/file")) return new Response("Carta secreta")
        if (url.endsWith("/shares/share")) return reply({ ...item, ...presentation, mime: "text/plain" })
        if (url.endsWith("/generations")) return reply({ id: "job" })
        if (url.endsWith("/generations/job")) return reply({ status: "done", assetId: "file" })
        if (url.endsWith("/file")) return reply(item)
        return reply({ items: [item], more: false })
    })
})
afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
})
it("separa preparação e materiais recebidos, filtra e mantém upload sem gerador", async () => {
    const { unmount } = render(<Library campaign={{ ...campaign, me: player }} />)
    await screen.findByText("Castelo")
    expect(screen.queryByText("Preparação")).toBeNull()
    expect(screen.queryByText("Apresentar")).toBeNull()
    fireEvent.change(screen.getByPlaceholderText("Buscar por nome"), { target: { value: "azul" } })
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url.includes("q=azul"))).toBe(true))
    unmount()
    fetcher.mockImplementation(async (url: string) => reply(url.endsWith("generator") ? { available: false } : { items: [item] }))
    render(<Library campaign={campaign} destination={{ kind: "token", description: "" }} />)
    fireEvent.click(screen.getByText("Gerar com IA"))
    await screen.findByText(/Gerador indisponível/)
    expect(screen.getByText("Enviar imagem")).toBeVisible()
    await waitFor(() => expect(screen.getByText("Castelo")).toBeVisible())
})
it("abre com skeleton, distingue vazio de sem resultado e oferece nova tentativa no erro", async () => {
    const first = Promise.withResolvers<Response>()
    let mode: "slow" | "empty" | "fail" = "slow"
    fetcher.mockImplementation(async () => {
        if (mode === "slow") return first.promise
        if (mode === "fail") throw Error("offline")
        return reply({ items: [], more: false })
    })
    render(<Library campaign={campaign} />)
    expect(screen.getByRole("status", { name: "Carregando materiais" })).toBeInTheDocument()
    expect(screen.queryByText("Carregando materiais…")).toBeNull()
    mode = "empty"
    await act(async () => first.resolve(reply({ items: [], more: false })))
    expect(await screen.findByText("Biblioteca vazia.")).toBeInTheDocument()
    fireEvent.change(screen.getByPlaceholderText("Buscar por nome"), { target: { value: "dragão" } })
    fireEvent.click(await screen.findByRole("button", { name: "Limpar filtros" }))
    await waitFor(() => expect(screen.getByText("Biblioteca vazia.")).toBeInTheDocument())
    expect(screen.getByPlaceholderText("Buscar por nome")).toHaveValue("")
    mode = "fail"
    fireEvent.click(screen.getByText("Imagens"))
    const retry = await screen.findByRole("button", { name: /Tentar novamente/ })
    mode = "empty"
    fireEvent.click(retry)
    expect(await screen.findByText("Nenhum material encontrado.")).toBeInTheDocument()
})
it("mantém os materiais anteriores ao trocar o filtro e limpa ao revogar", async () => {
    const next = Promise.withResolvers<Response>()
    render(<Library campaign={campaign} />)
    await screen.findByText("Castelo")
    fetcher.mockImplementation(async (url: string) => (url.includes("kind=image") ? next.promise : reply({ items: [item], more: false })))
    fireEvent.click(screen.getByText("Imagens"))
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => url.includes("kind=image"))).toBe(true))
    expect(screen.getByText("Castelo")).toBeInTheDocument()
    expect(screen.queryByRole("status", { name: "Carregando materiais" })).toBeNull()
    const pending = Promise.withResolvers<Response>()
    fetcher.mockImplementation(async () => pending.promise)
    act(() => {
        window.dispatchEvent(new CustomEvent("campaign-media", { detail: { campaignId: "c", revoked: true } }))
    })
    await waitFor(() => expect(screen.queryByText("Castelo")).toBeNull())
    expect(screen.getByRole("status", { name: "Carregando materiais" })).toBeInTheDocument()
})
it("renomeia e exclui por diálogos do sistema, sem window.prompt nem window.confirm", async () => {
    const prompt = vi.fn(),
        confirm = vi.fn()
    vi.stubGlobal("prompt", prompt)
    vi.stubGlobal("confirm", confirm)
    render(<Library campaign={campaign} />)
    fireEvent.click(await screen.findByText("Castelo"))
    fireEvent.click(screen.getByRole("button", { name: "Renomear" }))
    const rename = await screen.findByRole("dialog", { name: "Renomear material" })
    fireEvent.change(within(rename).getByLabelText("Nome do material"), { target: { value: "Forte" } })
    fireEvent.click(within(rename).getByRole("button", { name: "Salvar nome" }))
    await waitFor(() =>
        expect(fetcher).toHaveBeenCalledWith(expect.stringMatching(/\/media\/file$/), expect.objectContaining({ method: "PATCH", body: JSON.stringify({ name: "Forte" }) })),
    )
    fireEvent.click(await screen.findByText("Castelo"))
    fireEvent.click(screen.getByRole("button", { name: "Excluir" }))
    const remove = await screen.findByRole("alertdialog")
    expect(within(remove).getByText("Excluir Castelo?")).toBeInTheDocument()
    fireEvent.click(within(remove).getByRole("button", { name: "Excluir" }))
    await waitFor(() => expect(fetcher).toHaveBeenCalledWith(expect.stringMatching(/\/media\/file$/), expect.objectContaining({ method: "DELETE" })))
    expect(prompt).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
})
it("mostra o erro de renomear e de excluir dentro do diálogo, preservando o nome digitado", async () => {
    fetcher.mockImplementation(async (url: string, init?: RequestInit) => {
        if (init?.method === "PATCH") return Response.json({ error: "Material alterado por outra pessoa." }, { status: 409 })
        if (init?.method === "DELETE") return Response.json({ error: "Material em uso na mesa." }, { status: 409 })
        if (url.endsWith("/file")) return reply(item)
        return reply({ items: [item], more: false })
    })
    render(<Library campaign={campaign} />)
    fireEvent.click(await screen.findByText("Castelo"))
    fireEvent.click(screen.getByRole("button", { name: "Renomear" }))
    const rename = await screen.findByRole("dialog", { name: "Renomear material" })
    fireEvent.change(within(rename).getByLabelText("Nome do material"), { target: { value: "Forte" } })
    fireEvent.click(within(rename).getByRole("button", { name: "Salvar nome" }))
    expect(await within(rename).findByRole("alert")).toHaveTextContent("Material alterado por outra pessoa.")
    expect(within(rename).getByLabelText("Nome do material")).toHaveValue("Forte")
    fireEvent.click(within(rename).getByRole("button", { name: "Voltar" }))
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Renomear material" })).toBeNull())
    expect(screen.queryByText("Material alterado por outra pessoa.")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Excluir" }))
    const remove = await screen.findByRole("alertdialog")
    expect(within(remove).queryByRole("alert")).toBeNull()
    fireEvent.click(within(remove).getByRole("button", { name: "Excluir" }))
    expect(await within(remove).findByRole("alert")).toHaveTextContent("Material em uso na mesa.")
})
it("não mostra itens de outra seção enquanto a nova carrega", async () => {
    const shares = Promise.withResolvers<Response>()
    fetcher.mockImplementation(async (url: string) => (url.includes("/shares?") ? shares.promise : reply({ items: [item], more: false })))
    render(<Library campaign={{ ...campaign, me: player }} />)
    await screen.findByText("Castelo")
    fireEvent.click(screen.getByText("Compartilhados"))
    await waitFor(() => expect(fetcher.mock.calls.some(([url]) => String(url).includes("/shares?"))).toBe(true))
    expect(screen.queryByText("Castelo")).toBeNull()
    expect(screen.queryByText("Compartilhado pelo mestre")).toBeNull()
    expect(screen.getByRole("status", { name: "Carregando materiais" })).toBeInTheDocument()
    await act(async () => shares.resolve(reply({ items: [{ ...item, id: "s", name: "Mapa do tesouro" }], more: false })))
    expect(await screen.findByText("Mapa do tesouro")).toBeInTheDocument()
    expect(screen.getByText("Compartilhado pelo mestre")).toBeInTheDocument()
})
it("remove da grade só os cards que saíram do filtro", async () => {
    const forest = { ...item, id: "f", name: "Floresta" }
    fetcher.mockImplementation(async (url: string) => reply({ items: url.includes("kind=image") ? [item] : [item, forest], more: false }))
    render(<Library campaign={campaign} />)
    await screen.findByText("Floresta")
    const castle = screen.getByText("Castelo").closest("article")
    fireEvent.click(screen.getByText("Imagens"))
    await waitFor(() => expect(screen.queryByText("Floresta")).toBeNull())
    expect(screen.getByText("Castelo").closest("article")).toBe(castle)
})
it("retoma o mesmo trabalho ao ocultar e reabrir após falha na consulta", async () => {
    let reads = 0
    let finished = false
    fetcher.mockImplementation(async (url: string) => {
        if (url.endsWith("/generator")) return reply({ available: true, references: true })
        if (url.endsWith("/generations")) return reply({ id: "aceita" })
        if (url.endsWith("/generations/aceita")) {
            if (++reads === 1) throw Error("offline")
            return reply({ status: finished ? "failed" : "running" })
        }
        return reply({ items: [] })
    })
    render(<Library campaign={campaign} destination={{ kind: "characters", description: "Lia", target: "person" }} />)
    fireEvent.click(screen.getByText("Gerar com IA"))
    fireEvent.click(await screen.findByRole("button", { name: "Gerar imagem" }))
    await screen.findByText("Consultar progresso novamente")
    fireEvent.click(screen.getByText("Ocultar gerador"))
    expect(screen.queryByRole("button", { name: "Gerar novamente" })).toBeNull()
    fireEvent.click(screen.getByText("Gerar com IA"))
    await screen.findByText("Gerando…")
    const button = screen.getByRole("button", { name: "Gerar novamente" })
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(reads).toBeGreaterThanOrEqual(2)
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith("/generations"))).toHaveLength(1)
    finished = true
    fireEvent(window, new Event("online"))
    await screen.findByText(/Falhou\. Revise/)
})
it.each(["consulta falhou", "POST em andamento"])("retoma pelo seletor de retrato após fechar a janela: %s", async (scenario) => {
    const post = Promise.withResolvers<Response>()
    let reads = 0
    let finished = false
    fetcher.mockImplementation(async (url: string) => {
        if (url.endsWith("/generator")) return reply({ available: true, references: true })
        if (url.endsWith("/generations")) return post.promise
        if (url.endsWith("/generations/retrato")) {
            if (++reads === 1 && scenario === "consulta falhou") throw Error("offline")
            return reply({ status: finished ? "failed" : "running" })
        }
        return reply({ items: [] })
    })
    const to = { kind: "characters" as const, target: scenario, description: "Lia", current: "foto" }
    const own = { ...campaign, me: player }
    const picker = render(<ImageSourcePicker campaign={own} to={to} />)
    fireEvent.click(screen.getByText("Alterar retrato"))
    fireEvent.click(await screen.findByText("Gerar com IA"))
    fireEvent.change(await screen.findByLabelText("Descrição"), { target: { value: "Lia de armadura" } })
    fireEvent.click(screen.getByRole("checkbox", { name: "Retrato atual" }))
    fireEvent.click(screen.getByText("Gerar imagem"))
    if (scenario === "consulta falhou") {
        post.resolve(reply({ id: "retrato" }))
        await screen.findByText("Consultar progresso novamente")
    }
    fireEvent.click(screen.getByText("Cancelar"))
    expect(screen.queryByRole("dialog")).toBeNull()
    if (scenario === "consulta falhou") {
        for (const other of [
            { campaign: { ...own, id: "outra" }, to },
            { campaign, to },
            { campaign: own, to: { ...to, target: "outro" } },
        ]) {
            picker.rerender(<ImageSourcePicker {...other} />)
            fireEvent.click(screen.getByText("Alterar retrato"))
            fireEvent.click(await screen.findByText("Gerar com IA"))
            expect(await screen.findByText("Gerar imagem")).toBeEnabled()
            expect(screen.getByLabelText("Descrição")).toHaveValue("Lia")
            fireEvent.click(screen.getByText("Cancelar"))
        }
        expect(reads).toBe(1)
        picker.rerender(<ImageSourcePicker campaign={own} to={to} />)
    }
    fireEvent.click(screen.getByText("Alterar retrato"))
    if (scenario === "POST em andamento") {
        expect(await screen.findByText("Gerar imagem")).toBeDisabled()
        post.resolve(reply({ id: "retrato" }))
    }
    await screen.findByText("Gerando…")
    expect(screen.getByLabelText("Descrição")).toHaveValue("Lia de armadura")
    expect(screen.getByRole("checkbox", { name: "Retrato atual" })).toBeChecked()
    const button = screen.getByText("Gerar novamente")
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith("/generations"))).toHaveLength(1)
    finished = true
    fireEvent(window, new Event("online"))
    await waitFor(() => expect(button).toBeEnabled())
    fireEvent.click(screen.getByText("Cancelar"))
    fireEvent.click(screen.getByText("Alterar retrato"))
    expect(await screen.findByText("Gerar com IA")).toBeEnabled()
})
it("gera uma vez por confirmação e não aplica a prévia automaticamente", async () => {
    const apply = vi.fn(),
        close = vi.fn()
    render(<Library campaign={campaign} close={close} destination={{ kind: "characters", description: "Lia", target: "person", apply }} />)
    fireEvent.click(screen.getByText("Gerar com IA"))
    const button = await screen.findByText("Gerar imagem")
    fireEvent.click(button)
    fireEvent.click(button)
    await screen.findByText("Usar esta imagem")
    expect(fetcher.mock.calls.filter(([url]) => url.endsWith("/generations"))).toHaveLength(1)
    expect(apply).not.toHaveBeenCalled()
    fireEvent.click(screen.getByText("Cancelar"))
    expect(close).toHaveBeenCalledOnce()
    expect(apply).not.toHaveBeenCalled()
})
it("só prepara o token ao confirmar a troca", async () => {
    const token = vi.fn()
    render(<Library campaign={campaign} destination={{ kind: "token", description: "Peça", token }} />)
    fireEvent.click(await screen.findByText("Castelo"))
    expect(token).not.toHaveBeenCalled()
    fetcher.mockResolvedValueOnce(reply({ id: "token-2" }))
    for (let n = 0; n < 2; n++) fireEvent.keyDown(screen.getByRole("slider"), { key: "PageUp" })
    fireEvent.click(screen.getByText("Posicionar na mesa"))
    await waitFor(() =>
        expect(token).toHaveBeenCalledWith("token-2", "Castelo", expect.stringContaining("/file/file"), expect.objectContaining({ scale: 2 })),
    )
})
it("confirma apenas destinatários marcados", async () => {
    render(<MediaShareDialog campaign={campaign} item={item} changed={vi.fn()} close={vi.fn()} />)
    fireEvent.click(screen.getByText("Selecionar jogadores"))
    fireEvent.click(screen.getByRole("checkbox"))
    fireEvent.click(screen.getByText("Confirmar e apresentar"))
    await waitFor(() => expect(fetcher).toHaveBeenCalledOnce())
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ title: "Castelo", recipients: ["a"] })
})
it("revoga o acesso só depois de confirmar no diálogo, com a falha dentro dele", async () => {
    const native = vi.fn(),
        close = vi.fn()
    vi.stubGlobal("confirm", native)
    render(<MediaShareDialog campaign={campaign} item={{ ...item, shareId: "s", recipients: ["a"] }} changed={vi.fn()} close={close} />)
    fireEvent.click(screen.getByText("Revogar de todos"))
    expect(fetcher).not.toHaveBeenCalled()
    const dialog = within(screen.getByRole("alertdialog"))
    fetcher.mockRejectedValueOnce(new Error("Sem conexão."))
    fireEvent.click(dialog.getByRole("button", { name: "Revogar" }))
    expect(await dialog.findByRole("alert")).toHaveTextContent("Sem conexão.")
    expect(close).not.toHaveBeenCalled()
    fireEvent.click(dialog.getByRole("button", { name: "Revogar" }))
    await waitFor(() => expect(close).toHaveBeenCalledOnce())
    expect(fetcher.mock.calls.every(([, init]) => init.method === "DELETE")).toBe(true)
    expect(native).not.toHaveBeenCalled()
})
it("deduplica entrega dirigida, ignora abertura por aviso e fecha ao revogar inclusive minimizada", async () => {
    const room = {} as TableSession
    render(<WindowProvider><MediaWindow room={room} presence={null} campaign={{ ...campaign, me: player }} /></WindowProvider>)
    const restore = () => screen.queryByRole("button", { name: /^Restaurar janela Castelo/ })
    const emit = (revoked: boolean) =>
        window.dispatchEvent(new CustomEvent("campaign-media", { detail: { campaignId: "c", shareId: "share", revoked, shared: !revoked } }))
    act(() => {
        emit(false)
    })
    expect(fetcher).not.toHaveBeenCalled()
    act(() => room.media!(presentation))
    await screen.findByText("Carta secreta")
    fireEvent.click(screen.getByText("+"))
    act(() => room.media!(presentation))
    expect(screen.getAllByText("Carta secreta")).toHaveLength(1)
    fireEvent.click(document.querySelector("svg.lucide-minus")!.closest("button")!)
    await waitFor(() => expect(restore()).toBeVisible())
    act(() => {
        emit(true)
    })
    expect(screen.queryByText("Carta secreta")).toBeNull()
    await waitFor(() => expect(restore()).toBeNull())
    act(() => room.media!(presentation))
    expect(screen.queryByText(/Ajustar à janela/)).toBeNull()
})
