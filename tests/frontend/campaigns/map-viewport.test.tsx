/** @vitest-environment happy-dom */
import { act, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { MapViewport, type Control } from "@/features/campaigns/components/maps/MapViewport"
import type { TableEngine } from "@/features/campaigns/engine/measurement"
import type { MapEngine } from "@/features/campaigns/engine/map"
import { MapEngineContext, MeasureEngineContext } from "@/features/campaigns/hooks/useTableEngine"
import type { ProgressiveSource } from "@/features/campaigns/maps/map-source"
import type { MapState } from "@/features/campaigns/maps/progressive-loader"
import type { Tool } from "@/features/campaigns/maps/renderer"
import { initialGrid } from "@/features/campaigns/maps/schema"
import type { Preview } from "@/features/campaigns/scenes/schema"

const m = vi.hoisted(() => ({ attach: vi.fn() }))
vi.mock("@/features/campaigns/maps/interaction", () => ({ attachMap: m.attach }))

type Opened = { file: { image: string; thumbnail?: string; retain?: string }; origin: string; go: (state: MapState) => void; retry: ReturnType<typeof vi.fn>; destroy: ReturnType<typeof vi.fn> }
let opened: Opened[], controls: { update: () => void; destroy: ReturnType<typeof vi.fn>; invalidate: () => void }[]
const surface = { resize: vi.fn(), shown: vi.fn(), release: vi.fn() },
    resources = { strain: vi.fn(), sample: vi.fn() }
const maps = {
    resources,
    open(file: Opened["file"], origin: string, report: (state: MapState, source: ProgressiveSource) => void, _: () => void, __: () => boolean, empty: () => boolean) {
        const source = {} as ProgressiveSource,
            entry: Opened = { file, origin, go: (state) => act(() => report(state, source)), retry: vi.fn(), destroy: vi.fn() }
        Object.assign(entry, { track: () => surface, empty })
        opened.push(entry)
        report("loading", source)
        return entry
    },
} as unknown as MapEngine
beforeEach(() => {
    opened = []
    controls = []
    m.attach.mockReset().mockImplementation(() => {
        const control = { update: vi.fn(), destroy: vi.fn(), invalidate: vi.fn(), onDraw: vi.fn() }
        controls.push(control)
        return control
    })
})
afterEach(() => vi.restoreAllMocks())

const ready = vi.fn(),
    whole = vi.fn(),
    onControl = vi.fn(),
    change = vi.fn()
const refs = { control: { current: null as Control | null }, camera: { current: null }, zoom: { current: null }, coords: { current: null } }
const map = { width: 4000, height: 3000, image: "/mapa", thumbnail: "/mini", grid: initialGrid } as Preview
const view = (patch: Partial<Preview> = {}, tool: Tool = "move") => (
    <MapEngineContext.Provider value={maps}>
        <MapViewport map={{ ...map, ...patch }} tool={tool} grid={initialGrid} change={change} {...refs} ready={ready} whole={whole} onControl={onControl} />
    </MapEngineContext.Provider>
)
const busy = () => screen.getByLabelText("Mapa").getAttribute("aria-busy")
beforeEach(() => vi.clearAllMocks())

it.each([
    ["move", null],
    ["select", null],
    ["align", /Laranja: origem/],
    ["snap", /Segure Shift/],
] as const)("mostra dica no mapa só quando ela é própria da ferramenta: %s", (tool, hint) => {
    render(view({}, tool))
    opened[0].go("ready")
    expect(ready).toHaveBeenCalledWith(true)
    expect(screen.queryByText(/Roda: zoom|Espaço \+ arrastar/)).toBeNull()
    if (hint) expect(screen.getByText(hint)).toBeTruthy()
    else expect(screen.queryByText(/Laranja|Shift/)).toBeNull()
})
it("a prévia já libera o mapa, e o refinamento não refaz o controle nem confirma a imagem antes da hora", () => {
    render(view())
    expect(opened[0]).toMatchObject({ file: { image: "/mapa", thumbnail: "/mini" }, origin: "preparation" })
    expect(screen.getByText("Carregando mapa…")).toBeTruthy()
    expect(busy()).toBe("true")

    opened[0].go("preview")
    expect(busy()).toBe("false")
    expect(ready.mock.calls).toEqual([[true]])
    expect(whole).toHaveBeenLastCalledWith(false)
    expect(screen.getByRole("status").textContent).toBe("Refinando mapa…")
    expect(onControl).toHaveBeenCalledWith(controls[0])

    opened[0].go("refining")
    expect(whole).toHaveBeenLastCalledWith(true)
    opened[0].go("ready")
    expect(screen.queryByRole("status")).toBeNull()
    expect(m.attach).toHaveBeenCalledOnce()
    expect(ready).toHaveBeenCalledOnce()
    expect(controls[0].destroy).not.toHaveBeenCalled()
})
it("com a qualidade reduzida, o mapa continua em uso e tentar de novo não o desmonta", () => {
    render(view())
    opened[0].go("preview")
    opened[0].go("degraded")
    expect(whole).toHaveBeenLastCalledWith(false)
    expect(screen.getByRole("status").textContent).toContain("O mapa está em qualidade reduzida.")
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }))
    expect(opened[0].retry).toHaveBeenCalledOnce()
    act(() => void window.dispatchEvent(new Event("online")))
    expect(opened[0].retry).toHaveBeenCalledTimes(2)
    expect(opened).toHaveLength(1)
    expect(controls[0].destroy).not.toHaveBeenCalled()
})
it("falha completa avisa e abre de novo ao tentar", () => {
    render(view())
    opened[0].go("failed")
    expect(screen.getByRole("alert").textContent).toContain("Não foi possível abrir o mapa.")
    expect(ready).toHaveBeenLastCalledWith(false)
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }))
    expect(opened[0].destroy).toHaveBeenCalledOnce()
    opened[1].go("ready")
    expect(screen.queryByRole("alert")).toBeNull()
    expect(ready).toHaveBeenLastCalledWith(true)
})
it("trocar de mapa encerra a abertura e o controle anteriores antes de abrir o novo", () => {
    const ui = render(view())
    opened[0].go("preview")
    ui.rerender(view({ image: "/outro", thumbnail: undefined }))
    expect(opened[0].destroy).toHaveBeenCalledOnce()
    expect(controls[0].destroy).toHaveBeenCalledOnce()
    expect(onControl).toHaveBeenLastCalledWith(null)
    expect(screen.getByText("Carregando mapa…")).toBeTruthy()
    ui.unmount()
    expect(opened[1].destroy).toHaveBeenCalledOnce()
})

it("o Canvas perdido denuncia falta de memória, e cada quadro atualiza o que ele ocupa", () => {
    render(view())
    opened[0].go("ready")
    const availability = m.attach.mock.calls[0][8] as (available: boolean) => void,
        drawn = (controls[0] as unknown as { onDraw: ReturnType<typeof vi.fn> }).onDraw.mock.calls[0][0] as () => void
    act(() => availability(true))
    expect(resources.strain).not.toHaveBeenCalled()
    act(() => availability(false))
    expect(resources.strain).toHaveBeenCalledExactlyOnceWith("context")
    drawn()
    expect(surface.resize).toHaveBeenCalledWith(expect.any(Number))
    expect(resources.sample).toHaveBeenCalledOnce()
})
it("sob falta de memória, só o mapa fora da tela esvazia o Canvas, sem refazer o controle", () => {
    render(view())
    const { empty } = opened[0] as unknown as { empty: () => boolean },
        area = screen.getByLabelText("Mapa")
    // Ainda sem controle, vale a área do Canvas: à vista, a leitura segue.
    Object.defineProperties(area, { clientWidth: { configurable: true, value: 800 }, clientHeight: { configurable: true, value: 600 } })
    expect(empty()).toBe(false)
    Object.defineProperty(area, "clientWidth", { configurable: true, value: 0 })
    expect(empty()).toBe(true)
    opened[0].go("ready")
    const rest = vi.fn(() => false)
    Object.assign(controls[0], { rest })
    expect(empty()).toBe(false)
    expect(surface.resize).not.toHaveBeenCalled()
    rest.mockReturnValue(true)
    expect(empty()).toBe(true)
    expect(surface.resize).toHaveBeenCalledExactlyOnceWith(0)
    // Na volta, a imagem é lida de novo no mesmo mapa.
    opened[0].go("loading")
    expect(whole).toHaveBeenLastCalledWith(false)
    opened[0].go("ready")
    expect(whole).toHaveBeenLastCalledWith(true)
    expect(m.attach).toHaveBeenCalledOnce()
    expect(controls[0].destroy).not.toHaveBeenCalled()
})

it("só a mesa publicada aproveita o quadro anterior: a Preparação desenha tudo", () => {
    const compose = {},
        within = (cover: boolean) => (
            <MeasureEngineContext.Provider value={{ compose } as TableEngine}>
                <MapEngineContext.Provider value={maps}>
                    <MapViewport map={map} tool="move" grid={initialGrid} change={change} {...refs} ready={ready} whole={whole} onControl={onControl} cover={cover} />
                </MapEngineContext.Provider>
            </MeasureEngineContext.Provider>
        ),
        given = () => (m.attach.mock.lastCall![9] as { compose?: object }).compose
    const table = render(within(true))
    opened[0].go("ready")
    expect(given()).toBe(compose)
    table.unmount()
    render(within(false))
    opened[1].go("ready")
    expect(given()).toBeUndefined()
})

it("erro repetido no desenho mostra a falha, com nova tentativa, sem contar como falta de memória", () => {
    render(view())
    opened[0].go("ready")
    const availability = m.attach.mock.calls[0][8] as (available: boolean, reason?: "draw") => void
    act(() => availability(false, "draw"))
    expect(resources.strain).not.toHaveBeenCalled()
    expect(ready).toHaveBeenLastCalledWith(false)
    fireEvent.click(screen.getByRole("button", { name: /Tentar novamente/ }))
    expect(opened).toHaveLength(2)
})

it.each([["uma camada em erro", "draw"], ["o Canvas perdido", undefined]] as const)("com %s, a chegada do original não esconde a falha; só o desenho a encerra", (_, reason) => {
    render(view())
    opened[0].go("preview")
    const availability = m.attach.mock.calls[0][8] as (available: boolean, reason?: "draw") => void
    act(() => availability(false, reason))
    for (const state of ["refining", "ready"] as const) {
        opened[0].go(state)
        expect(screen.getByRole("alert")).toBeTruthy()
        expect(screen.queryByRole("status")).toBeNull()
        expect(whole).toHaveBeenLastCalledWith(false)
        expect(ready).toHaveBeenLastCalledWith(false)
    }
    act(() => availability(true))
    expect(screen.queryByRole("alert")).toBeNull()
    expect(whole).toHaveBeenLastCalledWith(true)
    expect(ready).toHaveBeenLastCalledWith(true)
})
it("tentar de novo depois da falha no desenho começa sem o aviso da abertura anterior", () => {
    render(view())
    opened[0].go("preview")
    const availability = m.attach.mock.calls[0][8] as (available: boolean, reason?: "draw") => void
    act(() => availability(false, "draw"))
    opened[0].go("refining")
    fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }))
    opened[1].go("ready")
    expect(screen.queryByRole("alert")).toBeNull()
    expect(whole).toHaveBeenLastCalledWith(true)
})
