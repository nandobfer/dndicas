/** @vitest-environment happy-dom */
import { createElement, type ReactNode } from "react"
import { act, renderHook } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { expect, it, vi } from "vitest"
import { newShape } from "@/features/campaigns/drawings/geometry"
import type { Control } from "@/features/campaigns/components/maps/MapViewport"
import { useTableEditor } from "@/features/campaigns/hooks/useTableEditor"
import { useTokenInteraction } from "@/features/campaigns/hooks/useTokenInteraction"
import { useTableTools } from "@/features/campaigns/hooks/useTableTools"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { beginSelection, type Editor } from "@/features/campaigns/table/editor/interaction"
import { drawingRef, tokenRef } from "@/features/campaigns/table/editor/selection"
import { PendingMoves } from "@/features/campaigns/table/realtime/pending"
import { TableContext, TableSession } from "@/features/campaigns/table/realtime/session"
import { canGroup, followers, leaders, membersOf, shareGroups } from "@/features/campaigns/tokens/groups"
import { tokenTool } from "@/features/campaigns/tokens/interaction"
import * as renderer from "@/features/campaigns/tokens/renderer"
import { newToken, type Board, type View } from "@/features/campaigns/tokens/schema"
import type { Campaign } from "@/features/campaigns/types"
vi.mock("@/features/campaigns/tokens/renderer", { spy: true })
const token = (id: string, x: number, patch: Partial<View> = {}) =>
    ({
        ...newToken({ kind: "image", assetId: "x", name: id }, id, 1, { x, y: 35 }, 1),
        color: "#ffffff",
        canMove: true,
        canFrame: true,
        ...patch,
    }) as View
const grouped = (extra: Partial<View> = {}) => [token("a", 35, { groupId: "g" }), token("b", 105, { groupId: "g", ...extra }), token("c", 385)]
const event = (type: string, init?: PointerEventInit) => new PointerEvent(type, init)
function setup(items: View[], selected: View[] = [], patch: object = {}) {
    const a = {
        items,
        selected,
        grid: initialGrid,
        owner: true,
        blocked: false,
        pan: false,
        stamp: undefined as string | undefined,
        select: vi.fn(),
        send: vi.fn(),
        commit: vi.fn(),
        escape: vi.fn(),
        shortcut: vi.fn(),
        ...patch,
    }
    return { a, ...tokenTool(() => a, vi.fn(), () => 1) }
}
const xs = (items: View[]) => Object.fromEntries(items.map((t) => [t.id, t.position.x]))

it("resolve membros, condutores, acompanhantes e o que pode ser agrupado", () => {
    const [a, b, c] = grouped()
    const items = [a, b, c]
    expect(membersOf(items, a)).toEqual([a, b])
    expect(membersOf([a, c], a)).toEqual([])
    expect(leaders([b, a, c])).toEqual([b, c])
    // Só o primeiro (o arrastado) conduz mesmo travado; nos outros grupos um membro livre toma o lugar.
    expect(leaders([c, a, b], (t) => t !== a)).toEqual([c, b])
    expect(leaders([a, b], (t) => t !== a)).toEqual([a])
    expect(followers(items, [a])).toEqual([b])
    expect(followers(items, [c])).toEqual([])
    expect([canGroup([a]), canGroup([a, b]), canGroup([a, c]), canGroup([c, token("d", 0)])]).toEqual([false, false, true, true])
    expect(shareGroups([a, c]).map((t) => t.groupId)).toEqual([undefined, undefined])
    expect(shareGroups(items)).toEqual(items)
})
it("mostra o grupo inteiro no arraste e grava só o token pego", () => {
    const { tool, state, a } = setup(grouped({ canMove: false, locked: true }))
    tool.start({ x: 35, y: 35 }, event("pointerdown"))
    tool.move({ x: 125, y: 35 }, event("pointermove"))
    expect(xs(state.local)).toEqual({ a: 125, b: 195 })
    expect(xs(state.destination)).toEqual({ a: 105, b: 175 })
    tool.finish({ x: 125, y: 35 }, event("pointerup"))
    expect(a.commit).toHaveBeenCalledExactlyOnceWith({
        action: "move",
        position: { x: 105, y: 35 },
        free: false,
        targets: [{ id: "a", revision: 1 }],
    })
})
it("não inicia o arraste pelo membro travado", () => {
    const { tool, state, a } = setup(grouped({ canMove: false, locked: true }))
    tool.start({ x: 105, y: 35 }, event("pointerdown"))
    tool.finish({ x: 245, y: 35 }, event("pointerup"))
    expect(state.local).toEqual([])
    expect(a.commit).not.toHaveBeenCalled()
})
it("leva o grupo e o token avulso da mesma seleção com um alvo por grupo", () => {
    const items = grouped()
    const { tool, state, a } = setup(items, items)
    tool.start({ x: 105, y: 35 }, event("pointerdown"))
    tool.move({ x: 175, y: 35 }, event("pointermove"))
    expect(xs(state.local)).toEqual({ a: 105, b: 175, c: 455 })
    tool.finish({ x: 175, y: 35 }, event("pointerup"))
    expect(a.commit.mock.calls[0][0].targets.map((r: { id: string }) => r.id)).toEqual(["b", "c"])
})
it("solta da prévia o acompanhante que sai da visão, mas cancela se o grupo mudar", () => {
    const { tool, state, a, stale } = setup(grouped())
    const drag = () => {
        tool.start({ x: 35, y: 35 }, event("pointerdown"))
        tool.move({ x: 125, y: 35 }, event("pointermove"))
    }
    drag()
    // O servidor omite o grupo quando só um membro continua visível, sem mudar a revisão.
    a.items = [token("a", 35), token("c", 385)]
    expect(stale()).toBe(false)
    expect(xs(state.local)).toEqual({ a: 125 })
    tool.cancel!()
    a.items = grouped()
    drag()
    a.items = [token("a", 35, { revision: 2 }), token("b", 105, { revision: 2 }), token("c", 385)]
    expect(stale()).toBe(true)
})
it("arrasta o grupo junto de um desenho e manda um alvo por grupo", () => {
    const items = grouped()
    const drawing = { id: "d", revision: 1, author: "m", shape: newShape("line", [{ x: 0, y: 200 }, { x: 50, y: 200 }])! }
    const commit = vi.fn()
    const editor: Editor = {
        items: [drawing],
        refs: [tokenRef(items[0]), tokenRef(items[1]), drawingRef(drawing)],
        snap: { value: "center", enabled: false } as never,
        busy: false,
        select: vi.fn(),
        edit: vi.fn(),
        commit,
        canEdit: () => true,
        warn: vi.fn(),
        preview: vi.fn(),
    }
    const selection = beginSelection(editor, items, initialGrid, { x: 105, y: 35 }, 1, false, undefined, true)!
    if (selection.click) throw Error("esperava um arraste")
    expect(selection.group.map((t) => t.id)).toEqual(["b"])
    const moved = selection.move({ x: 205, y: 35 }, true, false)
    expect(moved.map((t) => [t.id, t.position.x])).toEqual([["b", 205], ["a", 135]])
    selection.move({ x: 205, y: 35 }, true, true)
    expect(commit.mock.calls[0][0].targets.map((r: { id: string }) => r.id)).toEqual(["b", "d"])
})
it("mostra aos outros os tokens da seleção mista do mestre antes da soltura", () => {
    const items = grouped()
    const drawing = { id: "d", revision: 1, author: "m", shape: newShape("line", [{ x: 0, y: 200 }, { x: 50, y: 200 }])! }
    const commit = vi.fn()
    const editor = {
        items: [drawing],
        refs: [tokenRef(items[0]), drawingRef(drawing)],
        snap: "center",
        busy: false,
        select: vi.fn(),
        edit: vi.fn(),
        commit,
        canEdit: () => true,
        warn: vi.fn(),
        preview: vi.fn(),
    } as unknown as Editor
    const { tool, a } = setup(items, [items[0]], { editor })
    tool.start({ x: 35, y: 35 }, event("pointerdown"))
    tool.move({ x: 135, y: 35 }, event("pointermove", { shiftKey: true }))
    expect(a.send).toHaveBeenLastCalledWith({ action: "move", position: { x: 135, y: 35 }, targets: [{ id: "a", revision: 1 }], free: true })
    expect(commit).not.toHaveBeenCalled()
    tool.finish({ x: 135, y: 35 }, event("pointerup", { shiftKey: true }))
    expect(commit).toHaveBeenCalledOnce()
    expect(a.send).toHaveBeenLastCalledWith(expect.anything(), true)
})
it("entrega à sala o comando da seleção mista antes de encerrar o gesto", async () => {
    const client = new QueryClient()
    const c = { id: "c", me: { id: "m", userId: "u" }, accessVersion: 1 } as Campaign
    const room = new TableSession(c, "s", 1, client, vi.fn())
    room.ready = true
    const sent = vi.spyOn(room, "send").mockImplementation(() => {})
    const types = () => sent.mock.calls.map(([m]) => (m as { type: string }).type)
    type Args = Parameters<typeof useTableEditor>
    const { result } = renderHook(
        () => useTableEditor(c, 1, initialGrid, null as Args[3], useTableTools(true, "#fff"), grouped(), { items: [] } as unknown as Args[6], false, {} as Args[8]),
        {
            wrapper: ({ children }: { children: ReactNode }) =>
                createElement(QueryClientProvider, { client }, createElement(TableContext.Provider, { value: room }, children)),
        },
    )
    room.update({ action: "move", targets: [{ id: "a", revision: 1 }], position: { x: 135, y: 35 }, free: true })
    room.gesture!.session = "g"
    sent.mockClear()
    await act(async () => {
        result.current.editor.commit({ action: "move", targets: [{ type: "token", id: "a", revision: 1 }], delta: { x: 100, y: 0 } })
        room.end()
        await vi.waitFor(() => expect(types()).toContain("cancel"))
    })
    expect(types()).toEqual(["command", "cancel"])
    // Fora da soltura mista, o encerramento sai na hora.
    room.update({ action: "move", targets: [{ id: "a", revision: 1 }], position: { x: 135, y: 35 }, free: true })
    room.gesture!.session = "h"
    room.end()
    expect(sent).toHaveBeenLastCalledWith(expect.objectContaining({ type: "cancel", session: "h" }))
    room.disconnect()
})
it.each([true, false])("contorna o grupo inteiro ao selecionar um membro, só para o mestre (%s)", (owner) => {
    const layers = new Map<string, (ctx: CanvasRenderingContext2D, f: object) => void>()
    const control = {
        invalidate: vi.fn(),
        cancel: vi.fn(),
        camera: () => ({ zoom: 1 }),
        element: () => document.createElement("div"),
        addTool: () => () => {},
        register: (slot: string, draw: (ctx: CanvasRenderingContext2D, f: object) => void) => {
            if (!layers.has(slot)) layers.set(slot, draw)
            return () => {}
        },
    } as unknown as Control
    const items = grouped()
    const { a } = setup(items, [items[0]], { owner })
    const outlined = vi.spyOn(renderer, "drawGroupMember").mockImplementation(() => {})
    vi.spyOn(renderer, "drawSelection").mockImplementation(() => {})
    const hook = renderHook(() => useTokenInteraction(control, a, []))
    layers.get("selection")!({ save() {}, restore() {}, setLineDash() {} } as unknown as CanvasRenderingContext2D, { camera: { zoom: 1 }, grid: initialGrid })
    expect(outlined.mock.calls.map(([, t]) => t.id)).toEqual(owner ? ["a", "b"] : [])
    hook.unmount()
    vi.restoreAllMocks()
})
it("com uma ação do menu em foco, contorna só os tokens que ela muda", () => {
    const layers = new Map<string, (ctx: CanvasRenderingContext2D, f: object) => void>()
    const control = {
        invalidate: vi.fn(),
        cancel: vi.fn(),
        camera: () => ({ zoom: 1 }),
        element: () => document.createElement("div"),
        addTool: () => () => {},
        register: (slot: string, draw: (ctx: CanvasRenderingContext2D, f: object) => void) => {
            if (!layers.has(slot)) layers.set(slot, draw)
            return () => {}
        },
    } as unknown as Control
    const items = [...grouped(), token("luz", 175, { groupId: "g", kind: "pseudo" } as Partial<View>)]
    const { a } = setup(items, [items[0]], { affected: ["a", "b"] })
    const affected = vi.spyOn(renderer, "drawAffected").mockImplementation(() => {}),
        outlined = vi.spyOn(renderer, "drawGroupMember").mockImplementation(() => {})
    vi.spyOn(renderer, "drawSelection").mockImplementation(() => {})
    const hook = renderHook((actions: typeof a) => useTokenInteraction(control, actions, []), { initialProps: a })
    const paint = () =>
        layers.get("selection")!({ save() {}, restore() {}, setLineDash() {} } as unknown as CanvasRenderingContext2D, { camera: { zoom: 1 }, grid: initialGrid })
    paint()
    expect(affected.mock.calls.map(([, t]) => t.id)).toEqual(["a", "b"])
    expect(outlined).not.toHaveBeenCalled()
    hook.rerender({ ...a, affected: undefined } as typeof a)
    affected.mockClear()
    paint()
    expect(affected).not.toHaveBeenCalled()
    expect(outlined.mock.calls.map(([, t]) => t.id)).toEqual(["a", "b", "luz"])
    hook.unmount()
    vi.restoreAllMocks()
})
it("segura o grupo no destino e encadeia o arraste seguinte por outro membro", async () => {
    const board = { items: grouped(), version: 1, revision: 1, conflicts: [] } as unknown as Board
    const ack = Promise.withResolvers<{ revision: number }>()
    const send = vi.fn().mockReturnValueOnce(ack.promise).mockReturnValue(new Promise(() => {}))
    const queue = new PendingMoves(send, vi.fn(), vi.fn())
    const move = (id: string, x: number) => ({ action: "move" as const, targets: [{ id, revision: 1 }], position: { x, y: 35 }, free: true })
    queue.push(move("a", 135), undefined, board)
    const shown = queue.project(board)!
    expect(xs(shown.items)).toEqual({ a: 135, b: 205, c: 385 })
    // O outro membro depende do primeiro movimento; o token avulso não.
    queue.push(move("b", 305), undefined, shown)
    queue.push(move("c", 485), undefined, shown)
    expect(send.mock.calls.map(([c]) => c.targets[0].id)).toEqual(["a", "c"])
    expect(xs(queue.project(board)!.items)).toEqual({ a: 235, b: 305, c: 485 })
    ack.resolve({ revision: 2 })
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(3))
    expect(send.mock.calls[2][0].targets).toEqual([{ id: "b", revision: 2 }])
})
it("devolve o grupo inteiro quando o movimento é recusado", async () => {
    const board = { items: grouped(), version: 1, revision: 1, conflicts: [] } as unknown as Board
    const failed = vi.fn()
    const queue = new PendingMoves(vi.fn().mockRejectedValue(Error("recusado")), vi.fn(), failed)
    queue.push({ action: "move", targets: [{ id: "a", revision: 1 }], position: { x: 135, y: 35 }, free: true }, undefined, board)
    await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce())
    expect(queue.project(board)).toEqual(board)
})
function menu(owner: boolean, selected: string[], drawing = false) {
    const client = new QueryClient(),
        canvas = document.createElement("canvas"),
        command = vi.fn()
    const c = { id: "c", me: { id: "m", userId: "u" }, accessVersion: 1 } as Campaign
    const room = new TableSession(c, "s", 1, client, vi.fn())
    type Args = Parameters<typeof useTableEditor>
    const control = { element: () => canvas, toWorldClient: (x: number, y: number) => ({ x, y }), cancel: vi.fn(), camera: () => ({ zoom: 1 }) } as unknown as Args[3]
    const items = grouped()
    const line = { id: "d", revision: 1, author: "m", shape: newShape("line", [{ x: 0, y: 200 }, { x: 50, y: 200 }])! }
    const { result } = renderHook(
        () => useTableEditor(c, 1, initialGrid, control, useTableTools(owner, "#fff"), items, { items: [line] } as Args[6], false, { token: command } as unknown as Args[8]),
        {
            wrapper: ({ children }: { children: ReactNode }) =>
                createElement(QueryClientProvider, { client }, createElement(TableContext.Provider, { value: room }, children)),
        },
    )
    const chosen = items.filter((t) => selected.includes(t.id))
    act(() => result.current.editor.select([...chosen.map(tokenRef), ...(drawing ? [drawingRef(line)] : [])]))
    act(() =>
        result.current.context({ target: canvas, clientX: chosen[0].position.x, clientY: 35, preventDefault: vi.fn() } as never),
    )
    const option = (label: string) => result.current.options.find((o) => o.label === label)
    return { option, command }
}
it("oferece agrupar e desagrupar ao mestre conforme a seleção", () => {
    const loose = menu(true, ["c"])
    expect([loose.option("Agrupar"), loose.option("Desagrupar")]).toEqual([undefined, undefined])
    const whole = menu(true, ["a", "b"])
    expect(whole.option("Agrupar")).toBeUndefined()
    whole.option("Desagrupar")!.run!()
    expect(whole.command).toHaveBeenCalledExactlyOnceWith({
        action: "ungroup",
        targets: [
            { id: "a", revision: 1 },
            { id: "b", revision: 1 },
        ],
    })
    expect(menu(true, ["a"]).option("Desagrupar")).toBeDefined()
    const merge = menu(true, ["a", "c"])
    expect(merge.option("Desagrupar")).toBeDefined()
    merge.option("Agrupar")!.run!()
    expect(merge.command).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ action: "group" }))
})
it("explica por que não agrupa com desenhos e não oferece nada ao jogador", () => {
    const mixed = menu(true, ["a", "c"], true)
    expect(mixed.option("Agrupar")).toMatchObject({ reason: "Tire os desenhos da seleção para agrupar." })
    expect(mixed.option("Agrupar")!.run).toBeUndefined()
    const player = menu(false, ["a", "c"])
    expect([player.option("Agrupar"), player.option("Desagrupar")]).toEqual([undefined, undefined])
})
