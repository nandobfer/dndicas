/** @vitest-environment happy-dom */
import { render, screen, fireEvent, renderHook, act, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { DrawingOptions } from "@/features/campaigns/components/tools/DrawingOptions"
import { useTableEditor } from "@/features/campaigns/hooks/useTableEditor"
import { MeasureEngineContext } from "@/features/campaigns/hooks/useTableEngine"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import { classicCore } from "@/features/campaigns/engine/classic"
import { useTableTools } from "@/features/campaigns/hooks/useTableTools"
import { TableContext, TableSession, UnconfirmedOperation } from "@/features/campaigns/table/realtime/session"
import { CommandRefused, CONFIRM_WITHIN } from "@/features/campaigns/table/realtime/errors"
import { api } from "@/lib/api"
import { newShape } from "@/features/campaigns/drawings/geometry"
import { newToken, type Board } from "@/features/campaigns/tokens/schema"
import { fragments } from "@/features/campaigns/vision/reconciliation"
import type { DrawingBoard } from "@/features/campaigns/hooks/useCampaignDrawings"
import { drawingRef, tokenRef } from "@/features/campaigns/table/editor/selection"
import type { Campaign } from "@/features/campaigns/types"
import { expect, it, vi } from "vitest"
import { commands, shortcut } from "@/features/campaigns/table/editor/commands"
import { TableContextMenu } from "@/features/campaigns/components/tools/TableContextMenu"
import { shortcutMode } from "@/features/campaigns/tools/shortcuts"
import { MeasurementOptions } from "@/features/campaigns/components/tools/MeasurementOptions"
import { initialOptions } from "@/features/campaigns/tools/measurements"
import { initialGrid } from "@/features/campaigns/maps/schema"
it.each(["draw", "text", "note"] as const)("oferece um único encaixe em %s", (mode) => {
    render(
        <DrawingOptions
            mode={mode}
            drawKind="line"
            onKind={vi.fn()}
            onChange={vi.fn()}
            style={{ color: "#ffffff", stroke: 2, fill: false, opacity: 1, font: 16, rotation: 0 }}
            snap={{ value: "center", enabled: true, change: vi.fn() }}
        />,
    )
    expect(screen.getAllByText("Arestas")).toHaveLength(1)
})

type Message = Parameters<TableSession["receive"]>[0]
function setupEditor(stamp?: string, doors?: NonNullable<Parameters<typeof useTableEditor>[8]["doors"]>) {
    const client = new QueryClient(),
        canvas = document.createElement("canvas")
    const c = { id: "c", me: { id: "m", userId: "u" }, accessVersion: 1 } as Campaign
    const room = new TableSession(c, "s", 1, client, vi.fn())
    room.ready = true
    const command = vi.spyOn(room, "command").mockResolvedValue({ revision: 2, synced: true })
    const origin = { x: 0, y: 0 }
    const token = { ...newToken({ kind: "npc", npcId: "n", name: "A" }, "t", 1, origin, 1), canMove: true, canFrame: false, color: "#fff" }
    const drawing = { id: "d", revision: 1, author: "m", shape: newShape("line", [origin, { x: 20, y: 20 }])! }
    const toWorldClient = vi.fn((x: number, y: number) => ({ x, y }))
    type Args = Parameters<typeof useTableEditor>
    const control = { element: () => canvas, toWorldClient, cancel: vi.fn(), discard: vi.fn(), camera: () => ({ zoom: 1 }) } as unknown as Args[3]
    const state = {} as { tools: ReturnType<typeof useTableTools> }
    /** O que o último lote oficial trouxe. */
    const lot = { tokens: [token], drawings: [drawing], sequence: 1 }
    const engine = new TableEngine(async () => classicCore)
    const h = renderHook(
        () => {
            const tools = useTableTools(!stamp, "#fff", "pan")
            state.tools = tools
            return useTableEditor(c, 1, initialGrid, control, tools, [...lot.tokens], { items: [...lot.drawings], data: { sequence: lot.sequence } } as Args[6], false, { stamp, doors, leave: (run: () => void) => run() } as Args[8])
        },
        {
            wrapper: ({ children }) => (
                <QueryClientProvider client={client}>
                    <MeasureEngineContext.Provider value={engine}>
                        <TableContext.Provider value={room}>{children}</TableContext.Provider>
                    </MeasureEngineContext.Provider>
                </QueryClientProvider>
            ),
        },
    )
    /** Solta a seleção mista, como no fim de um arraste. */
    const drop = (delta = { x: 30, y: 40 }) => {
        const cmd = { action: "move" as const, targets: [tokenRef(token), drawingRef(drawing)], delta }
        engine.movementUsage.begin("classic")
        engine.movementUsage.sent(cmd, "classic")
        act(() => h.result.current.editor.commit(cmd))
    }
    const outcomes = () => engine.movementUsage.snapshot().classic
    return { ...h, lot, drop, outcomes, canvas, room, command, toWorldClient, token, drawing, control, state }
}
it.each(["pan", "draw", "measure"] as const)("em %s, o menu e a colagem não trocam a ferramenta", async (mode) => {
    const { result, canvas, command, state, control, drawing } = setupEditor()
    act(() => state.tools.setMode(mode))
    const right = (x: number) =>
        act(() => result.current.context({ target: canvas, clientX: x, clientY: 0, preventDefault: vi.fn() } as never))
    right(-25)
    expect(result.current.editor.refs.map((r) => r.id)).toEqual(["t"])
    expect(control!.discard).toHaveBeenCalledOnce()
    act(() => result.current.close())
    expect(state.tools.mode).toBe(mode)
    command.mockResolvedValueOnce({ revision: 2, synced: true, created: [drawingRef(drawing)] })
    act(() => result.current.editor.commit({ action: "duplicate", targets: [drawingRef(drawing)] }))
    await waitFor(() => expect(result.current.editor.refs.map((r) => r.id)).toEqual(["d"]))
    expect(state.tools.mode).toBe(mode)
})
it("Medir a partir daqui vale com a régua já ativa e se repete no mesmo ponto", () => {
    const { result, canvas, state } = setupEditor()
    act(() => state.tools.setMode("measure"))
    const seeds = [0, 1].map(() => {
        act(() => result.current.context({ target: canvas, clientX: 400, clientY: 300, preventDefault: vi.fn() } as never))
        act(() => result.current.options.find((o) => o.label === "Medir a partir daqui")!.run!())
        act(() => result.current.close())
        return state.tools.seed
    })
    expect(seeds[0]).toEqual({ mode: "measure", at: { x: 400, y: 300 } })
    expect(seeds[1]).toEqual(seeds[0])
    expect(seeds[1]).not.toBe(seeds[0])
    expect(state.tools.mode).toBe("measure")
})
it("exclui só tokens na hora, num único comando, e confirma quando há desenho na seleção", async () => {
    const { result, command, token, drawing } = setupEditor()
    const del = () => act(() => void result.current.shortcut(new KeyboardEvent("keydown", { code: "Delete", key: "Delete" })))
    act(() => result.current.editor.select([tokenRef(token), drawingRef(drawing)]))
    del()
    expect(result.current.confirm?.targets).toHaveLength(2)
    expect(command).not.toHaveBeenCalled()
    act(() => result.current.ask(undefined))
    act(() => result.current.editor.select([tokenRef(token)]))
    act(() => void result.current.shortcut(new KeyboardEvent("keydown", { code: "Backspace", key: "Backspace" })))
    expect(command).not.toHaveBeenCalled()
    del()
    expect(result.current.confirm).toBeUndefined()
    await waitFor(() =>
        expect(command).toHaveBeenCalledExactlyOnceWith(
            "group",
            expect.objectContaining({ action: "delete", targets: [tokenRef(token)] }),
            expect.any(String),
        ),
    )
})
it("projeta o cursor parado com a câmera atual ao colar", async () => {
    const { result, canvas, command, toWorldClient, drawing } = setupEditor()
    act(() => result.current.editor.select([drawingRef(drawing)]))
    act(() => result.current.common[0].run!())
    fireEvent.pointerMove(canvas, { clientX: 80, clientY: 90 })
    toWorldClient.mockImplementation((x, y) => ({ x: x + 120, y: y - 30 }))
    act(() => result.current.shortcut(new KeyboardEvent("keydown", { code: "KeyV", ctrlKey: true })))
    await waitFor(() =>
        expect(command).toHaveBeenCalledWith(
            "group",
            expect.objectContaining({ action: "paste", delta: { x: 190, y: 50 } }),
            expect.any(String),
        ),
    )
})
it("preserva o UUID da colagem durante a reconexão e recupera a confirmação sem reenviar", async () => {
    const { result, room, command, drawing } = setupEditor()
    command.mockRejectedValueOnce(new UnconfirmedOperation())
    const get = vi
        .spyOn(api, "get")
        .mockResolvedValueOnce({ data: { data: { result: null } } })
        .mockResolvedValueOnce({ data: { data: { result: { kind: "group", revision: 2, synced: true } } } })
    const paste = async () => {
        await act(async () => {
            result.current.editor.commit({ action: "paste", targets: [drawingRef(drawing)], delta: { x: 10, y: 0 } })
        })
        await waitFor(() => expect(result.current.working).toBe(false))
    }
    try {
        await paste()
        const operation = command.mock.calls[0][2]
        const url = `/campaigns/c/table/operations/${operation}`
        room.ready = false
        await paste()
        expect(get).toHaveBeenNthCalledWith(1, url, { headers: { "X-Sync-Reason": "fallback" } })
        expect(command).toHaveBeenCalledOnce()

        room.ready = true
        await paste()
        expect(get).toHaveBeenNthCalledWith(2, url, { headers: { "X-Sync-Reason": "fallback" } })
        expect(command).toHaveBeenCalledOnce()

        // A confirmação encerrou a pendência: uma nova colagem recebe outro UUID.
        await paste()
        expect(get).toHaveBeenCalledTimes(2)
        expect(command).toHaveBeenCalledTimes(2)
        expect(command.mock.calls[1][2]).not.toBe(operation)
    } finally {
        get.mockRestore()
    }
})
it("recupera A sem duplicar depois de confirmar a colagem de B", async () => {
    const { result, command, drawing } = setupEditor()
    command.mockRejectedValueOnce(new UnconfirmedOperation())
    const get = vi.spyOn(api, "get").mockResolvedValueOnce({ data: { data: { result: { kind: "group", revision: 2 } } } })
    const paste = async (id: string) => {
        await act(async () => {
            result.current.editor.commit({ action: "paste", targets: [drawingRef({ ...drawing, id })], delta: { x: 10, y: 0 } })
        })
        await waitFor(() => expect(result.current.working).toBe(false))
    }
    try {
        await paste("a")
        await paste("b")
        await paste("a")
        expect(get).toHaveBeenCalledWith(`/campaigns/c/table/operations/${command.mock.calls[0][2]}`, { headers: { "X-Sync-Reason": "fallback" } })
        expect(command).toHaveBeenCalledTimes(2)
        await paste("a")
        expect(command.mock.calls[2][2]).not.toBe(command.mock.calls[0][2])
    } finally {
        get.mockRestore()
    }
})
it("repete o mesmo UUID e deslocamento quando a confirmação fica indisponível", async () => {
    const { result, command, drawing } = setupEditor()
    const get = vi.spyOn(api, "get").mockResolvedValueOnce({ data: { data: { result: null } } })
    try {
        command.mockRejectedValueOnce(new UnconfirmedOperation())
        const paste = (x: number) =>
            act(() => result.current.editor.commit({ action: "paste", targets: [drawingRef(drawing)], delta: { x, y: 0 } }))
        paste(10)
        await waitFor(() => expect(command).toHaveBeenCalledOnce())
        await waitFor(() => expect(result.current.working).toBe(false))
        paste(20)
        await waitFor(() => expect(command).toHaveBeenCalledTimes(2))
        expect(command.mock.calls[1]).toEqual(command.mock.calls[0])
        expect(get).toHaveBeenCalledWith(`/campaigns/c/table/operations/${command.mock.calls[0][2]}`, { headers: { "X-Sync-Reason": "fallback" } })
    } finally {
        get.mockRestore()
    }
})
it.each([true, false])("mantém o destino até as duas projeções ou recusa (sucesso: %s)", async (ok) => {
    const { result, command, token, drawing, rerender } = setupEditor()
    const pending = Promise.withResolvers<{ revision: number; synced: boolean }>()
    command.mockReturnValueOnce(pending.promise)
    const delta = { x: 30, y: 40 }
    act(() => {
        result.current.editor.commit({ action: "move", targets: [tokenRef(token), drawingRef(drawing)], delta })
        result.current.editor.preview([])
    })
    expect(result.current.tokenItems[0].position).toEqual(delta)
    expect(result.current.preview[0].shape.points[0]).toEqual(delta)
    await waitFor(() => expect(command).toHaveBeenCalledOnce())
    if (ok) {
        await act(async () => pending.resolve({ revision: 2, synced: true }))
        token.revision = 2
        token.position = delta
        rerender()
        expect(result.current.tokenItems[0].position).toEqual(delta)
        expect(result.current.preview[0].shape.points[0]).toEqual(delta)
        drawing.revision = 2
        rerender()
    } else pending.reject(Error("recusado"))
    await waitFor(() => expect(result.current.working).toBe(false))
    expect(result.current.preview).toHaveLength(0)
    expect(result.current.tokenItems[0].position).toEqual(ok ? delta : { x: 0, y: 0 })
})
it("gravado sem quadro oficial, solta a projeção no prazo e relê a mesa", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
        const { result, room, token, drawing, drop, outcomes, rerender } = setupEditor()
        const resync = vi.spyOn(room, "resync").mockImplementation(() => {})
        drop()
        await act(async () => vi.advanceTimersByTimeAsync(CONFIRM_WITHIN - 1000))
        expect(result.current.tokenItems[0].position).toEqual({ x: 30, y: 40 })
        expect(resync).not.toHaveBeenCalled()
        await act(async () => vi.advanceTimersByTimeAsync(2000))
        expect(result.current.tokenItems[0].position).toEqual({ x: 0, y: 0 })
        expect(resync).toHaveBeenCalledOnce()
        expect(outcomes()).toMatchObject({ started: 1, confirmed: 0, uncertain: 1 })
        // O quadro que chega depois não conta outro desfecho.
        token.revision = drawing.revision = 2
        rerender()
        await act(async () => vi.advanceTimersByTimeAsync(CONFIRM_WITHIN))
        expect(outcomes()).toMatchObject({ confirmed: 0, uncertain: 1 })
        expect(resync).toHaveBeenCalledOnce()
    } finally {
        vi.useRealTimers()
    }
})
it("a seleção mista só conta como confirmada quando as duas revisões chegam", async () => {
    const { result, token, drawing, drop, outcomes, rerender } = setupEditor()
    drop()
    await waitFor(() => expect(result.current.tokenItems[0].position).toEqual({ x: 30, y: 40 }))
    token.revision = 2
    rerender()
    await act(async () => {})
    expect(outcomes()).toMatchObject({ started: 1, confirmed: 0 })
    drawing.revision = 2
    rerender()
    await waitFor(() => expect(outcomes()).toMatchObject({ confirmed: 1, uncertain: 0 }))
})
it.each(["Ver como", "nova conexão"])("alvo que some por %s não confirma a seleção mista", async (cause) => {
    const { result, room, token, lot, drop, outcomes, rerender } = setupEditor()
    drop()
    await waitFor(() => expect(result.current.working).toBe(true))
    // O ACK chegou e só o token tem revisão nova.
    token.revision = 2
    rerender()
    await act(async () => {})
    expect(outcomes()).toMatchObject({ confirmed: 0, uncertain: 0 })
    const { admission } = room
    if (cause === "Ver como") {
        room.campaign.me.role = "owner"
        room.observe("outro")
    } else room.disconnect()
    // O primeiro lote chega, e é desenhado, antes do roster.
    const board = { version: 1, revision: 5, sequence: 5, conflicts: [], items: [token], vision: { as: room.observing } } as unknown as Board
    for (const part of fragments({ replace: true, board, document: "AAA=", revision: 5 }, 1)) room.receive(part as unknown as Message)
    const read = <T,>(key: readonly unknown[]) => room.client.getQueryData<T>(key)!
    const drawings = read<DrawingBoard>(room.drawingKey)
    expect([room.admission, read<Board>(room.key).items.length, drawings.items, drawings.sequence]).toEqual([admission, 1, [], 5])
    Object.assign(lot, { drawings: drawings.items, sequence: drawings.sequence })
    rerender()
    await waitFor(() => expect(outcomes()).toMatchObject({ confirmed: 0, uncertain: 1 }))
    // Nem o roster nem a volta à própria visão mudam o desfecho já dado.
    if (cause === "Ver como") room.observe(undefined)
    else room.receive({ type: "roster", members: [], diceSince: 0 } as unknown as Message)
    rerender()
    await act(async () => {})
    expect(outcomes()).toMatchObject({ confirmed: 0, uncertain: 1 })
})
it("ir e voltar do Ver como antes do ACK não confirma pelo quadro da outra pessoa", async () => {
    const { room, command, token, lot, drop, outcomes, rerender } = setupEditor()
    const ack = Promise.withResolvers<{ revision: number; synced: boolean }>()
    command.mockReturnValueOnce(ack.promise)
    drop()
    room.campaign.me.role = "owner"
    room.observe("outro")
    token.revision = 2
    Object.assign(lot, { drawings: [], sequence: 2 })
    rerender()
    // O quadro da própria visão ainda não voltou.
    room.observe(undefined)
    rerender()
    await act(async () => ack.resolve({ revision: 2, synced: true }))
    await waitFor(() => expect(outcomes()).toMatchObject({ confirmed: 0, uncertain: 1 }))
})
it("alvo ausente espera o quadro que inclui o comando", async () => {
    const { token, lot, drop, outcomes, rerender } = setupEditor()
    drop()
    token.revision = 2
    lot.drawings = []
    rerender()
    await act(async () => {})
    expect(outcomes()).toMatchObject({ confirmed: 0, uncertain: 0 })
    // O lote do próprio comando retirou o desenho: foi solto onde a pessoa não vê.
    lot.sequence = 2
    rerender()
    await waitFor(() => expect(outcomes()).toMatchObject({ confirmed: 1, uncertain: 0 }))
})
it("alvo que some sem o quadro do comando vence o prazo e relê a mesa", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    try {
        const { room, token, lot, drop, outcomes, rerender } = setupEditor()
        const resync = vi.spyOn(room, "resync").mockImplementation(() => {})
        drop()
        token.revision = 2
        lot.drawings = []
        rerender()
        await act(async () => vi.advanceTimersByTimeAsync(CONFIRM_WITHIN + 1000))
        expect(outcomes()).toMatchObject({ confirmed: 0, uncertain: 1 })
        expect(resync).toHaveBeenCalledOnce()
    } finally {
        vi.useRealTimers()
    }
})
it("a recusa e a saída da mesa dão um só desfecho à seleção mista", async () => {
    const refused = setupEditor()
    refused.command.mockRejectedValueOnce(new CommandRefused())
    refused.drop()
    await waitFor(() => expect(refused.outcomes()).toMatchObject({ refused: 1 }))
    refused.unmount()
    expect(refused.outcomes()).toMatchObject({ refused: 1, uncertain: 0, confirmed: 0 })
    const left = setupEditor()
    left.drop()
    await act(async () => {})
    left.unmount()
    expect(left.outcomes()).toMatchObject({ uncertain: 1, confirmed: 0 })
})
it("projeta o grupo do jogador sem prévia e retira tudo ao perder controle", async () => {
    const { result, command, token, drawing, rerender } = setupEditor("v1")
    const pending = Promise.withResolvers<{ revision: number; synced: boolean }>()
    command.mockReturnValueOnce(pending.promise)
    const delta = { x:70, y:0 }
    act(() => result.current.editor.commit({action:"move",targets:[tokenRef(token),drawingRef(drawing)],delta,stamp:"v1",path:[delta]}))
    expect(result.current.tokenItems[0].position).toEqual(delta)
    expect(result.current.preview[0].shape.points[0]).toEqual(delta)
    token.canMove = false
    rerender()
    expect(result.current.tokenItems[0].position).toEqual(token.position)
    expect(result.current.preview).toHaveLength(0)
    await act(async () => pending.reject(Error("recusado")))
})
it("ações do menu e do teclado têm as mesmas permissões", async () => {
    const copy = vi.fn(),
        redo = vi.fn(),
        duplicate = vi.fn(),
        common = commands(copy, undefined, duplicate, undefined, undefined, redo)
    for (const code of ["KeyC", "KeyD", "KeyY"]) {
        const e = new KeyboardEvent("keydown", { code, ctrlKey: true })
        expect(shortcutMode(e, true)).toBeNull()
        expect(shortcut(common, e)).toBe(true)
    }
    expect(redo).toHaveBeenCalledOnce()
    expect(duplicate).toHaveBeenCalledOnce()
    expect(shortcut(common, new KeyboardEvent("keydown", { code: "Delete" }))).toBe(false)
    expect(shortcut(common, new KeyboardEvent("keydown", { code: "KeyC", metaKey: true, isComposing: true }))).toBe(false)
    render(<TableContextMenu point={{ x: 5, y: 5 }} actions={[]} common={common} close={vi.fn()} focus={vi.fn()} />)
    expect((await screen.findByRole("menuitem", { name: /Excluir/ })).getAttribute("aria-disabled")).toBe("true")
    fireEvent.click(screen.getByRole("menuitem", { name: /Copiar/ }))
    expect(copy).toHaveBeenCalledTimes(2)
})
it("abre as ações da porta no botão direito sem selecionar o token embaixo e fecha quando ela some (DND-119)", () => {
    const state = { present: true },
        open = vi.fn()
    const door = { id: "porta", a: { x: 0, y: -35 }, b: { x: 0, y: 35 }, open: false, locked: false, revision: 1 }
    const doors = {
        at: vi.fn((p: { x: number; y: number }) => (state.present && Math.hypot(p.x, p.y) <= 13 ? door : undefined)),
        options: vi.fn((id: string) => (state.present && id === door.id ? [{ label: "Abrir", run: open }] : undefined)),
    }
    const { result, canvas, rerender } = setupEditor(undefined, doors)
    const click = (x: number, y: number) =>
        act(() => result.current.context({ target: canvas, clientX: x, clientY: y, preventDefault: vi.fn() } as never))
    click(5, 5)
    expect(result.current.menu?.door).toBe("porta")
    expect(result.current.options.map((o) => o.label)).toEqual(["Abrir"])
    expect(result.current.editor.refs).toEqual([])
    result.current.options[0].run!()
    expect(open).toHaveBeenCalledOnce()
    act(() => result.current.close())
    click(20, 0)
    expect(result.current.menu?.door).toBeUndefined()
    expect(result.current.editor.refs.map((r) => r.id)).toEqual(["t"])
    act(() => result.current.close())
    click(5, 5)
    expect(result.current.menu?.door).toBe("porta")
    state.present = false
    rerender()
    expect(result.current.menu).toBeUndefined()
})
it("mostra o motivo do item desabilitado e não executa a ação", async () => {
    const close = vi.fn()
    render(
        <TableContextMenu
            point={{ x: 5, y: 5 }}
            actions={[{ label: "Abrir", reason: "Porta trancada" }]}
            common={[]}
            close={close}
            focus={vi.fn()}
        />,
    )
    const item = await screen.findByRole("menuitem", { name: /Abrir/ })
    expect(item.getAttribute("aria-disabled")).toBe("true")
    expect(item.textContent).toContain("Porta trancada")
    fireEvent.click(item)
    expect(close).not.toHaveBeenCalled()
})
it("mantém a régua temporária por padrão e oferece os três encaixes", () => {
    const change = vi.fn(),
        pin = vi.fn()
    render(
        <MeasurementOptions
            options={initialOptions}
            grid={initialGrid}
            onChange={vi.fn()}
            onPin={pin}
            snap={{ value: "center", enabled: true, change }}
        />,
    )
    fireEvent.click(screen.getByText("Arestas"))
    expect(change).toHaveBeenCalledWith("edges")
    fireEvent.click(screen.getByText("Manter como desenho"))
    expect(pin).toHaveBeenCalledWith(true)
})
