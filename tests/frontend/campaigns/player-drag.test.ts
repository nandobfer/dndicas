/** @vitest-environment happy-dom */
import { createElement, type ReactNode } from "react"
import { act, renderHook } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import * as drawingRenderer from "@/features/campaigns/drawings/renderer"
import { newShape } from "@/features/campaigns/drawings/geometry"
import type { Drawing } from "@/features/campaigns/drawings/schema"
import { useTableToolCanvas, useTableTools } from "@/features/campaigns/hooks/useTableTools"
import { useTokenInteraction } from "@/features/campaigns/hooks/useTokenInteraction"
import type { Description } from "@/features/campaigns/maps/invalidation"
import type { Frame } from "@/features/campaigns/maps/renderer"
import { TableContext, TableSession } from "@/features/campaigns/table/realtime/session"
import type { Actions } from "@/features/campaigns/tokens/interaction"
import * as interaction from "@/features/campaigns/tools/interaction"
import * as renderer from "@/features/campaigns/tokens/renderer"
import { newToken, type Board, type View } from "@/features/campaigns/tokens/schema"
import type { Campaign } from "@/features/campaigns/types"
import { fragments } from "@/features/campaigns/vision/reconciliation"
import { mountVision } from "@/features/campaigns/vision/renderer"
import type { Glimpse, SceneSource, Wall } from "@/features/campaigns/vision/scene"
import { daylight } from "@/features/campaigns/vision/schema"
import { grid, size } from "../../backend/campaigns/light-scenes"
vi.mock("@/lib/api", () => ({ api: {} }))
vi.mock("@/features/campaigns/tokens/renderer", { spy: true })
vi.mock("@/features/campaigns/drawings/renderer", { spy: true })
vi.mock("@/features/campaigns/tools/interaction", { spy: true })

const token = (id: string, x: number, patch: Partial<View> = {}): View => ({
    ...newToken({ kind: "npc", name: id, npcId: "n" }, id, 1, { x, y: 100 }, 1),
    color: "#ffffff",
    canMove: false,
    canFrame: false,
    ...patch,
})
const hero = (patch: Partial<View> = {}) => token("hero", 100, { kind: "character", canMove: true, order: 5, ...patch } as Partial<View>)
/** O herói enxerga 50 pixels ao redor, no escuro e sem nenhuma luz. */
const eye: SceneSource = { key: "k-hero", id: "hero", position: { x: 100, y: 100 }, rotation: 0, sight: { range: 40, dark: 5, angle: 360, direction: 0 } }
const drawing = (id: string): Drawing => ({
    id,
    revision: 1,
    author: "x",
    shape: newShape("line", [
        { x: 300, y: 100 },
        { x: 320, y: 100 },
    ])!,
})
const viewport = { camera: { x: 0, y: 0, zoom: 1 }, view: size, map: size, grid } as Frame
const blank = () =>
    new Proxy({} as Record<string, unknown>, {
        get: (state, key: string) => (key in state ? state[key] : () => ({ width: 1 })),
    }) as unknown as CanvasRenderingContext2D
type Describer = (frame: Frame) => Description
type Layer = (ctx: CanvasRenderingContext2D, frame: Frame) => void

function table(items: View[], sources: SceneSource[] = [eye], walls: Wall[] = []) {
    const layers = new Map<string, Set<Layer>>(),
        tools: Tool[] = [],
        client = new QueryClient(),
        campaign = { id: "c", me: { id: "j", userId: "u", role: "player" }, members: [] } as unknown as Campaign,
        room = new TableSession(campaign, "s", 1, client, vi.fn()),
        map = document.createElement("img"),
        element = document.createElement("canvas"),
        invalidate = vi.fn(),
        describers: [string, Describer][] = []
    room.ready = true
    const receive = (m: object) => room.receive(m as Parameters<TableSession["receive"]>[0])
    const board: Board = {
        version: 1,
        revision: 1,
        conflicts: [],
        items,
        vision: { shared: false, empty: false, walls, scene: { ambient: { ...daylight, level: "dark" }, sources } },
    }
    const control = {
        element: () => element,
        addTool: (tool: Tool) => {
            tools.push(tool)
            return () => {}
        },
        register: (slot: string, draw: Layer, describe?: Describer) => {
            if (describe) describers.push([slot, describe])
            const set = layers.get(slot) ?? new Set<Layer>()
            layers.set(slot, set.add(draw))
            return () => set.delete(draw)
        },
        camera: () => viewport.camera,
        toWorldClient: (x: number, y: number) => ({ x, y }),
        invalidate,
        cancel: vi.fn(),
        source: () => map,
        still: () => map,
    } as unknown as Control
    fragments({ board, revision: 1 }, 1).forEach(receive)
    const vision: { current: ReturnType<typeof mountVision> | null } = { current: null }
    const actions = {
        items,
        selected: [],
        grid,
        owner: false,
        blocked: false,
        pan: false,
        select: vi.fn(),
        send: vi.fn(),
        commit: vi.fn(),
        escape: vi.fn(),
        shortcut: vi.fn(),
    } as unknown as Actions
    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client }, createElement(TableContext.Provider, { value: room }, children))
    const hook = renderHook(() => useTokenInteraction(control, actions, [], vision), { wrapper })
    vision.current = mountVision(control, undefined, grid, size.width, size.height, () => hook.result.current.current?.() ?? [], room, undefined, {
        gesturing: () => !!hook.result.current.current?.gesturing?.(),
    })
    vision.current.update(board.vision)
    /** Pinta um quadro e devolve os tokens desenhados, na ordem, com a posição de cada um. */
    function paint() {
        const drawn = vi.mocked(renderer.drawToken)
        drawn.mockClear()
        for (const slot of ["terrain", "objects", "tokens"]) for (const layer of layers.get(slot) ?? []) layer(blank(), viewport)
        return drawn.mock.calls.map(([, t]) => [t.id, Math.round(t.position.x)])
    }
    return { vision, room, receive, client, control, layers, describers, tool: tools[0], paint, wrapper, invalidate, cached: () => client.getQueryData<Board>(room.key)! }
}
type Tool = Parameters<Control["registerTool"]>[0]
const event = (type: string) => new PointerEvent(type)
const reveal = (glimpse: Glimpse) => ({ type: "glimpse", first: true, last: true, chunk: JSON.stringify(glimpse) })
const nothing = reveal({ items: [], drawings: [] })
/** Como na sala, cada quadro do gesto tem uma sequência maior. */
let sequence = 0
const move = (patch: object) => ({ type: "frame", member: "p", session: "g", sequence: ++sequence, items: [], ...patch })

beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1_000_000 })
    // Parado, o relógio não corta a conferência dos desenhos numa máquina lenta.
    vi.spyOn(performance, "now").mockReturnValue(0)
    vi.stubGlobal("ImageData", class {})
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation((() => blank()) as never)
    vi.mocked(renderer.drawToken).mockImplementation(() => {})
    vi.mocked(drawingRenderer.drawDrawings).mockImplementation(() => {})
})
afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
})

it("esconde no mesmo quadro quem saiu da visão do token arrastado e devolve ao cancelar, sem mensagem da sala", () => {
    const { tool, paint } = table([token("inimigo", 130), hero()])
    expect(paint()).toEqual([
        ["inimigo", 130],
        ["hero", 100],
    ])
    tool.start({ x: 100, y: 100 }, event("pointerdown"))
    tool.move({ x: 300, y: 100 }, event("pointermove"))
    expect(paint()).toEqual([["hero", 300]])
    tool.cancel!()
    expect(paint()).toEqual([
        ["inimigo", 130],
        ["hero", 100],
    ])
})

it("com tudo parado, vale a lista da sala mesmo onde o navegador não vê", () => {
    expect(table([token("borda", 300), hero()]).paint()).toEqual([
        ["borda", 300],
        ["hero", 100],
    ])
})

it("mantém na tela o personagem do próprio jogador levado para o escuro por outra pessoa", () => {
    const own = hero({ self: true } as Partial<View>)
    const { receive, paint } = table([own, token("inimigo", 130)], [eye])
    receive(move({ items: [{ id: "hero", revision: 1, position: { x: 300, y: 100 } }] }))
    vi.advanceTimersByTime(100)
    expect(paint()).toEqual([["hero", 300]])
})

it("desenha o token revelado na ordem da mesa, fora do quadro em cache, e o retira quando a sala avisa", () => {
    const { tool, receive, paint, cached } = table([hero()])
    tool.start({ x: 100, y: 100 }, event("pointerdown"))
    tool.move({ x: 280, y: 100 }, event("pointermove"))
    receive(reveal({ items: [token("orc", 300)], drawings: [] }))
    expect(paint()).toEqual([
        ["orc", 300],
        ["hero", 280],
    ])
    expect(cached().items.map((t) => t.id)).toEqual(["hero"])
    // Voltar esconde antes do aviso; o aviso retira de vez.
    tool.move({ x: 100, y: 100 }, event("pointermove"))
    expect(paint()).toEqual([["hero", 100]])
    tool.move({ x: 280, y: 100 }, event("pointermove"))
    receive(nothing)
    expect(paint()).toEqual([["hero", 280]])
})

it("o acompanhante revelado segue o token que o conduz", () => {
    const { tool, receive, paint } = table([hero()])
    tool.start({ x: 100, y: 100 }, event("pointerdown"))
    tool.move({ x: 200, y: 100 }, event("pointermove"))
    receive(reveal({ items: [{ ...token("lobo", 230), lead: { id: "hero", offset: { x: 30, y: 0 } } }], drawings: [] }))
    tool.move({ x: 260, y: 100 }, event("pointermove"))
    expect(paint()).toEqual([
        ["lobo", 290],
        ["hero", 260],
    ])
})

it("leva o token e a luz de outra pessoa de um quadro ao seguinte em 65 ms, sem saltar", () => {
    const lamp = { key: "k-luz", position: { x: 100, y: 100 }, rotation: 0, light: { bright: 5, dim: 5, angle: 360, direction: 0, intensity: 1, color: "#ffffff" } }
    const { room, receive, paint, invalidate } = table([hero(), token("inimigo", 110)], [eye, lamp])
    const step = (x: number) =>
        receive(move({ items: [{ id: "inimigo", revision: 1, position: { x: x + 10, y: 100 } }], sources: [{ key: "k-luz", position: { x, y: 100 } }] }))
    const seen = () => [paint().find(([id]) => id === "inimigo")![1], Math.round(room.movedSources().get("k-luz")!.x)]
    step(126)
    expect(seen()).toEqual([110, 100])
    vi.advanceTimersByTime(32.5)
    invalidate.mockClear()
    expect(seen()).toEqual([123, 113])
    expect(invalidate).toHaveBeenCalled()
    // O quadro seguinte parte do ponto em que cada um está na tela.
    step(100)
    expect(seen()).toEqual([123, 113])
    vi.advanceTimersByTime(65)
    invalidate.mockClear()
    expect(seen()).toEqual([110, 100])
    expect(invalidate).not.toHaveBeenCalled()
})

const torch = { bright: 5, dim: 5, angle: 360, direction: 0, intensity: 1, color: "#ffffff" }

it("não leva token nem luz em linha reta através de uma parede", () => {
    const lamp = { key: "k-luz", position: { x: 100, y: 100 }, rotation: 0, light: torch }
    // A sala aceitou o contorno da ponta de baixo da parede, em y = 120.
    const { room, receive, paint } = table([hero(), token("aliado", 110, { kind: "character", self: true } as Partial<View>)], [eye, lamp], [[115, 0, 115, 120]])
    const step = (x: number, y: number) =>
        receive(move({ items: [{ id: "aliado", revision: 1, position: { x, y } }], sources: [{ key: "k-luz", position: { x, y } }] }))
    const seen = () => [paint().find(([id]) => id === "aliado")![1], Math.round(room.movedSources().get("k-luz")!.x)]
    step(120, 100)
    expect(seen()).toEqual([120, 120])
    // Do mesmo lado, o movimento continua suave.
    step(146, 100)
    expect(seen()).toEqual([120, 120])
    vi.advanceTimersByTime(32.5)
    expect(seen()).toEqual([133, 133])
})

/** Tocha oculta 20 pixels abaixo do herói que a conduz, ou de `id`. */
const carried = (id: string, x: number): SceneSource => ({
    key: "k-tocha",
    lead: { id, offset: { x: 0, y: 20 } },
    position: { x, y: 120 },
    rotation: 0,
    light: torch,
})

it("a tocha oculta acompanha quem a conduz quando só o caminho dela cruza uma parede", () => {
    // A ponta de cima da parede fica em y = 110: o aliado passa livre em y = 100 e a tocha cruza em y = 120.
    const ally = token("aliado", 110, { kind: "character", self: true } as Partial<View>)
    const { room, receive, paint } = table([hero(), ally], [eye, carried("aliado", 110)], [[115, 110, 115, 200]])
    const step = (x: number) =>
        receive(move({ items: [{ id: "aliado", revision: 1, position: { x, y: 100 } }], sources: [{ key: "k-tocha", position: { x, y: 120 } }] }))
    const seen = () => [paint().find(([id]) => id === "aliado")![1], Math.round(room.movedSources().get("k-tocha")!.x), room.movedSources().get("k-tocha")!.y]
    step(136)
    expect(seen()).toEqual([110, 110, 120])
    vi.advanceTimersByTime(32.5)
    expect(seen()).toEqual([123, 123, 120])
    // Um quadro novo no meio da suavização, de volta por cima da parede, não separa os dois.
    step(110)
    expect(seen()).toEqual([123, 123, 120])
    vi.advanceTimersByTime(65)
    expect(seen()).toEqual([110, 110, 120])
})

it("a tocha vai direto ao destino junto com quem a conduz quando só o caminho dele cruza a parede", () => {
    const ally = token("aliado", 110, { kind: "character", self: true } as Partial<View>)
    const { room, receive, paint } = table([hero(), ally], [eye, carried("aliado", 110)], [[115, 0, 115, 110]])
    receive(move({ items: [{ id: "aliado", revision: 1, position: { x: 136, y: 100 } }], sources: [{ key: "k-tocha", position: { x: 136, y: 120 } }] }))
    expect(paint().find(([id]) => id === "aliado")).toEqual(["aliado", 136])
    expect(room.movedSources().get("k-tocha")).toEqual({ x: 136, y: 120 })
})

it("um acompanhante visível que cruza a parede não se adianta ao token pego nem à tocha", () => {
    const own = { kind: "character", self: true } as Partial<View>
    // A cena liga a tocha ao acompanhante, que não é o token pego.
    const { room, receive, paint } = table(
        [hero(), token("pego", 110, own), token("lobo", 90, { ...own, position: { x: 90, y: 130 } })],
        [eye, carried("lobo", 110)],
        [[95, 125, 95, 200]],
    )
    const items = [
        { id: "pego", revision: 1, position: { x: 136, y: 100 } },
        { id: "lobo", revision: 1, position: { x: 116, y: 130 } },
    ]
    receive(move({ items, sources: [{ key: "k-tocha", position: { x: 136, y: 120 } }] }))
    const at = Object.fromEntries(paint())
    expect([at.pego - 136, at.lobo - 116, room.movedSources().get("k-tocha")!.x - 136]).toEqual([0, 0, 0])
})

it("uma luz sem condutor no quadro continua sem atravessar paredes em linha reta", () => {
    const lamp = { ...carried("ausente", 110), lead: undefined }
    const { room, receive } = table([hero()], [eye, lamp], [[115, 0, 115, 200]])
    receive(move({ sources: [{ key: "k-tocha", position: { x: 136, y: 120 } }] }))
    room.beginFrame()
    expect(room.movedSources().get("k-tocha")!.x).toBe(136)
})

it("quem volta à visão sem luz própria reaparece junto da tocha que conduz", () => {
    const { room, receive, paint } = table([hero(), token("inimigo", 110)], [eye, carried("inimigo", 110)])
    receive(move({ gone: ["inimigo"], sources: [{ key: "k-tocha", position: { x: 166, y: 120 } }] }))
    vi.advanceTimersByTime(65)
    receive(move({ items: [{ id: "inimigo", revision: 1, position: { x: 140, y: 100 } }], sources: [{ key: "k-tocha", position: { x: 140, y: 120 } }] }))
    vi.advanceTimersByTime(32.5)
    expect(paint().find(([id]) => id === "inimigo")).toEqual(["inimigo", 153])
    expect(Math.round(room.movedSources().get("k-tocha")!.x)).toBe(153)
})

it("um token recém-revelado, primeiro no quadro, não faz saltar o token e a luz que já vinham sendo suavizados", () => {
    const own = { kind: "character", self: true } as Partial<View>
    const { room, receive, paint } = table([hero(), token("visto", 110, own)], [eye, carried("visto", 110)])
    const seen = () => [...paint().filter(([id]) => id !== "hero"), ["tocha", Math.round(room.movedSources().get("k-tocha")!.x)]]
    const step = (x: number, revealed: boolean) => {
        // A sala avisa o revelado, já na posição nova, antes do quadro que o move.
        if (revealed) receive(reveal({ items: [token("novo", x - 20, own)], drawings: [] }))
        const items = [...(revealed ? [{ id: "novo", x: x - 20 }] : []), { id: "visto", x }]
        receive(
            move({
                items: items.map(({ id, x }) => ({ id, revision: 1, position: { x, y: 100 } })),
                sources: [{ key: "k-tocha", position: { x, y: 120 } }],
            }),
        )
    }
    step(136, false)
    vi.advanceTimersByTime(32.5)
    expect(seen()).toEqual([["visto", 123], ["tocha", 123]])
    step(149, true)
    expect(Object.fromEntries(seen())).toEqual({ novo: 103, visto: 123, tocha: 123 })
    vi.advanceTimersByTime(32.5)
    expect(Object.fromEntries(seen())).toEqual({ novo: 116, visto: 136, tocha: 136 })
    vi.advanceTimersByTime(32.5)
    expect(Object.fromEntries(seen())).toEqual({ novo: 129, visto: 149, tocha: 149 })
})

it("no primeiro quadro do gesto, a posição confirmada vale mais que a do token recém-revelado", () => {
    const own = { kind: "character", self: true } as Partial<View>
    const { receive, paint } = table([hero(), token("visto", 110, own)])
    receive(reveal({ items: [token("novo", 116, own)], drawings: [] }))
    receive(
        move({
            items: [
                { id: "novo", revision: 1, position: { x: 116, y: 100 } },
                { id: "visto", revision: 1, position: { x: 136, y: 100 } },
            ],
        }),
    )
    expect(Object.fromEntries(paint())).toEqual({ hero: 100, novo: 90, visto: 110 })
})

it("sem nada em movimento no quadro, o token revelado parte da posição em que foi revelado", () => {
    const { receive, paint } = table([hero()])
    receive(reveal({ items: [token("novo", 110, { kind: "character", self: true } as Partial<View>)], drawings: [] }))
    receive(move({ items: [{ id: "novo", revision: 1, position: { x: 136, y: 100 } }] }))
    vi.advanceTimersByTime(32.5)
    expect(Object.fromEntries(paint())).toEqual({ hero: 100, novo: 123 })
})

it("a luz continua do ponto em que o token estava quando ele sai da visão, e o token do ponto da luz quando volta", () => {
    const { room, receive, paint } = table([hero(), token("inimigo", 110)], [eye, { key: "k-inimigo", id: "inimigo", position: { x: 110, y: 100 }, rotation: 0, light: torch }])
    const light = () => (paint(), Math.round(room.movedSources().get("k-inimigo")!.x))
    receive(move({ items: [{ id: "inimigo", revision: 1, position: { x: 140, y: 100 } }] }))
    vi.advanceTimersByTime(65)
    const leave = { gone: ["inimigo"], sources: [{ key: "k-inimigo", position: { x: 166, y: 100 } }] }
    receive(move(leave))
    expect(light()).toBe(140)
    vi.advanceTimersByTime(32.5)
    expect(light()).toBe(153)
    receive(move({ items: [{ id: "inimigo", revision: 1, position: { x: 140, y: 100 } }] }))
    expect(paint().find(([id]) => id === "inimigo")).toEqual(["inimigo", 153])
})

it("o lote que grava a soltura encerra a luz anônima daquele arraste e preserva a dos outros", () => {
    const lamp = (key: string, x: number) => ({ key, position: { x, y: 100 }, rotation: 0, light: torch })
    const { room, receive, cached } = table([hero()], [eye, lamp("k-a", 100), lamp("k-b", 200)])
    receive(move({ sources: [{ key: "k-a", position: { x: 133, y: 100 } }] }))
    receive(move({ member: "q", session: "h", sources: [{ key: "k-b", position: { x: 220, y: 100 } }] }))
    vi.advanceTimersByTime(65)
    const board = cached()
    const next = { ...board, revision: 2, vision: { ...board.vision!, scene: { ...board.vision!.scene!, sources: [eye, lamp("k-a", 140), lamp("k-b", 200)] } } }
    fragments({ board: next, revision: 2, ended: ["g"] }, 2).forEach(receive)
    // Até o Canvas aplicar o lote, tudo fica onde estava; depois, a posição gravada vale no mesmo quadro.
    expect([...room.movedSources().keys()]).toEqual(["k-a", "k-b"])
    room.rendered(cached())
    expect([...room.movedSources().keys()]).toEqual(["k-b"])
})

it("o token que sai da visão no arraste de outra pessoa some, em vez de voltar à origem", () => {
    const { receive, paint } = table([hero(), token("inimigo", 130)])
    receive(move({ gone: ["inimigo"], sources: [{ key: "k-inimigo", position: { x: 300, y: 100 } }] }))
    expect(paint()).toEqual([["hero", 100]])
    receive({ type: "frame", member: "p", session: "g", sequence: ++sequence })
    expect(paint()).toEqual([
        ["inimigo", 130],
        ["hero", 100],
    ].reverse())
})

it("de volta à origem no meio do gesto, quem só foi revelado pelo arraste não fica na tela", () => {
    const { tool, receive, paint } = table([hero(), token("inimigo", 130)])
    tool.start({ x: 100, y: 100 }, event("pointerdown"))
    tool.move({ x: 280, y: 100 }, event("pointermove"))
    receive(reveal({ items: [token("orc", 300)], drawings: [] }))
    expect(paint().map(([id]) => id)).toContain("orc")
    tool.move({ x: 100, y: 100 }, event("pointermove"))
    expect(Object.fromEntries(paint())).toEqual({ hero: 100, inimigo: 130 })
})

/** Ferramentas da mesa sobre a mesma visão. Devolve os ids dos desenhos pintados. */
function tools({ control, wrapper, layers, vision }: ReturnType<typeof table>, items: Drawing[], frames: object[] = []) {
    type Args = Parameters<typeof useTableToolCanvas>[0]
    const hook = renderHook(
        () => {
            const own = useTableTools(false, "#fff")
            useTableToolCanvas({
                control,
                vision,
                campaign: { me: { id: "j" }, members: [] } as unknown as Campaign,
                map: { grid } as Args["map"],
                publication: 1,
                draft: false,
                paused: false,
                placing: false,
                working: false,
                tools: own,
                drawings: { items, blocked: false } as unknown as Args["drawings"],
                realtime: { frames } as unknown as Args["realtime"],
                onOpenEditor: vi.fn(),
                onClear: vi.fn(),
            })
            return own
        },
        { wrapper },
    )
    const painted = () => {
        const draw = vi.mocked(drawingRenderer.drawDrawings)
        draw.mockClear()
        for (const layer of layers.get("tools")!) layer(blank(), viewport)
        return draw.mock.calls.flatMap(([, list]) => list.map((d) => d.id))
    }
    const { calls } = vi.mocked(interaction.createToolInteraction).mock
    return Object.assign(painted, {
        select: (ids: string[]) => act(() => hook.result.current.select(ids.map((id) => ({ type: "drawing" as const, id, revision: 1 })))),
        /** Prévia da edição de um desenho, como a ferramenta a publica. */
        edit: (id: string, shape: Drawing["shape"]) => act(() => calls.at(-1)![0]().editPreview(id, shape)),
        outlined: () => {
            const draw = vi.mocked(drawingRenderer.drawDrawingSelection)
            draw.mockClear()
            for (const layer of layers.get("selection")!) layer(blank(), viewport)
            return draw.mock.calls.map(([, shape]) => shape)
        },
    })
}
const near = (id: string): Drawing => ({ ...drawing(id), shape: newShape("line", [{ x: 110, y: 100 }, { x: 130, y: 100 }])! })

it("o desenho some e volta no mesmo quadro do arraste, sem mensagem da sala; parado, vale a lista dela", () => {
    const mesa = table([hero()]),
        painted = tools(mesa, [near("perto"), drawing("longe")]),
        frame = () => (mesa.paint(), painted())
    expect(frame()).toEqual(["perto", "longe"])
    mesa.tool.start({ x: 100, y: 100 }, event("pointerdown"))
    mesa.tool.move({ x: 310, y: 100 }, event("pointermove"))
    expect(frame()).toEqual(["longe"])
    mesa.tool.move({ x: 104, y: 100 }, event("pointermove"))
    expect(frame()).toEqual(["perto"])
    mesa.tool.cancel!()
    expect(frame()).toEqual(["perto", "longe"])
})

it("o desenho que cruza a borda da visão só aparece inteiro, como na sala", () => {
    const mesa = table([hero()]),
        half = { ...drawing("meio"), shape: newShape("line", [{ x: 130, y: 100 }, { x: 170, y: 100 }])! },
        painted = tools(mesa, [half])
    mesa.tool.start({ x: 100, y: 100 }, event("pointerdown"))
    mesa.tool.move({ x: 105, y: 100 }, event("pointermove"))
    mesa.paint()
    expect(painted()).toEqual([])
    mesa.tool.move({ x: 150, y: 100 }, event("pointermove"))
    mesa.paint()
    expect(painted()).toEqual(["meio"])
})

it("editar um desenho não mostra os outros que saíram da visão, nem o contorno deles", () => {
    const mesa = table([hero()]),
        edited = near("editado"),
        other = { ...near("outro") },
        painted = tools(mesa, [edited, other])
    painted.select(["editado", "outro"])
    mesa.tool.start({ x: 100, y: 100 }, event("pointerdown"))
    mesa.tool.move({ x: 310, y: 100 }, event("pointermove"))
    mesa.paint()
    expect(painted()).toEqual([])
    painted.edit("editado", edited.shape)
    mesa.paint()
    expect(painted()).toEqual(["editado"])
    expect(painted.outlined()).toEqual([edited.shape])
})

it("pinta o desenho revelado sem acrescentá-lo à lista de desenhos", () => {
    const { control, wrapper, receive, layers } = table([hero()])
    const saved = { items: [drawing("a")], blocked: false }
    type Args = Parameters<typeof useTableToolCanvas>[0]
    renderHook(
        () =>
            useTableToolCanvas({
                control,
                campaign: { me: { id: "j" }, members: [] } as unknown as Campaign,
                map: { grid } as Args["map"],
                publication: 1,
                draft: false,
                paused: false,
                placing: false,
                working: false,
                tools: useTableTools(false, "#fff"),
                drawings: saved as unknown as Args["drawings"],
                realtime: { frames: [] } as unknown as Args["realtime"],
                onOpenEditor: vi.fn(),
                onClear: vi.fn(),
            }),
        { wrapper },
    )
    const painted = () => {
        const draw = vi.mocked(drawingRenderer.drawDrawings)
        draw.mockClear()
        for (const layer of layers.get("tools")!) layer(blank(), viewport)
        return draw.mock.calls.flatMap(([, list]) => list.map((d) => d.id))
    }
    expect(painted()).toEqual(["a"])
    receive(reveal({ items: [], drawings: [drawing("a"), drawing("b")] }))
    expect(painted()).toEqual(["a", "b"])
    expect(saved.items).toHaveLength(1)
    receive(nothing)
    expect(painted()).toEqual(["a"])
})

it("no primeiro quadro do primeiro arraste, nenhum dos 500 desenhos em área aberta some", () => {
    const mesa = table([hero()], [{ ...eye, sight: { ...eye.sight!, range: 1000, dark: 1000 } }]),
        many = Array.from({ length: 500 }, (_, i) => {
            const [x, y] = [10 + (i % 25) * 12, 20 + Math.floor(i / 25) * 8]
            return { ...drawing(`d${i}`), shape: newShape("line", [{ x, y }, { x: x + 8, y }])! }
        }),
        painted = tools(mesa, many)
    mesa.paint()
    expect(painted()).toHaveLength(500)
    // Cada leitura do relógio custa 10 µs: uma conferência por desenho não caberia no quadro.
    let clock = 0
    vi.mocked(performance.now).mockImplementation(() => (clock += 0.01))
    mesa.tool.start({ x: 100, y: 100 }, event("pointerdown"))
    mesa.tool.move({ x: 130, y: 100 }, event("pointermove"))
    mesa.paint()
    expect(painted()).toHaveLength(500)
})

it("o instante do quadro é fixado uma vez, na descrição, e vale para a descrição e a pintura dos tokens", () => {
    const { room, receive, describers, layers } = table([hero(), token("inimigo", 110)]),
        instant = vi.spyOn(room, "beginFrame"),
        paint = (slot: string) => layers.get(slot)!.forEach((layer) => layer(blank(), viewport)),
        /** Descreve o quadro como o renderizador, camada por camada, e devolve onde o inimigo está. */
        at = () => {
            const traces = ["terrain", "objects", "tokens"].flatMap((slot) =>
                describers.filter(([name]) => name === slot).flatMap(([name, describe]) => (describe(viewport).traces ?? []).map((trace) => ({ name, ...trace }))),
            )
            return Math.round((traces.find(({ name, id }) => name === "tokens" && id === "inimigo")!.parts[0] as View).position.x)
        }
    expect(at()).toBe(110)
    receive(move({ items: [{ id: "inimigo", revision: 1, position: { x: 136, y: 100 } }] }))
    vi.advanceTimersByTime(32.5)
    instant.mockClear()
    expect(at()).toBe(123)
    vi.mocked(renderer.drawToken).mockClear()
    paint("terrain")
    paint("tokens")
    expect(vi.mocked(renderer.drawToken).mock.calls.map(([, t]) => [t.id, Math.round(t.position.x)])).toContainEqual(["inimigo", 123])
    expect(instant).toHaveBeenCalledOnce()
})
