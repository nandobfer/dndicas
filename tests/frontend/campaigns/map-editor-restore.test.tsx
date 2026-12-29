/** @vitest-environment happy-dom */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import MapEditorWindow from "@/features/campaigns/components/maps/MapEditorWindow"
import { MapEngine } from "@/features/campaigns/engine/map"
import { classicCore } from "@/features/campaigns/engine/classic"
import { MapEngineContext } from "@/features/campaigns/hooks/useTableEngine"
import { drawMap, type MapSource } from "@/features/campaigns/maps/map-source"
import type { Frame } from "@/features/campaigns/maps/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { WindowProvider } from "@/core/context/window-context"
import { EngineRuntime } from "@/features/vtt-engine/runtime"

const drawImage = vi.hoisted(() => vi.fn())
vi.mock("@/features/campaigns/maps/renderer", async (original) => ({
    ...(await original<object>()),
    createRenderer: () => {
        let source: MapSource
        return {
            load: (next: MapSource) => void (source = next),
            rest: vi.fn(),
            reset: vi.fn(),
            interrupt: vi.fn(),
            destroy: vi.fn(),
            register: () => () => {},
            draw: (frame: Frame) => drawMap({ drawImage } as unknown as CanvasRenderingContext2D, source, frame),
        }
    },
}))

const map = { id: "a", name: "Ilha", status: "active" as const, width: 500, height: 500, revision: 1, version: 1, versionId: "v1", image: "/img", thumbnail: "/thumb", updatedAt: "", grid: initialGrid, calibrated: true }
let width: number, observers: Set<() => void>, reads: { img: HTMLImageElement; done: () => void }[]
/** Muda a área da janela, como minimizar e restaurar fazem. */
const resize = (next: number) => act(() => ((width = next), observers.forEach((notify) => notify())))

beforeEach(() => {
    width = 800
    observers = new Set()
    reads = []
    drawImage.mockClear()
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(() => width)
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(() => width && 600)
    vi.stubGlobal(
        "ResizeObserver",
        class {
            constructor(private readonly notify: () => void) {}
            observe() {
                observers.add(this.notify)
            }
            unobserve() {}
            disconnect() {
                observers.delete(this.notify)
            }
        },
    )
    vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(function (this: HTMLImageElement) {
        return new Promise<void>((done) => reads.push({ img: this, done }))
    })
})
afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})
function open() {
    const maps = new MapEngine(new EngineRuntime({ classic: classicCore, load: () => new Promise(() => {}), preference: () => "classic" })),
        save = vi.fn(async () => map)
    render(
        <WindowProvider>
            <MapEngineContext.Provider value={maps}>
                <MapEditorWindow map={map} save={save} reload={vi.fn()} close={vi.fn()} paused={false} busy={false} view={false} />
            </MapEngineContext.Provider>
        </WindowProvider>,
    )
    return { maps, save }
}
/** Conclui a leitura mais recente e devolve a imagem dela. O React pode montar duas vezes, e as anteriores já foram canceladas. */
const finish = () => act(async () => reads.at(-1)!.done())
const button = () => screen.getByRole<HTMLButtonElement>("button", { name: "Salvar" })

it("mapa pequeno restaurado depois da falta de memória: desenha sozinho, e só salva com o original lido", async () => {
    const { maps, save } = open()
    await finish()
    await waitFor(() => expect(drawImage).toHaveBeenCalled())
    fireEvent.change(screen.getByDisplayValue("Ilha"), { target: { value: "Ilha Nova" } })
    expect(button().disabled).toBe(false)

    const before = reads.length
    resize(0)
    act(() => maps.resources.strain("context"))
    expect(button().disabled).toBe(true)
    resize(800)
    await waitFor(() => expect(reads).toHaveLength(before + 1))
    // O quadro da restauração já passou, sem imagem.
    await act(() => new Promise<void>((next) => requestAnimationFrame(() => next())))
    drawImage.mockClear()
    expect(button().disabled).toBe(true)
    fireEvent.keyDown(screen.getByLabelText("Mapa"), { key: "s", ctrlKey: true })
    expect(save).not.toHaveBeenCalled()

    await finish()
    await waitFor(() => expect(drawImage).toHaveBeenCalledWith(reads.at(-1)!.img, 0, 0, 500, 500))
    expect(reads).toHaveLength(before + 1)
    expect(button().disabled).toBe(false)
    fireEvent.click(button())
    await waitFor(() => expect(save).toHaveBeenCalledOnce())
    maps.resources.budget.reset()
})
it("minimizado antes de abrir: a leitura é cancelada, e o mapa abre ao restaurar", async () => {
    const { maps } = open()
    const before = reads.length
    resize(0)
    act(() => maps.resources.strain("context"))
    await finish()
    expect(maps.resources.usage.snapshot().estimated).toBe(0)
    expect(screen.getByText("Carregando mapa…")).toBeTruthy()
    resize(800)
    expect(reads).toHaveLength(before + 1)
    await finish()
    await waitFor(() => expect(drawImage).toHaveBeenCalledWith(reads.at(-1)!.img, 0, 0, 500, 500))
    expect(screen.queryByText("Carregando mapa…")).toBeNull()
    maps.resources.budget.reset()
})
