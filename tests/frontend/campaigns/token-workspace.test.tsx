/** @vitest-environment happy-dom */
import { useLayoutEffect, type RefObject } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { it, expect, vi } from "vitest"
import { SceneEditorWindow } from "@/features/campaigns/components/scenes/SceneEditorWindow"
import CampaignTable from "@/features/campaigns/components/table/CampaignTable"
import { initialGrid } from "@/features/campaigns/maps/schema"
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
vi.mock("@/lib/api", () => ({ api: { get }, unwrapApi: (x: unknown) => x }))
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
            onControl({})
        }, [camera, onControl])
        return <canvas aria-label={map.image} />
    },
}))
const board = (version: number) => ({ data: { version, revision: version, items: [], conflicts: [] } })
it("preserva o campo local ao sincronizar a grade e oculta o portal ao minimizar a preparação", async () => {
    const client = new QueryClient()
    get.mockResolvedValue(board(3))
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
    fireEvent.click(screen.getByText("Preparando: Local").closest("[data-glass-window]")!.querySelector("button:has(.lucide-minus)")!)
    expect(screen.queryByText("Decoração")).toBeNull()
    fireEvent.click(screen.getByText(/Restaurar · Preparando/))
    expect(screen.getByText("Decoração")).toBeTruthy()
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
