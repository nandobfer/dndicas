/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { tokenTool } from "@/features/campaigns/tokens/interaction"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import { QueryClient } from "@tanstack/react-query"
import type { Campaign } from "@/features/campaigns/types"
import { newToken } from "@/features/campaigns/tokens/schema"
import { snapTokenPosition } from "@/features/campaigns/tokens/geometry"
const t = {
    ...newToken({ kind: "image", assetId: "x", name: "Luz" }, "a", 1, { x: 35, y: 35 }, 1),
    color: "#ffffff",
    canMove: true,
    canFrame: true,
}
function setup() {
    const items = [t, { ...t, id: "b", position: { x: 105, y: 35 } }]
    const a = {
        items,
        selected: items,
        grid: initialGrid,
        owner: true,
        blocked: false,
        pan: false,
        select: vi.fn(),
        send: vi.fn(),
        commit: vi.fn(),
        escape: vi.fn(),
        shortcut: vi.fn(),
    }
    return {
        ...tokenTool(
            () => a,
            vi.fn(),
            () => 1,
        ),
        a,
    }
}
it("cancela a captura antes do pointerup mesmo que a conexão volte antes da soltura", () => {
    const { tool, state, a } = setup()
    const room = new TableSession({ id: "c", me: { userId: "u" } } as Campaign, "s", 1, new QueryClient(), vi.fn())
    room.ready = true
    room.cancelCapture = () => tool.cancel()
    const p = { x: 125, y: 30 }
    tool.start(t.position, new PointerEvent("pointerdown"))
    tool.move(p, new PointerEvent("pointermove"))
    expect(state.local).toHaveLength(2)
    room.disconnect()
    room.ready = true
    tool.finish(p, new PointerEvent("pointerup"))
    expect(state.local).toEqual([])
    expect(a.commit).not.toHaveBeenCalled()
})
it("preserva captura e distância do grupo, lê Shift até o último evento e confirma uma vez", () => {
    const { tool, state, a } = setup()
    tool.start({ x: 38, y: 34 }, new PointerEvent("pointerdown"))
    const p = { x: 126, y: 42 }
    tool.move(p, new PointerEvent("pointermove"))
    expect(state.local.map((i) => i.position.x)).toEqual([123, 193])
    expect(state.destination.map((i) => i.position.x)).toEqual([105, 175])
    expect(a.commit).not.toHaveBeenCalled()
    tool.finish(p, new PointerEvent("pointerup", { shiftKey: true }))
    expect(a.commit).toHaveBeenCalledExactlyOnceWith({
        action: "move",
        position: { x: 123, y: 43 },
        free: true,
        targets: [
            { id: "a", revision: 1 },
            { id: "b", revision: 1 },
        ],
    })
    expect(state.local).toEqual([])
})
it("não redimensiona por clique e mede deltas nos eixos do retrato a 45°", () => {
    const { tool, a } = setup()
    a.selected = [{ ...t, circle: true, rotation: 45, size: { width: 2, height: 2 } }]
    const p = { x: 36, y: 35 + 70 * Math.SQRT2 }
    tool.start(p, new PointerEvent("pointerdown"))
    tool.finish(p, new PointerEvent("pointerup"))
    expect(a.commit).not.toHaveBeenCalled()
    tool.start(p, new PointerEvent("pointerdown"))
    tool.finish({ ...p, y: p.y + 35 * Math.SQRT2 }, new PointerEvent("pointerup"))
    expect(a.commit).toHaveBeenCalledExactlyOnceWith({
        action: "edit",
        targets: [{ id: "a", revision: 1 }],
        patch: { size: { width: 3, height: 3 }, position: snapTokenPosition(initialGrid, { x: 35, y: 35 + 35 * Math.SQRT2 }, { width: 3, height: 3 }, false) },
    })
})
const handle = { x: 70, y: 70 },
    knob = { x: 35, y: 35 - 18 - 35 }
function handles() {
    const s = setup()
    s.a.selected = [{ ...t, circle: false }]
    return s
}
it("redimensiona com encaixe, mostra o valor e grava tamanho e posição uma única vez", () => {
    const { tool, state, a } = handles()
    tool.start(handle, new PointerEvent("pointerdown"))
    const p = { x: 70 + 98, y: 70 + 21 }
    tool.move(p, new PointerEvent("pointermove"))
    expect(state.local[0].size).toEqual({ width: 2, height: 1 })
    expect(state.hint).toEqual({ point: p, text: "2 × 1" })
    expect(a.send).toHaveBeenLastCalledWith({
        action: "transform",
        target: { id: "a", revision: 1 },
        position: { x: 70, y: 35 },
        size: { width: 2, height: 1 },
        rotation: 0,
    })
    tool.finish(p, new PointerEvent("pointerup"))
    expect(a.commit).toHaveBeenCalledExactlyOnceWith({
        action: "edit",
        targets: [{ id: "a", revision: 1 }],
        patch: { size: { width: 2, height: 1 }, position: { x: 70, y: 35 } },
    })
    expect(a.send).toHaveBeenLastCalledWith(expect.objectContaining({ action: "edit" }), true)
    expect(state.local).toEqual([])
    expect(state.hint).toBeUndefined()
})
it("Shift no meio do gesto solta e volta o encaixe na hora", () => {
    const { tool, state, a, shift } = handles()
    tool.start(handle, new PointerEvent("pointerdown"))
    const p = { x: 70 + 98, y: 70 + 21 }
    tool.move(p, new PointerEvent("pointermove"))
    shift(true)
    expect(state.local[0].size).toEqual({ width: 2.4, height: 1.3 })
    expect(state.local[0].position.x).toBeCloseTo(84)
    expect(state.hint?.text).toBe("2,4 × 1,3")
    shift(false)
    expect(state.local[0].size).toEqual({ width: 2, height: 1 })
    shift(true)
    tool.finish(p, new PointerEvent("pointerup", { shiftKey: true }))
    expect(a.commit).toHaveBeenCalledWith(expect.objectContaining({ patch: expect.objectContaining({ size: { width: 2.4, height: 1.3 } }) }))
})
it("gira em múltiplos de 15° e livre com Shift", () => {
    const { tool, state, a } = handles()
    tool.start(knob, new PointerEvent("pointerdown"))
    const r = (37 * Math.PI) / 180,
        p = { x: 35 + Math.sin(r) * 60, y: 35 - Math.cos(r) * 60 }
    tool.move(p, new PointerEvent("pointermove"))
    expect(state.local[0].rotation).toBe(30)
    expect(state.hint?.text).toBe("30°")
    tool.move(p, new PointerEvent("pointermove", { shiftKey: true }))
    expect(state.local[0].rotation).toBeCloseTo(37)
    tool.finish(p, new PointerEvent("pointerup"))
    expect(a.commit).toHaveBeenCalledExactlyOnceWith({ action: "edit", targets: [{ id: "a", revision: 1 }], patch: { rotation: 30 } })
})
it("a confirmação da soltura anterior só renova a revisão da alça em curso; outra forma cancela", () => {
    const { tool, state, a, stale } = handles()
    const r = (37 * Math.PI) / 180,
        p = { x: 35 + Math.sin(r) * 60, y: 35 - Math.cos(r) * 60 }
    tool.start(knob, new PointerEvent("pointerdown"))
    tool.move(p, new PointerEvent("pointermove"))
    a.items = [{ ...a.selected[0], revision: 2 }, a.items[1]]
    vi.mocked(a.send).mockClear()
    expect(stale()).toBe(false)
    expect(state.local[0].rotation).toBe(30)
    // Com o ponteiro parado, a prévia dos observadores segue com a revisão confirmada.
    expect(a.send).toHaveBeenCalledExactlyOnceWith({
        action: "transform",
        target: { id: "a", revision: 2 },
        position: a.selected[0].position,
        size: a.selected[0].size,
        rotation: 30,
    })
    tool.finish(p, new PointerEvent("pointerup"))
    expect(a.commit).toHaveBeenCalledExactlyOnceWith({ action: "edit", targets: [{ id: "a", revision: 2 }], patch: { rotation: 30 } })
    tool.start(knob, new PointerEvent("pointerdown"))
    tool.move(p, new PointerEvent("pointermove"))
    a.items = [{ ...a.selected[0], revision: 3, size: { width: 2, height: 2 } }, a.items[1]]
    expect(stale()).toBe(true)
})
it("trocar o recorte em outra aba cancela o redimensionamento em curso", () => {
    const { tool, a, stale } = handles()
    tool.start(handle, new PointerEvent("pointerdown"))
    tool.move({ x: 168, y: 91 }, new PointerEvent("pointermove"))
    a.items = [{ ...a.selected[0], revision: 2, circle: true }, a.items[1]]
    expect(stale()).toBe(true)
    a.items = [{ ...a.selected[0], revision: 2 }, a.items[1]]
    expect(stale()).toBe(false)
})
it("Esc cancela o gesto da alça sem gravar e encerra a prévia", () => {
    const { tool, state, a } = handles()
    tool.start(handle, new PointerEvent("pointerdown"))
    tool.move({ x: 170, y: 170 }, new PointerEvent("pointermove"))
    tool.key!(new KeyboardEvent("keydown", { key: "Escape" }))
    expect(state.local).toEqual([])
    expect(state.hint).toBeUndefined()
    expect(a.send).toHaveBeenLastCalledWith(expect.anything(), true)
    tool.finish({ x: 170, y: 170 }, new PointerEvent("pointerup"))
    expect(a.commit).not.toHaveBeenCalled()
})
it("voltar ao mesmo tamanho ou ângulo não grava e encerra a prévia", () => {
    const { tool, state, a } = handles()
    tool.start(handle, new PointerEvent("pointerdown"))
    tool.move({ x: 90, y: 75 }, new PointerEvent("pointermove"))
    expect(a.send).toHaveBeenLastCalledWith(expect.objectContaining({ action: "transform" }))
    tool.finish({ x: 90, y: 75 }, new PointerEvent("pointerup"))
    expect(a.commit).not.toHaveBeenCalled()
    expect(a.send).toHaveBeenLastCalledWith(expect.anything(), true)
    expect(state.local).toEqual([])
    tool.start(knob, new PointerEvent("pointerdown"))
    tool.move({ x: 40, y: -40 }, new PointerEvent("pointermove"))
    tool.move({ x: 36, y: knob.y }, new PointerEvent("pointermove"))
    expect(a.send).toHaveBeenLastCalledWith(expect.objectContaining({ action: "transform" }), true)
    tool.finish({ x: 36, y: knob.y }, new PointerEvent("pointerup"))
    expect(a.commit).not.toHaveBeenCalled()
})
it("revogação invalida o grupo, cancelamento limpa prévia e seleção aceita Ctrl", () => {
    const { tool, a, stale, state } = setup()
    tool.start(t.position, new PointerEvent("pointerdown"))
    tool.move({ x: 100, y: 0 }, new PointerEvent("pointermove"))
    a.items = [{ ...t, canMove: false }, a.items[1]]
    expect(stale()).toBe(true)
    tool.cancel()
    expect(state.local).toEqual([])
    expect(a.commit).not.toHaveBeenCalled()
    expect(a.send).toHaveBeenLastCalledWith(expect.anything(), true)
    tool.start(t.position, new PointerEvent("pointerdown", { ctrlKey: true }))
    expect(a.select).toHaveBeenLastCalledWith(["b"])
})
