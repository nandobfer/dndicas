/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { tokenTool } from "@/features/campaigns/tokens/interaction"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import { QueryClient } from "@tanstack/react-query"
import type { Campaign } from "@/features/campaigns/types"
import { newToken } from "@/features/campaigns/tokens/schema"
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
    expect(a.commit).toHaveBeenCalledWith(expect.objectContaining({ patch: { size: { width: 3, height: 3 } } }))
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
