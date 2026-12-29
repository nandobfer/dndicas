/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import { SceneViewport } from "@/features/campaigns/components/maps/SceneViewport"
import { TableMapVideo } from "@/features/campaigns/components/maps/MapVideoControls"
import { useHeaderAlerts } from "@/features/campaigns/table/header-alerts"
import type { MapVideoState } from "@/features/campaigns/hooks/useMapPlayback"
import type { Preview } from "@/features/campaigns/scenes/schema"

const control = vi.hoisted(() => ({ zoom: vi.fn(), fit: vi.fn() }))
vi.mock("@/features/campaigns/components/maps/MapViewport", () => ({
    MapViewport: ({ control: ref }: { control: { current: unknown } }) => {
        ref.current = control
        return <canvas aria-label="Mapa" />
    },
}))
const map = { image: "/m", grid: {} } as unknown as Preview
const zoom = ["Aproximar", "Restaurar zoom", "Afastar", "Ajustar à tela"]
let slot: HTMLElement
beforeEach(() => {
    slot = document.createElement("div")
    slot.id = "campaign-map-controls"
    document.body.append(slot)
})
afterEach(() => {
    slot.remove()
    vi.clearAllMocks()
})

it("na mesa não há barra de zoom, nem uma área vazia no lugar dela", () => {
    const { container } = render(<SceneViewport map={map} cover extra={<button>Extra</button>} />)
    expect(screen.getByLabelText("Mapa")).toBeTruthy()
    expect(screen.queryAllByRole("button")).toEqual([])
    expect(container.firstElementChild!.children).toHaveLength(1)
})
it("fora da mesa a barra continua completa", () => {
    render(<SceneViewport map={map} extra={<button>Extra</button>} />)
    for (const name of zoom) fireEvent.click(screen.getByRole("button", { name }))
    expect(control.zoom.mock.calls).toEqual([[1.25], [0], [0.8]])
    expect(control.fit).toHaveBeenCalledOnce()
    expect(screen.getByRole("button", { name: "Extra" })).toBeTruthy()
})
it("Mapa em vídeo fica no cabeçalho da mesa, e a falha aparece no ícone dele", async () => {
    const playback = (status: string, still = false) =>
        ({ state: undefined, still, forced: false, status, set: vi.fn(), retry: vi.fn(), command: vi.fn(), busy: false }) as unknown as MapVideoState
    const Alerts = () => <output>{useHeaderAlerts().map(({ text }) => text).join()}</output>
    const view = (state: MapVideoState) => (
        <>
            <Alerts />
            <TableMapVideo playback={state} commands />
        </>
    )
    const { rerender, unmount } = render(view(playback("ready")))
    expect(slot).toContainElement(screen.getByRole("button", { name: "Mapa em vídeo" }))
    expect(screen.getByRole("status").textContent).toBe("")
    rerender(view(playback("failed")))
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("não abriu neste aparelho"))
    // Quem escolheu a imagem estática não está esperando o vídeo.
    rerender(view(playback("failed", true)))
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe(""))
    unmount()
    expect(slot.childElementCount).toBe(0)
})
