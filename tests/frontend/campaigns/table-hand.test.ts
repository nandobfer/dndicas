/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from "vitest"
import { fireEvent, renderHook } from "@testing-library/react"
import { attachMap } from "@/features/campaigns/maps/interaction"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { tokenTool, type Actions } from "@/features/campaigns/tokens/interaction"
import { spatialIndex } from "@/features/campaigns/barriers/collision"
import { useTokenInteraction } from "@/features/campaigns/hooks/useTokenInteraction"
import { newToken, type Command, type View } from "@/features/campaigns/tokens/schema"
import { newShape } from "@/features/campaigns/drawings/geometry"
import type { Drawing } from "@/features/campaigns/drawings/schema"
import type { Group, Ref } from "@/features/campaigns/table/editor/schema"

vi.mock("@/features/campaigns/maps/renderer", () => ({
    createRenderer: () => ({ load: vi.fn(), draw: vi.fn(), destroy: vi.fn(), register: () => vi.fn() }),
}))
afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    document.body.replaceChildren()
})
const token = (id: string, x: number, patch: Partial<View> = {}): View => ({
    ...newToken({ kind: "image", assetId: id, name: id }, id, 1, { x, y: 175 }, 1),
    color: "#ffffff",
    canMove: true,
    canFrame: true,
    ...patch,
})
const start = { x: 0, y: 0, zoom: 1 }
/** Câmera em 1:1 sem deslocamento: no começo, a tela e o mundo coincidem. */
function table(patch: Partial<Actions> = {}, chosen: string[] = [], drawings: Drawing[] = []) {
    const canvas = document.createElement("canvas")
    document.body.append(canvas)
    canvas.tabIndex = 0
    canvas.setPointerCapture = vi.fn()
    Object.defineProperties(canvas, { clientWidth: { value: 800 }, clientHeight: { value: 600 } })
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, 800, 600)
    vi.stubGlobal(
        "ResizeObserver",
        class {
            observe() {}
            disconnect() {}
        },
    )
    vi.stubGlobal("requestAnimationFrame", () => 1)
    const control = attachMap(canvas, { width: 2000, height: 2000 }, new Image(), initialGrid, "move", { current: { ...start } }, vi.fn(), vi.fn(), vi.fn())
    const items = patch.items ?? [token("a", 175), token("b", 455)]
    const commit = vi.fn<(c: Command) => void>(),
        mixed = vi.fn<(c: Group) => void>()
    let refs: Ref[] = [...items.map((t) => ({ type: "token" as const, id: t.id, revision: 1 })), ...drawings.map((d) => ({ type: "drawing" as const, id: d.id, revision: 1 }))].filter((r) =>
        chosen.includes(r.id),
    )
    const a: Actions = {
        items,
        grid: initialGrid,
        owner: true,
        blocked: false,
        pan: false,
        hand: true,
        select: (ids) => void (refs = items.filter((t) => ids.includes(t.id)).map((t) => ({ type: "token" as const, id: t.id, revision: 1 }))),
        send: vi.fn(),
        commit,
        escape: vi.fn(),
        shortcut: () => false,
        ...patch,
        get selected() {
            return items.filter((t) => refs.some((r) => r.type === "token" && r.id === t.id))
        },
        get editor() {
            return {
                items: drawings,
                refs,
                snap: "center" as const,
                busy: false,
                select: (next: Ref[]) => void (refs = next),
                edit: vi.fn(),
                commit: mixed,
                preview: vi.fn(),
                canEdit: () => true,
                warn: vi.fn(),
            }
        },
    }
    const tool = tokenTool(
        () => a,
        vi.fn(),
        () => control.camera().zoom,
    )
    control.addTool(tool.tool)
    const send = (type: "pointerDown" | "pointerMove" | "pointerUp") => (x: number, y: number, init = {}) =>
        void fireEvent[type](canvas, { pointerType: "mouse", pointerId: 1, button: 0, clientX: x, clientY: y, ...init })
    const mouse = { down: send("pointerDown"), move: send("pointerMove"), up: send("pointerUp") }
    const drag = (from: [number, number], to: [number, number], init = {}) => {
        mouse.down(...from, init)
        mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, init)
        mouse.move(...to, init)
        mouse.up(...to, init)
    }
    const click = (x: number, y: number, init = {}) => {
        mouse.down(x, y, init)
        mouse.up(x, y, init)
    }
    return { canvas, control, a, commit, mixed, tool, mouse, drag, click, chosen: () => refs.map((r) => r.id) }
}
const area = (): Drawing => ({ id: "d", revision: 1, author: "m", shape: newShape("rect", [{ x: 100, y: 100 }, { x: 600, y: 400 }], { color: "#ffffff", stroke: 4, opacity: 1, fill: true, font: 24, rotation: 0 })! })

describe("arraste em Mover", () => {
    it("o fundo move a câmera e preserva a seleção", () => {
        const { control, drag, commit, chosen, tool } = table({}, ["a", "b"])
        drag([600, 500], [650, 520])
        expect(control.camera()).toEqual({ x: 50, y: 20, zoom: 1 })
        expect(tool.state.box).toBeUndefined()
        expect(commit).not.toHaveBeenCalled()
        expect(chosen()).toEqual(["a", "b"])
    })
    it("um token não selecionado é selecionado e movido, com a câmera parada", () => {
        const { control, drag, commit, chosen } = table()
        drag([175, 175], [245, 175])
        expect(commit).toHaveBeenCalledOnce()
        expect(commit.mock.calls[0][0]).toMatchObject({ action: "move", position: { x: 245, y: 175 }, targets: [{ id: "a" }] })
        expect(control.camera()).toEqual(start)
        expect(chosen()).toEqual(["a"])
    })
    it("passar por cima de um token durante o arraste do fundo não o pega", () => {
        const { control, drag, commit, chosen } = table()
        drag([300, 175], [175, 175])
        expect(control.camera().x).toBe(-125)
        expect(commit).not.toHaveBeenCalled()
        expect(chosen()).toEqual([])
    })
    it("arrasta o grupo selecionado por área e conserva as distâncias", () => {
        const { drag, commit, chosen } = table({}, ["a", "b"])
        drag([455, 175], [525, 175])
        expect(commit.mock.calls[0][0]).toMatchObject({ action: "move", position: { x: 525, y: 175 }, targets: [{ id: "b" }, { id: "a" }] })
        expect(chosen()).toHaveLength(2)
    })
    it("Shift suspende o encaixe", () => {
        const { mouse, commit } = table()
        mouse.down(175, 175)
        mouse.move(222, 175, { shiftKey: true })
        mouse.up(222, 175, { shiftKey: true })
        expect(commit.mock.calls[0][0]).toMatchObject({ position: { x: 222, y: 175 }, free: true })
    })
    it("a alça de tamanho do token selecionado continua valendo", () => {
        const { control, drag, commit } = table({}, ["a"])
        drag([210, 210], [280, 280])
        expect(commit.mock.calls[0][0]).toMatchObject({ action: "edit", targets: [{ id: "a" }] })
        expect(control.camera()).toEqual(start)
    })
    it.each([{ locked: true, canMove: false }, { canMove: false }])("um token que não se move seleciona no clique e cede o arraste à câmera", (patch) => {
        const { control, drag, click, commit, chosen } = table({ items: [token("a", 175, patch)], owner: false })
        click(175, 175)
        expect(chosen()).toEqual(["a"])
        drag([175, 175], [225, 175])
        expect(control.camera().x).toBe(50)
        expect(commit).not.toHaveBeenCalled()
    })
    it("para na parede como em Selecionar", () => {
        const wall = { id: "w", a: { x: 280, y: 0 }, b: { x: 280, y: 700 } }
        const { control, commit, tool, mouse } = table({ owner: false, stamp: "s", walls: spatialIndex([wall] as Parameters<typeof spatialIndex>[0]) })
        mouse.down(175, 175)
        mouse.move(200, 175)
        mouse.move(400, 175)
        expect(tool.state.local[0].position.x).toBeLessThan(280)
        mouse.up(400, 175)
        expect(commit).toHaveBeenCalledOnce()
        expect((commit.mock.calls[0][0] as { position: { x: number } }).position.x).toBeLessThan(280)
        expect(control.camera()).toEqual(start)
    })
    it("cancelar o gesto não grava e o próximo começa normalmente", () => {
        const { canvas, mouse, drag, commit, tool, a } = table()
        mouse.down(175, 175)
        mouse.move(245, 175)
        expect(tool.engaged()).toBe(true)
        fireEvent.keyDown(canvas, { key: "Escape" })
        mouse.up(245, 175)
        expect(commit).not.toHaveBeenCalled()
        expect(a.escape).not.toHaveBeenCalled()
        drag([175, 175], [245, 175])
        expect(commit).toHaveBeenCalledOnce()
    })
    it("durante um salvamento, o arraste do fundo continua sendo da câmera", () => {
        const { control, drag, commit } = table({ blocked: true })
        drag([600, 500], [650, 500])
        expect(control.camera().x).toBe(50)
        expect(commit).not.toHaveBeenCalled()
    })
})
describe("clique em Mover", () => {
    it("no fundo limpa a seleção; Ctrl a preserva", () => {
        const { click, chosen } = table({}, ["a"])
        click(600, 500, { ctrlKey: true })
        expect(chosen()).toEqual(["a"])
        click(602, 500)
        expect(chosen()).toEqual([])
    })
    it("num token seleciona só ele, e Ctrl alterna", () => {
        const { click, chosen, commit } = table()
        click(175, 175)
        expect(chosen()).toEqual(["a"])
        click(455, 175, { ctrlKey: true })
        expect(chosen()).toEqual(["a", "b"])
        click(175, 175, { ctrlKey: true })
        expect(chosen()).toEqual(["b"])
        expect(commit).not.toHaveBeenCalled()
    })
    it("a mão trêmula não move a câmera: no fundo limpa, e num token travado seleciona", () => {
        const { control, drag, chosen } = table({ items: [token("a", 175, { locked: true, canMove: false })] })
        drag([175, 175], [177, 175])
        expect(chosen()).toEqual(["a"])
        drag([600, 500], [602, 500])
        expect(chosen()).toEqual([])
        expect(control.camera()).toEqual(start)
    })
    it.each([
        ["na preparação", { pan: true, hand: false }],
        ["com a mesa bloqueada", { blocked: true }],
    ])("%s, o arraste curto já move a câmera e não mexe na seleção", (_, patch) => {
        const { control, drag, chosen } = table(patch, ["a"])
        drag([600, 500], [602, 500])
        expect(control.camera()).toEqual({ x: 2, y: 0, zoom: 1 })
        expect(chosen()).toEqual(["a"])
    })
    it("botão do meio e Espaço só movem a câmera", () => {
        const { canvas, click, drag, control, chosen, commit } = table({}, ["a"])
        click(600, 500, { button: 1 })
        drag([175, 175], [225, 175], { button: 1 })
        canvas.focus()
        fireEvent.keyDown(canvas, { code: "Space" })
        click(600, 500)
        drag([600, 500], [650, 500])
        expect(control.camera().x).toBe(100)
        expect(chosen()).toEqual(["a"])
        expect(commit).not.toHaveBeenCalled()
    })
    it("a preparação continua sem selecionar nem limpar em Mover câmera", () => {
        const { click, drag, control, chosen, commit } = table({ hand: undefined, pan: true, draft: true }, ["b"])
        click(600, 500)
        click(175, 175)
        drag([175, 175], [225, 175])
        expect(control.camera().x).toBe(50)
        expect(chosen()).toEqual(["b"])
        expect(commit).not.toHaveBeenCalled()
    })
})
describe("desenhos em Mover", () => {
    it("contam como fundo no arraste e no clique", () => {
        const { control, drag, click, mixed, chosen } = table({}, ["d"], [area()])
        drag([350, 300], [400, 300])
        expect(control.camera().x).toBe(50)
        expect(chosen()).toEqual(["d"])
        click(400, 300)
        expect(chosen()).toEqual([])
        expect(mixed).not.toHaveBeenCalled()
    })
    it("já selecionados com um token, acompanham o arraste dele", () => {
        const { control, drag, mixed } = table({}, ["a", "d"], [area()])
        drag([175, 175], [245, 175])
        expect(mixed).toHaveBeenCalledOnce()
        expect(mixed.mock.calls[0][0]).toMatchObject({ action: "move", delta: { x: 70, y: 0 } })
        expect(mixed.mock.calls[0][0].targets.map((t) => t.id).sort()).toEqual(["a", "d"])
        expect(control.camera()).toEqual(start)
    })
})
describe("salvamento em curso", () => {
    /** O gancho real registra a ferramenta de tokens; `cancel` conta quantas vezes ele interrompe o mapa. */
    function saving(patch: Partial<Actions>, before?: (mouse: ReturnType<typeof table>["mouse"]) => void) {
        const { control, a, mouse } = table({ hand: false })
        const props = (blocked: boolean) => ({ ...a, ...patch, blocked })
        const view = renderHook(({ actions }) => useTokenInteraction(control as never, actions, []), { initialProps: { actions: props(false) } })
        before?.(mouse)
        const cancel = vi.spyOn(control, "cancel")
        view.rerender({ actions: props(true) })
        return cancel.mock.calls.length
    }
    it("só interrompe quem está usando os tokens", () => {
        expect(saving({ inactive: true })).toBe(0)
        expect(saving({ hand: true })).toBe(0)
        expect(saving({ hand: true }, (mouse) => mouse.down(600, 500))).toBe(0)
        expect(saving({})).toBe(1)
        expect(saving({ inactive: true, privateTool: true })).toBe(1)
    })
})
