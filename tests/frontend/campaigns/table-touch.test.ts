/** @vitest-environment happy-dom */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent } from "@testing-library/react"
import { attachMap } from "@/features/campaigns/maps/interaction"
import { handles } from "@/features/campaigns/maps/geometry"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { tokenTool } from "@/features/campaigns/tokens/interaction"
import { newToken, type Command } from "@/features/campaigns/tokens/schema"
import { createToolInteraction, type ToolActions } from "@/features/campaigns/tools/interaction"
import { initialOptions } from "@/features/campaigns/tools/measurements"
import { barrierInteraction, type Inputs } from "@/features/campaigns/barriers/interaction"
import { emptyGraph } from "@/features/campaigns/barriers/schema"
import { gesture } from "@/features/campaigns/exploration/interaction"
import { defaults } from "@/features/campaigns/drawings/schema"
import type { Draft } from "@/features/campaigns/table/touch"

vi.mock("@/features/campaigns/maps/renderer", () => ({
    createRenderer: () => ({ load: vi.fn(), draw: vi.fn(), reset: vi.fn(), interrupt: vi.fn(), destroy: vi.fn(), register: () => vi.fn() }),
}))
beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    document.body.replaceChildren()
})
/** Mesa publicada: câmera em 1:1 sem deslocamento, então a tela e o mundo coincidem no começo. */
function mount(tool: "move" | "align" = "move", commit = vi.fn(), grid = initialGrid) {
    const canvas = document.createElement("canvas")
    document.body.append(canvas)
    canvas.tabIndex = 0
    canvas.setPointerCapture = vi.fn()
    let width = 800,
        height = 600,
        resize = () => {}
    Object.defineProperties(canvas, { clientWidth: { get: () => width }, clientHeight: { get: () => height } })
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, width, height)
    vi.stubGlobal(
        "ResizeObserver",
        class {
            constructor(cb: () => void) {
                resize = cb
            }
            observe() {}
            disconnect() {}
        },
    )
    vi.stubGlobal("requestAnimationFrame", () => 1)
    const control = attachMap(
        canvas,
        { width: 2000, height: 2000 },
        new Image(),
        grid,
        tool,
        { current: { x: 0, y: 0, zoom: 1 } },
        commit,
        vi.fn(),
        vi.fn(),
    )
    const send = (type: "pointerDown" | "pointerMove" | "pointerUp" | "pointerCancel", pointerType: string) =>
        (x: number, y: number, pointerId = 1, init = {}) =>
            fireEvent[type](canvas, { pointerType, pointerId, button: 0, clientX: x, clientY: y, ...init })
    const device = (kind: string) => ({
        down: send("pointerDown", kind),
        move: send("pointerMove", kind),
        up: send("pointerUp", kind),
        cancel: send("pointerCancel", kind),
    })
    return {
        canvas,
        control,
        finger: device("touch"),
        mouse: device("mouse"),
        pen: device("pen"),
        turn() {
            ;[width, height] = [height, width]
            resize()
        },
    }
}
const spy = () => ({ start: vi.fn(() => true), move: vi.fn(), finish: vi.fn(), cancel: vi.fn() })

describe("mapa no toque", () => {
    it("o segundo dedo antes dos 8 px vira pinça e nenhuma ferramenta começa", () => {
        const { control, finger } = mount(),
            tool = spy()
        control.addTool(tool)
        finger.down(100, 100)
        finger.move(104, 100)
        finger.down(200, 100, 2)
        finger.move(304, 100, 2)
        expect(control.camera().zoom).toBeCloseTo(200 / 96)
        finger.up(304, 100, 2)
        const after = control.camera()
        // O dedo que restou não faz nada até soltar.
        finger.move(400, 400)
        finger.up(400, 400)
        expect(control.camera()).toEqual(after)
        expect(tool.start).not.toHaveBeenCalled()
        expect(tool.finish).not.toHaveBeenCalled()
    })
    it("o segundo dedo depois dos 8 px cancela o arraste sem gravar", () => {
        const { control, finger } = mount(),
            tool = spy()
        control.addTool(tool)
        finger.down(100, 100)
        finger.move(120, 100)
        expect(tool.start).toHaveBeenCalledExactlyOnceWith({ x: 100, y: 100 }, expect.objectContaining({ intent: "drag" }))
        finger.down(200, 100, 2)
        finger.up(200, 100, 2)
        finger.up(120, 100)
        expect(tool.cancel).toHaveBeenCalled()
        expect(tool.finish).not.toHaveBeenCalled()
    })
    it("entrega o toque curto só ao soltar", () => {
        const { control, finger } = mount(),
            tool = spy()
        control.addTool(tool)
        finger.down(100, 100)
        expect(tool.start).not.toHaveBeenCalled()
        finger.up(103, 100)
        expect(tool.start).toHaveBeenCalledExactlyOnceWith({ x: 100, y: 100 }, expect.objectContaining({ intent: "tap" }))
        expect(tool.finish).toHaveBeenCalledExactlyOnceWith({ x: 100, y: 100 }, expect.objectContaining({ intent: "tap" }))
    })
    it.each(["cancelamento", "perda de captura", "página oculta", "pagehide", "giro"])("%s encerra sem gravar e mantém a câmera", (how) => {
        const { canvas, control, finger, turn } = mount(),
            tool = spy()
        // Primeiro, um arraste da câmera; depois, um gesto de ferramenta interrompido.
        finger.down(100, 100)
        finger.move(150, 100)
        finger.up(150, 100)
        expect(control.camera().x).toBe(50)
        control.addTool(tool)
        finger.down(100, 100)
        finger.move(140, 100)
        const center = control.toWorldClient(400, 300)
        if (how === "cancelamento") finger.cancel(140, 100)
        if (how === "perda de captura") fireEvent.lostPointerCapture(canvas, { pointerType: "touch", pointerId: 1 })
        if (how === "pagehide") window.dispatchEvent(new Event("pagehide"))
        if (how === "página oculta") {
            vi.spyOn(document, "hidden", "get").mockReturnValue(true)
            document.dispatchEvent(new Event("visibilitychange"))
        }
        if (how === "giro") turn()
        finger.move(300, 300)
        finger.up(300, 300)
        expect(tool.cancel).toHaveBeenCalled()
        expect(tool.finish).not.toHaveBeenCalled()
        const middle = how === "giro" ? { x: 300, y: 400 } : { x: 400, y: 300 }
        expect(control.toWorldClient(middle.x, middle.y)).toEqual(center)
    })
    it("girar no meio da pinça mantém o zoom alcançado, sem salto", () => {
        const { control, finger, turn } = mount()
        finger.down(300, 300)
        finger.down(400, 300, 2)
        finger.move(500, 300, 2)
        expect(control.camera().zoom).toBeCloseTo(2)
        const center = control.toWorldClient(400, 300)
        turn()
        finger.move(700, 300, 2)
        expect(control.camera().zoom).toBeCloseTo(2)
        expect(control.toWorldClient(300, 400)).toEqual(center)
    })
    it("com a caneta na tela, a palma da mão não faz nada", () => {
        const { control, finger, pen } = mount(),
            tool = spy()
        control.addTool(tool)
        pen.down(50, 50)
        finger.down(300, 300, 2)
        finger.move(400, 300, 2)
        finger.up(400, 300, 2)
        expect(tool.start).toHaveBeenCalledOnce()
        pen.up(60, 60)
        expect(tool.finish).toHaveBeenCalledOnce()
        expect(control.camera()).toEqual({ x: 0, y: 0, zoom: 1 })
    })
    it("mouse e caneta agem no primeiro contato, sem intenção de toque", () => {
        const { control, mouse, pen } = mount(),
            tool = spy()
        control.addTool(tool)
        for (const device of [mouse, pen]) {
            device.down(100, 100)
            device.up(100, 100)
        }
        expect(tool.start).toHaveBeenCalledTimes(2)
        for (const [, e] of tool.start.mock.calls as unknown as [unknown, object][]) expect(e).not.toHaveProperty("intent")
    })
})
describe("toque longo", () => {
    it("abre uma vez, e soltar não aciona a ferramenta nem um clique", () => {
        const { canvas, control, finger } = mount(),
            tool = spy(),
            hold = vi.fn(() => true),
            click = vi.fn()
        control.addTool(tool)
        control.onHold(hold)
        canvas.addEventListener("click", click)
        finger.down(100, 120)
        vi.advanceTimersByTime(499)
        expect(hold).not.toHaveBeenCalled()
        vi.advanceTimersByTime(1)
        expect(hold).toHaveBeenCalledExactlyOnceWith({ x: 100, y: 120 })
        // O menu nativo do mesmo toque não abre um segundo menu.
        const native = new MouseEvent("contextmenu", { bubbles: true, cancelable: true }),
            bubbled = vi.fn()
        document.body.addEventListener("contextmenu", bubbled, { once: true })
        canvas.dispatchEvent(native)
        expect(native.defaultPrevented).toBe(true)
        expect(bubbled).not.toHaveBeenCalled()
        finger.move(300, 300)
        finger.up(300, 300)
        vi.advanceTimersByTime(1000)
        expect(hold).toHaveBeenCalledOnce()
        expect(click).not.toHaveBeenCalled()
        expect(tool.start).not.toHaveBeenCalled()
    })
    it.each(["mover", "segundo dedo", "soltar"])("%s antes do prazo impede o menu", (how) => {
        const { control, finger } = mount(),
            hold = vi.fn(() => true)
        control.onHold(hold)
        finger.down(100, 100)
        vi.advanceTimersByTime(300)
        if (how === "mover") finger.move(120, 100)
        if (how === "segundo dedo") finger.down(200, 100, 2)
        if (how === "soltar") finger.up(100, 100)
        vi.advanceTimersByTime(1000)
        expect(hold).not.toHaveBeenCalled()
    })
})
describe("tokens no toque", () => {
    const token = {
        ...newToken({ kind: "image", assetId: "x", name: "Luz" }, "a", 1, { x: 175, y: 175 }, 1),
        color: "#ffffff",
        canMove: true,
        canFrame: true,
    }
    function table(chosen = false, hand = false) {
        const mesa = mount(),
            commit = vi.fn<(c: Command) => void>()
        const a = {
            items: [token, { ...token, id: "b", position: { x: 455, y: 175 } }],
            selected: chosen ? [token] : [],
            grid: initialGrid,
            owner: true,
            blocked: false,
            pan: false,
            hand,
            select: vi.fn((ids: string[]) => {
                a.selected = a.items.filter((t) => ids.includes(t.id))
            }),
            send: vi.fn(),
            commit,
            escape: vi.fn(),
            shortcut: vi.fn(),
        }
        const { tool, state } = tokenTool(
            () => a,
            vi.fn(),
            () => mesa.control.camera().zoom,
        )
        mesa.control.addTool(tool)
        return { ...mesa, a, commit, state }
    }
    it.each([false, true])("arrastar um token não selecionado move a câmera (Mover: %s)", (hand) => {
        const { control, finger, a, commit } = table(false, hand)
        finger.down(175, 175)
        finger.move(245, 175)
        finger.up(245, 175)
        expect(control.camera().x).toBe(70)
        expect(commit).not.toHaveBeenCalled()
        expect(a.selected).toEqual([])
    })
    it.each([false, true])("um toque seleciona e o arraste seguinte move uma única vez (Mover: %s)", (hand) => {
        const { control, finger, a, commit } = table(false, hand)
        finger.down(175, 175)
        finger.up(175, 175)
        expect(a.selected.map((t) => t.id)).toEqual(["a"])
        finger.down(175, 175)
        finger.move(200, 175)
        finger.move(245, 175)
        finger.up(245, 175)
        expect(control.camera().x).toBe(0)
        expect(commit).toHaveBeenCalledOnce()
        expect(commit.mock.calls[0][0]).toMatchObject({ action: "move", position: { x: 245, y: 175 }, free: false })
    })
    it.each([false, true])("tocar no vazio limpa a seleção; arrastar o vazio a mantém (Mover: %s)", (hand) => {
        const { finger, a } = table(true, hand)
        finger.down(600, 500)
        finger.move(650, 500)
        finger.up(650, 500)
        expect(a.selected).toHaveLength(1)
        finger.down(600, 500)
        finger.up(600, 500)
        expect(a.selected).toEqual([])
    })
    it("Livre equivale a Shift no arraste", () => {
        const { control, finger, commit } = table(true)
        control.modifiers({ free: true, multiple: false })
        finger.down(175, 175)
        finger.move(222, 175)
        finger.up(222, 175)
        expect(commit.mock.calls[0][0]).toMatchObject({ position: { x: 222, y: 175 }, free: true })
    })
    it("Múltipla equivale a Ctrl no toque e abre a caixa no arraste do vazio", () => {
        const { control, finger, a, state } = table(true)
        control.modifiers({ free: false, multiple: true })
        finger.down(455, 175)
        finger.up(455, 175)
        expect(a.selected.map((t) => t.id)).toEqual(["a", "b"])
        finger.down(20, 20)
        finger.move(300, 300)
        expect(state.box).toBeTruthy()
        expect(control.camera().x).toBe(0)
        finger.up(300, 300)
        expect(a.selected.map((t) => t.id)).toEqual(["a"])
    })
    it("interromper o arraste não grava e mantém a seleção", () => {
        const { finger, a, commit, state } = table(true)
        finger.down(175, 175)
        finger.move(245, 175)
        expect(state.local).toHaveLength(1)
        finger.cancel(245, 175)
        finger.up(245, 175)
        expect(state.local).toEqual([])
        expect(commit).not.toHaveBeenCalled()
        expect(a.selected).toHaveLength(1)
    })
})
describe("rascunhos ponto a ponto", () => {
    const tap = (finger: ReturnType<typeof mount>["finger"], ...points: [number, number][]) => {
        for (const [x, y] of points) {
            finger.down(x, y)
            finger.up(x, y)
        }
    }
    function tools(patch: Partial<ToolActions>) {
        const mesa = mount(),
            commit = vi.fn(),
            ping = vi.fn()
        const draft: { current?: Draft } = {}
        const a = {
            mode: "measure",
            pinned: true,
            options: { ...initialOptions, mode: "path", snap: false },
            grid: initialGrid,
            style: defaults,
            snap: false,
            drawings: [],
            zoom: () => mesa.control.camera().zoom,
            begin: vi.fn(),
            update: vi.fn(),
            end: ping,
            commit,
            ...patch,
        } as unknown as ToolActions
        const { tool } = createToolInteraction(
            () => a,
            (d) => {
                draft.current = d
            },
        )
        mesa.control.addTool(tool)
        return { ...mesa, commit, end: ping, draft }
    }
    it("a trajetória atravessa a pinça, remove o último e grava em Concluir", () => {
        const { finger, control, commit, draft } = tools({})
        tap(finger, [100, 100], [200, 100], [300, 100])
        expect(draft.current).toMatchObject({ points: 3, ready: true, floating: false })
        finger.down(400, 300)
        finger.down(500, 300, 2)
        finger.move(600, 300, 2)
        finger.up(600, 300, 2)
        finger.up(400, 300)
        expect(control.camera().zoom).toBeCloseTo(2)
        expect(draft.current?.points).toBe(3)
        draft.current!.undo()
        expect(draft.current?.points).toBe(2)
        expect(commit).not.toHaveBeenCalled()
        draft.current!.finish()
        expect(commit).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                kind: "measure",
                points: [
                    { x: 100, y: 100 },
                    { x: 200, y: 100 },
                ],
            }),
        )
        expect(draft.current).toBeUndefined()
    })
    it("Cancelar e o giro da tela descartam o polígono", () => {
        const { finger, commit, draft, turn } = tools({ mode: "draw", drawKind: "polygon" })
        tap(finger, [100, 100], [200, 100], [200, 200])
        expect(draft.current?.ready).toBe(true)
        draft.current!.cancel()
        expect(draft.current).toBeUndefined()
        tap(finger, [100, 100], [200, 100], [200, 200])
        // Sem dedo na tela: o giro sozinho já descarta.
        turn()
        expect(draft.current).toBeUndefined()
        expect(commit).not.toHaveBeenCalled()
    })
    it("um toque curto não deixa uma medição de tamanho zero", () => {
        const { finger, commit } = tools({ options: { ...initialOptions, mode: "ruler" } as ToolActions["options"] })
        tap(finger, [100, 100])
        expect(commit).not.toHaveBeenCalled()
    })
    it("em Apontar, tocar faz ping e segurar 120 ms começa o apontamento ao vivo", () => {
        const begin = vi.fn(),
            { finger, end } = tools({ mode: "pointer", begin } as Partial<ToolActions>)
        finger.down(100, 100)
        finger.up(100, 100)
        expect(end).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "ping" }))
        begin.mockClear()
        end.mockClear()
        finger.down(100, 100)
        vi.advanceTimersByTime(120)
        expect(begin).toHaveBeenCalledOnce()
        finger.up(100, 100)
        expect(end).toHaveBeenCalledOnce()
        expect(end.mock.calls[0][0]?.kind).not.toBe("ping")
    })
    function walls(mode: Inputs["mode"], graph = emptyGraph()) {
        const mesa = mount(),
            draft: { current?: Draft } = {}
        const inputs = {
            grid: initialGrid,
            mode,
            view: { graph, stamp: "", enabled: false, doors: [] },
            selected: "",
            disabled: false,
            ...Object.fromEntries(["save", "select", "remove", "error", "exit", "history", "operate"].map((k) => [k, vi.fn()])),
        } as unknown as Inputs
        const editor = barrierInteraction(
            () => inputs,
            () => mesa.control.camera().zoom,
            vi.fn(),
            (d) => {
                draft.current = d
            },
        )
        mesa.control.addTool({ ...editor.tool, priority: true })
        return { ...mesa, inputs, draft }
    }
    it("traça a parede no toque, e só um toque pede para excluir", () => {
        const { finger, inputs, draft } = walls("Parede")
        tap(finger, [70, 70], [210, 70], [210, 210])
        expect(draft.current?.points).toBe(3)
        draft.current!.undo()
        draft.current!.finish()
        expect(inputs.save).toHaveBeenCalledOnce()
        const graph = vi.mocked(inputs.save).mock.calls[0][0]
        expect(graph.walls).toHaveLength(1)
        const erase = walls("Excluir", graph)
        erase.inputs.selected = graph.walls[0].id
        erase.finger.down(140, 75)
        erase.finger.move(300, 75)
        erase.finger.up(300, 75)
        expect(erase.inputs.remove).not.toHaveBeenCalled()
        expect(erase.control.camera().x).toBe(160)
        tap(erase.finger, [300, 75])
        expect(erase.inputs.remove).toHaveBeenCalledExactlyOnceWith(graph.walls[0].id)
    })
    it("o polígono da névoa espera Concluir e a pinça não grava o pincel", () => {
        const submit = vi.fn(),
            draft: { current?: Draft } = {},
            polygon = mount(),
            fog = (kind: "polygon" | "brush") =>
                gesture(kind, 10, { width: 2000, height: 2000 }, vi.fn(), () => submit, (d) => {
                    draft.current = d
                }).tool
        polygon.control.addTool(fog("polygon"))
        tap(polygon.finger, [100, 100], [200, 100], [200, 200])
        expect(submit).not.toHaveBeenCalled()
        draft.current!.finish()
        expect(submit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "polygon", points: expect.objectContaining({ length: 3 }) }))
        submit.mockClear()
        const brush = mount()
        brush.control.addTool(fog("brush"))
        brush.finger.down(100, 100)
        brush.finger.move(150, 100)
        brush.finger.down(300, 100, 2)
        brush.finger.up(300, 100, 2)
        brush.finger.up(150, 100)
        expect(submit).not.toHaveBeenCalled()
    })
})

it("no ajuste de grade, levantar a palma não confirma: só a caneta que começou o arraste", () => {
    const commit = vi.fn(),
        grid = { ...initialGrid, enabled: true }
    const { finger, pen } = mount("align", commit, grid)
    const [{ at: grip }] = handles(grid, { width: 2000, height: 2000 }, { x: 0, y: 0, zoom: 1 })
    pen.down(grip.x, grip.y, 5)
    pen.move(grip.x + 12, grip.y + 12, 5)
    finger.down(300, 300, 9)
    finger.up(300, 300, 9)
    expect(commit).not.toHaveBeenCalled()
    pen.move(grip.x + 30, grip.y + 30, 5)
    pen.up(grip.x + 30, grip.y + 30, 5)
    expect(commit).toHaveBeenCalledOnce()
    // O ajuste seguiu até a soltura da caneta, sem parar no ponto em que a palma saiu.
    const alone = vi.fn(),
        other = mount("align", alone, grid)
    other.pen.down(grip.x, grip.y, 5)
    other.pen.move(grip.x + 30, grip.y + 30, 5)
    other.pen.up(grip.x + 30, grip.y + 30, 5)
    expect(commit.mock.calls).toEqual(alone.mock.calls)
})
