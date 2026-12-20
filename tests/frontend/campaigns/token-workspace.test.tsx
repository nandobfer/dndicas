/** @vitest-environment happy-dom */
import { useLayoutEffect, type RefObject } from "react"
import { readFileSync } from 'node:fs'
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { it, expect, vi } from "vitest"
import { SceneEditorWindow } from "@/features/campaigns/components/scenes/SceneEditorWindow"
import CampaignTable from "@/features/campaigns/components/table/CampaignTable"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { newToken } from "@/features/campaigns/tokens/schema"
import type { Campaign } from "@/features/campaigns/types"

const campaign = { id: "c", me: { id: "m", role: "owner", userId: "u" }, members: [] } as unknown as Campaign
const scene = {
    id: "s",
    name: "Torre",
    revision: 2,
    width: 600,
    height: 400,
    mapId: "a",
    mapName: "Planta",
    mapVersion: 1,
    mapVersionId: "v1",
    grid: initialGrid,
    thumbnail: "/thumb",
    image: "/map",
    imageRevision: 1,
}
const table = { version: 2, activeScene: scene }
const get = vi.hoisted(() => vi.fn())
const post = vi.hoisted(() => vi.fn())
vi.mock("@/lib/api", () => ({ api: { get, post }, unwrapApi: (x: unknown) => x }))
vi.mock("@/features/campaigns/hooks/usePreparation", () => ({ usePreparation: () => ({ rows: [], query: {} }) }))
vi.mock("@/features/campaigns/hooks/useCampaignTable", () => ({ denied: () => false, useCampaignResource: () => ({ data: table }) }))
vi.mock("@/features/campaigns/hooks/useCampaignMaps", () => ({ useCampaignMaps: () => ({ q: "", list: { data: { items: [] } } }) }))
vi.mock("@/features/campaigns/components/preparation/CampaignPreparation", () => ({ CampaignPreparation: () => null }))
vi.mock("@/features/campaigns/hooks/useTokenRealtime", () => ({ useTokenRealtime: () => ({ frames: [] }) }))
vi.mock("@/features/campaigns/hooks/useTokenInteraction", () => ({ useTokenInteraction: vi.fn() }))
const cameras: RefObject<unknown>[] = []
vi.mock("@/features/campaigns/components/maps/MapViewport", () => ({
    MapViewport: ({ camera, onControl, map }: { camera: RefObject<unknown>; onControl: (c: object) => void; map: typeof scene }) => {
        useLayoutEffect(() => {
            cameras.push(camera)
            onControl({ toScreen: () => ({ x: 10, y: 10 }), focus: vi.fn(), cancel: vi.fn(), invalidate: vi.fn() })
        }, [camera, onControl])
        return <canvas aria-label={map.image} />
    },
}))
const board = (version: number) => ({ data: { version, revision: version, items: [], conflicts: [] } })
it("preserva o campo local ao sincronizar a grade e oculta o portal ao minimizar a preparação", async () => {
    const client = new QueryClient()
    const pet = { ...newToken({ kind: "npc", name: "Lobo", npcId: "n" }, "a", 1, { x: 0, y: 0 }, 1), canFrame: true, image: "/pet" }
    get.mockResolvedValue({ data: { ...board(3).data, items: [pet] } })
    const remote = { ...scene, revision: 3, mapVersionId: "v2", image: "/novo", grid: { ...initialGrid, size: 90 } }
    render(
        <QueryClientProvider client={client}>
            <SceneEditorWindow
                campaign={campaign}
                initial={scene}
                close={vi.fn()}
                save={vi.fn()}
                locked={false}
                busy={false}
                maps={vi.fn()}
                reload={async () => remote}
                visible
            />
        </QueryClientProvider>,
    )
    fireEvent.change(screen.getByLabelText("Nome da cena"), { target: { value: "Local" } })
    fireEvent.click(await screen.findByText(/Cena alterada/))
    expect(screen.getByLabelText("Camadas")).toHaveProperty("disabled", true)
    fireEvent.click(await screen.findByText(/Usar revisão atual/))
    await waitFor(() => expect(screen.getByLabelText("Camadas")).toHaveProperty("disabled", false))
    expect(screen.getByLabelText("/novo")).toBeTruthy()
    expect(screen.getByDisplayValue("Local")).toBeTruthy()
    fireEvent.click(screen.getByLabelText("Camadas"))
    expect(screen.getByText("Decoração")).toBeTruthy()
    const style = document.createElement('style')
    const css = readFileSync('src/app/globals.css', 'utf8')
    style.textContent = `:root { --safe-left: 44px; --safe-right: 8px; } ${css.match(/\.safe-window-layer\s*\{[^}]+\}/)?.[0]}`
    document.head.append(style)
    try {
        for (const title of ['Preparando: Local', 'Decoração']) {
            const portal = screen.getByText(title).closest('[data-glass-window]')!.closest('.fixed')!
            expect(getComputedStyle(portal).left).toBe('44px')
            expect(getComputedStyle(portal).right).toBe('8px')
        }
    } finally { style.remove() }
    fireEvent.click(screen.getByText("Preparando: Local").closest("[data-glass-window]")!.querySelector("button:has(.lucide-minus)")!)
    expect(screen.getByText("Decoração").closest("[hidden][inert]")).toBeTruthy()
    fireEvent.click(screen.getByText(/Restaurar · Preparando/))
    expect(screen.getByText("Decoração").closest("[hidden]")).toBeNull()
    fireEvent.click(screen.getByText("Lobo"))
    fireEvent.click(screen.getByText("Propriedades"))
    fireEvent.change(screen.getByDisplayValue("Lobo"), { target: { value: "Lobo cinza" } })
    fireEvent.change(screen.getByRole("slider"), { target: { value: "2" } })
    fireEvent.click(screen.getByText("Preparando: Local").closest("[data-glass-window]")!.querySelector("button:has(.lucide-minus)")!)
    expect(screen.getByDisplayValue("Lobo cinza").closest("fieldset:disabled")).toBeTruthy()
    expect(screen.queryByRole("slider")).toBeNull()
    fireEvent.click(screen.getByText(/Restaurar · Preparando/))
    expect(screen.getByDisplayValue("Lobo cinza").closest("[hidden]")).toBeNull()
    expect(screen.getByRole("slider")).toHaveProperty("value", "2")
})
it("guarda o GIF enviado com a preparação minimizada até o mestre pedir para posicionar", async () => {
    get.mockResolvedValue(board(2))
    let finish!: (value: unknown) => void
    post.mockImplementationOnce(
        () =>
            new Promise((resolve) => {
                finish = resolve
            }),
    )
    render(
        <QueryClientProvider client={new QueryClient()}>
            <SceneEditorWindow
                campaign={campaign}
                initial={scene}
                close={vi.fn()}
                save={vi.fn()}
                locked={false}
                busy={false}
                maps={vi.fn()}
                reload={async () => scene}
                visible
            />
        </QueryClientProvider>,
    )
    await waitFor(() => expect(screen.getByLabelText("Adicionar token")).toHaveProperty("disabled", false))
    fireEvent.click(screen.getByLabelText("Adicionar token"))
    fireEvent.click(screen.getByText("Imagem"))
    const input = screen.getByLabelText(/PNG, JPEG/)
    Object.defineProperty(input, "files", { value: [new File(["gif"], "lobo.gif", { type: "image/gif" })] })
    fireEvent.change(input)
    expect(screen.getByText("Enviando…")).toBeTruthy()
    fireEvent.click(screen.getByText("Preparando: Torre").closest("[data-glass-window]")!.querySelector("button:has(.lucide-minus)")!)
    await act(async () => finish({ data: { id: "gif" } }))
    expect(screen.getByText("Posicionar lobo.gif").closest("[hidden]")).toBeTruthy()
    fireEvent.click(screen.getByText(/Restaurar · Preparando/))
    expect(screen.queryByText(/lobo.gif · Cancelar/)).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Posicionar lobo.gif" }))
    expect(screen.getByText(/lobo.gif · Cancelar/)).toBeTruthy()
})
it("a mesa ocupa a área útil sem reservar espaço para o cabeçalho do site", () => {
    get.mockResolvedValue(board(2))
    render(
        <QueryClientProvider client={new QueryClient()}>
            <CampaignTable campaign={campaign} paused={false} presence={null} />
        </QueryClientProvider>,
    )
    const table = screen.getByRole("link", { name: "Voltar ao lobby" }).closest("section")!
    expect(table).toHaveClass("h-[calc(var(--safe-height)_-_2rem_-_var(--view-as-banner-height,0px)_-_var(--legal-notice-height,0px))]")
    expect(table).toHaveClass("lg:h-[calc(var(--safe-height)_-_3rem_-_var(--view-as-banner-height,0px)_-_var(--legal-notice-height,0px))]")
})
it("reinicia a sessão de gestos conservando a câmera apenas na mesma imagem", () => {
    get.mockResolvedValue(board(2))
    const client = new QueryClient()
    const view = () => (
        <QueryClientProvider client={client}>
            <CampaignTable campaign={campaign} paused={false} presence={undefined as never} />
        </QueryClientProvider>
    )
    const { rerender } = render(view())
    const first = cameras.at(-1)!
    first.current = { x: 12, y: 100, zoom: 3 }
    const count = cameras.length
    table.version++
    rerender(view())
    expect(cameras.length).toBeGreaterThan(count)
    expect(cameras.at(-1)?.current).toEqual(first.current)
    table.activeScene = { ...scene, imageRevision: 2 }
    rerender(view())
    expect(cameras.at(-1)?.current).toBeNull()
})
