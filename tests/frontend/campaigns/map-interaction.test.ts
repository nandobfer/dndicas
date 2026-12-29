/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from "vitest"
import { fireEvent } from "@testing-library/react"
import { attachMap } from "@/features/campaigns/maps/interaction"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { coverViewport, fitToViewport, type Camera } from "@/features/campaigns/maps/geometry"
import type { Frame } from "@/features/campaigns/maps/renderer"
const renderer = vi.hoisted(() => ({
    load: vi.fn(),
    draw: vi.fn<(frame: Frame) => void>(),
    rest: vi.fn(),
    reset: vi.fn(),
    interrupt: vi.fn(),
    destroy: vi.fn(),
}))
vi.mock("@/features/campaigns/maps/renderer", () => ({
    createRenderer: () => renderer,
}))
afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    vi.clearAllMocks()
    document.body.replaceChildren()
})
function mount(saved: Camera | null = { x: 10, y: 10, zoom: 1 }, cover = false) {
    const canvas = document.createElement("canvas")
    document.body.append(canvas)
    canvas.tabIndex = 0
    canvas.setPointerCapture = vi.fn()
    let width = 800,
        resize = () => {},
        draw = () => {}
    Object.defineProperties(canvas, {
        clientWidth: { get: () => width },
        clientHeight: { value: 600 },
    })
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, width, 600)
    const disconnect = vi.fn(),
        commit = vi.fn(),
        ready = vi.fn()
    vi.stubGlobal(
        "ResizeObserver",
        class {
            constructor(cb: () => void) {
                resize = cb
            }
            observe() {}
            disconnect = disconnect
        },
    )
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => {
        draw = cb
        return 1
    })
    const memory = { current: saved }
    const control = attachMap(canvas, { width: 2048, height: 2048 }, new Image(), initialGrid, "align", memory, commit, vi.fn(), ready, { cover })
    const frame = () => {
        draw()
        return renderer.draw.mock.lastCall![0]
    }
    return {
        canvas,
        control,
        frame,
        commit,
        ready,
        disconnect,
        resize: (next = width + 100) => {
            width = next
            resize()
        },
    }
}
it("adia o foco até soltar o ponteiro e ignora pedidos vencidos", () => {
    const { control, canvas } = mount()
    const p = { x: 200, y: 100 }
    control.zoom(2)
    fireEvent.pointerDown(canvas, {
        button: 1,
        pointerId: 1,
        clientX: 50,
        clientY: 60,
    })
    const before = control.camera()
    control.centerOn(p)
    expect(control.camera()).toEqual(before)
    fireEvent.pointerUp(canvas, { button: 1, pointerId: 1 })
    expect(control.toScreen(p)).toEqual({ x: 400, y: 300 })
    expect(control.camera().zoom).toBe(2)
    expect(control.centerOn({ x: 0, y: 0 }, Date.now() - 1)).toBe(false)
    control.destroy()
})
it("avisa o tempo de cada quadro completo enquanto alguém escuta (DND-108)", () => {
    const { control, frame } = mount()
    const drawn = vi.fn()
    const stop = control.onDraw(drawn)
    frame()
    expect(drawn).toHaveBeenCalledExactlyOnceWith(expect.any(Number))
    stop()
    control.invalidate()
    frame()
    expect(renderer.draw).toHaveBeenCalledTimes(2)
    expect(drawn).toHaveBeenCalledOnce()
    control.destroy()
})
it("minimizar e restaurar preserva a câmera e o último desenho em tamanho útil", () => {
    const { control, frame, resize } = mount()
    const before = structuredClone(frame())
    resize(0)
    control.invalidate()
    frame()
    expect(renderer.draw).toHaveBeenCalledOnce()
    resize(800)
    expect(frame()).toEqual(before)
    control.destroy()
})
it("mantém câmeras independentes e respeita foco, Escape e descarte", () => {
    const a = mount(),
        b = mount()
    a.control.zoom(2)
    expect(a.control.camera().zoom).toBe(2)
    expect(b.control.camera().zoom).toBe(1)
    const tool = {
        start: () => true,
        move: vi.fn(),
        finish: vi.fn(),
        key: vi.fn(() => true),
        cancel: vi.fn(),
    }
    a.control.registerTool(tool)
    b.canvas.focus()
    fireEvent.keyDown(b.canvas, { key: "a" })
    expect(tool.key).not.toHaveBeenCalled()
    fireEvent.pointerDown(a.canvas, { button: 0, pointerId: 5 })
    fireEvent.keyDown(a.canvas, { key: "Escape" })
    expect(tool.cancel).toHaveBeenCalledOnce()
    fireEvent.pointerDown(a.canvas, { button: 0, pointerId: 6 })
    a.control.destroy()
    expect(tool.cancel).toHaveBeenCalledTimes(2)
    b.control.destroy()
})
it("usa deslocamento de mundo no ajuste, confirma uma vez e cancela o gesto seguinte", () => {
    const { canvas, control, frame, commit } = mount()
    frame()
    fireEvent.pointerDown(canvas, {
        pointerId: 1,
        button: 0,
        clientX: 290,
        clientY: 10,
    })
    fireEvent.pointerMove(canvas, {
        pointerId: 1,
        clientX: 310,
        clientY: 10,
        ctrlKey: true,
    })
    expect(frame().grid.size).toBe(70.5)
    fireEvent.pointerUp(canvas, { pointerId: 1 })
    expect(commit).toHaveBeenCalledTimes(1)
    fireEvent.pointerDown(canvas, {
        pointerId: 1,
        button: 0,
        clientX: 10,
        clientY: 10,
    })
    fireEvent.pointerMove(canvas, { pointerId: 1, clientX: 29, clientY: 19 })
    expect(frame().grid.x).toBe(19)
    expect(control.cancel()).toBe(true)
    expect(frame().grid.x).toBe(0)
    control.destroy()
})
it("alterna Shift sem mover, preserva centro, recupera contexto e remove listeners", () => {
    const { canvas, control, frame, resize, ready, disconnect } = mount()
    control.update(initialGrid, "snap")
    canvas.focus()
    fireEvent.keyDown(canvas, { key: "Shift" })
    expect(frame().free).toBe(true)
    fireEvent.keyUp(canvas, { key: "Shift" })
    expect(frame().free).toBe(false)
    resize()
    expect(frame().camera.x).toBe(60)
    fireEvent(canvas, new Event("contextlost"))
    expect(ready).toHaveBeenCalledWith(false)
    expect(renderer.reset).not.toHaveBeenCalled()
    fireEvent(canvas, new Event("contextrestored"))
    expect(renderer.reset).toHaveBeenCalledOnce()
    expect(ready).toHaveBeenCalledWith(true)
    control.destroy()
    fireEvent(canvas, new Event("contextlost"))
    expect(ready).toHaveBeenCalledTimes(2)
    expect(disconnect).toHaveBeenCalled()
    expect(renderer.destroy).toHaveBeenCalled()
})
it("na mesa abre preenchendo a tela, mas respeita a câmera guardada e o “Ajustar à tela”", () => {
    const view = { width: 800, height: 600 },
        map = { width: 2048, height: 2048 }
    const table = mount(null, true)
    expect(table.frame().camera).toEqual(coverViewport(view, map))
    table.control.fit()
    expect(table.frame().camera).toEqual(fitToViewport(view, map))
    expect(mount(null).frame().camera).toEqual(fitToViewport(view, map))
    expect(mount({ x: 5, y: 6, zoom: 2 }, true).frame().camera).toEqual({ x: 5, y: 6, zoom: 2 })
})
describe("clique sem arraste", () => {
    function table() {
        const mesa = mount({ x: 0, y: 0, zoom: 1 })
        mesa.control.update(initialGrid, "move")
        const tool = { start: vi.fn(() => false), move: vi.fn(), finish: vi.fn(), cancel: vi.fn(), clicks: vi.fn(() => true), click: vi.fn() }
        mesa.control.addTool(tool)
        const at = (clientX: number, init = {}) => ({ pointerId: 1, pointerType: "mouse", button: 0, clientX, clientY: 100, ...init })
        const drag = (path: number[], init = {}) => {
            fireEvent.pointerDown(mesa.canvas, at(path[0], init))
            for (const x of path) fireEvent.pointerMove(mesa.canvas, at(x, init))
            fireEvent.pointerUp(mesa.canvas, at(path.at(-1)!, init))
        }
        return { ...mesa, tool, drag }
    }
    it("vale até 3 px, no ponto em que o botão desceu e com a câmera parada", () => {
        const { tool, drag, control } = table()
        drag([100, 102, 103])
        expect(control.camera()).toEqual({ x: 0, y: 0, zoom: 1 })
        expect(tool.click).toHaveBeenCalledExactlyOnceWith({ x: 100, y: 100 }, expect.anything())
    })
    it.each([[[100, 104]], [[100, 160, 100]]])("não vale para o percurso %j, mesmo voltando ao início", (path) => {
        const { tool, drag } = table()
        drag(path)
        expect(tool.click).not.toHaveBeenCalled()
    })
    it("passado o limite, a câmera acompanha o ponteiro desde o início, inclusive na volta", () => {
        const { canvas, control } = table()
        const at = (clientX: number) => ({ pointerId: 1, pointerType: "mouse", button: 0, clientX, clientY: 100 })
        fireEvent.pointerDown(canvas, at(100))
        for (const [x, moved] of [[103, 0], [104, 4], [160, 60], [102, 2]]) {
            fireEvent.pointerMove(canvas, at(x))
            expect(control.camera().x).toBe(moved)
        }
    })
    it("não vale para o botão do meio, Espaço nem gesto cancelado", () => {
        const { tool, drag, canvas, control } = table()
        drag([100], { button: 1 })
        canvas.focus()
        fireEvent.keyDown(canvas, { code: "Space" })
        drag([100])
        fireEvent.keyUp(window, { code: "Space" })
        fireEvent.pointerDown(canvas, { pointerId: 1, pointerType: "mouse", button: 0, clientX: 100, clientY: 100 })
        control.cancel()
        fireEvent.pointerUp(canvas, { pointerId: 1, pointerType: "mouse", button: 0, clientX: 100, clientY: 100 })
        expect(tool.click).not.toHaveBeenCalled()
        drag([100])
        expect(tool.click).toHaveBeenCalledOnce()
    })
    it("sem ferramenta à espera de clique, como no editor de mapas, 2 px já movem a câmera", () => {
        const editor = mount({ x: 0, y: 0, zoom: 1 })
        editor.control.update(initialGrid, "move")
        const at = (clientX: number) => ({ pointerId: 1, pointerType: "mouse", button: 0, clientX, clientY: 100 })
        fireEvent.pointerDown(editor.canvas, at(100))
        fireEvent.pointerMove(editor.canvas, at(102))
        fireEvent.pointerUp(editor.canvas, at(102))
        expect(editor.control.camera()).toEqual({ x: 2, y: 0, zoom: 1 })
        const { tool, drag, control } = table()
        tool.clicks.mockReturnValue(false)
        drag([100, 102])
        expect(control.camera().x).toBe(2)
        expect(tool.click).not.toHaveBeenCalled()
    })
    it("fora da mesa, o ajuste da grade não gera clique", () => {
        const { tool, drag, control } = table()
        control.update(initialGrid, "align")
        drag([100])
        expect(tool.click).not.toHaveBeenCalled()
    })
})

it("fora da tela, entrega os Canvas e as camadas guardadas, e volta com a mesma câmera", () => {
    const { control, frame, resize } = mount(),
        layer = vi.fn(),
        off = control.onRest(layer),
        camera = control.camera()
    expect(control.rest()).toBe(false)
    expect(layer).not.toHaveBeenCalled()
    resize(0)
    expect(control.rest()).toBe(true)
    expect(layer).toHaveBeenCalledOnce()
    expect(renderer.rest).toHaveBeenCalledOnce()
    off()
    control.rest()
    expect(layer).toHaveBeenCalledOnce()
    resize(800)
    expect(frame().camera).toEqual(camera)
    control.destroy()
})

it("perder o Canvas de fundo também para o desenho, e só volta quando os dois existem", () => {
    const { control, canvas } = mount()
    control.destroy()
    const back = document.createElement("canvas"),
        ready = vi.fn()
    let draw = () => {}
    vi.stubGlobal("requestAnimationFrame", (cb: () => void) => ((draw = cb), 1))
    const table = attachMap(canvas, { width: 2048, height: 2048 }, new Image(), initialGrid, "move", { current: null }, vi.fn(), vi.fn(), ready, { back })
    draw()
    renderer.draw.mockClear()
    // Cancelado, o navegador não restaura o Canvas 2D: `fireEvent` devolve falso se alguém cancelar.
    for (const target of [back, canvas]) expect(fireEvent(target, new Event("contextlost", { cancelable: true }))).toBe(true)
    expect(ready).toHaveBeenLastCalledWith(false)
    table.invalidate()
    draw()
    fireEvent(canvas, new Event("contextrestored"))
    expect(ready).toHaveBeenLastCalledWith(false)
    draw()
    expect(renderer.draw).not.toHaveBeenCalled()
    fireEvent(back, new Event("contextrestored"))
    expect(ready).toHaveBeenLastCalledWith(true)
    draw()
    expect(renderer.draw).toHaveBeenCalledOnce()
    expect(renderer.reset).toHaveBeenCalledTimes(2)
    table.destroy()
})
it("o quadro leva o que mudou: a câmera sozinha não conta como conteúdo", () => {
    const { control, frame } = mount(),
        damages = () => (renderer.draw.mock.lastCall as unknown as [Frame, { content: boolean; back: { full: boolean } }])[1]
    frame()
    expect(damages()).toMatchObject({ content: true, back: { full: true } })
    control.zoom(1.2)
    frame()
    expect(damages()).toMatchObject({ content: false, back: { full: false } })
    control.invalidate({ surface: "front" })
    frame()
    expect(damages()).toMatchObject({ content: true, back: { full: false }, front: { full: true } })
    control.destroy()
})

describe("erro no desenho", () => {
    /** Roda os quadros pedidos até ninguém pedir outro, sem nenhum gesto. Devolve quantos falharam. */
    function table() {
        const { canvas, control } = mount()
        control.destroy()
        const ready = vi.fn(),
            waiting: (() => void)[] = []
        vi.stubGlobal("requestAnimationFrame", (cb: () => void) => waiting.push(cb))
        const table = attachMap(canvas, { width: 2048, height: 2048 }, new Image(), initialGrid, "move", { current: null }, vi.fn(), vi.fn(), ready, {})
        const settle = () => {
            let failed = 0
            for (let turn = 0; waiting.length; turn++) {
                if (turn > 20) throw Error("não parou de pedir quadros")
                try {
                    waiting.shift()!()
                } catch {
                    failed++
                }
            }
            return failed
        }
        settle()
        renderer.draw.mockClear()
        return { table, ready, settle }
    }
    const fail = () => {
        throw Error("camada")
    }
    afterEach(() => void renderer.draw.mockReset())
    it("uma falha passageira é refeita por inteiro, sem outra interação", () => {
        const { table: control, ready, settle } = table()
        renderer.draw.mockImplementationOnce(fail)
        control.zoom(1.2)
        expect(settle()).toBe(1)
        expect(renderer.draw).toHaveBeenCalledTimes(2)
        expect((renderer.draw.mock.lastCall as unknown as [Frame, object])[1]).toMatchObject({ content: true, back: { full: true }, front: { full: true } })
        expect(ready).not.toHaveBeenCalled()
        control.destroy()
    })
    it("a falha que persiste avisa uma vez e para; o quadro que der certo devolve o mapa", () => {
        const { table: control, ready, settle } = table()
        renderer.draw.mockImplementation(fail)
        control.invalidate()
        expect(settle()).toBe(4)
        control.invalidate()
        expect(settle()).toBe(1)
        expect(ready).toHaveBeenCalledExactlyOnceWith(false, "draw")
        renderer.draw.mockReset()
        control.invalidate()
        expect(settle()).toBe(0)
        expect(ready).toHaveBeenLastCalledWith(true)
        control.destroy()
    })
})
