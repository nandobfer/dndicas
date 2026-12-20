/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { act, fireEvent, screen, waitFor, render, cleanup } from "@testing-library/react"
import type { Campaign, CampaignMember } from "@/features/campaigns/types"
import Library from "@/features/campaigns/components/media/CampaignMediaLibrary"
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
        if (url.endsWith("/generator")) return reply({ available: true, remaining: 2, references: true })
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
    expect(screen.getByText("Castelo")).toBeVisible()
})
it("retoma o mesmo trabalho ao ocultar e reabrir após falha na consulta", async () => {
    let reads = 0
    fetcher.mockImplementation(async (url: string) => {
        if (url.endsWith("/generator")) return reply({ available: true, remaining: 2, references: true })
        if (url.endsWith("/generations")) return reply({ id: "aceita" })
        if (url.endsWith("/generations/aceita")) {
            if (++reads === 1) throw Error("offline")
            return reply({ status: "running" })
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
    fireEvent.change(screen.getByRole("slider"), { target: { value: "2" } })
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
it("deduplica entrega dirigida, ignora abertura por aviso e fecha ao revogar inclusive minimizada", async () => {
    const room = {} as TableSession
    render(<MediaWindow room={room} presence={null} campaign={{ ...campaign, me: player }} />)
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
    expect(screen.getByText(/Restaurar · Castelo/)).toBeVisible()
    act(() => {
        emit(true)
    })
    expect(screen.queryByText("Carta secreta")).toBeNull()
    expect(screen.queryByText(/Restaurar · Castelo/)).toBeNull()
    act(() => room.media!(presentation))
    expect(screen.queryByText(/Ajustar à janela/)).toBeNull()
})
