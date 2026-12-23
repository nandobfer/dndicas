/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { tokenTool } from "@/features/campaigns/tokens/interaction"
import { newToken } from "@/features/campaigns/tokens/schema"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { latestBoard, pendingBoard } from "@/features/campaigns/tokens/reconciliation"
import { PendingMoves } from "@/features/campaigns/table/realtime/pending"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import { QueryClient } from "@tanstack/react-query"
import type { Campaign } from "@/features/campaigns/types"
import { spatialIndex } from "@/features/campaigns/barriers/collision"
import { newShape } from "@/features/campaigns/drawings/geometry"

const t = {
    ...newToken({ kind: "npc", npcId: "n", name: "Luz" }, "a", 1, { x: 35, y: 35 }, 1),
    color: "#ffffff",
    canMove: true,
    canFrame: false,
}
/** Parede vertical de `y` entre 0 e 100; o token de 70 encosta nela com o centro em `x - 35`. */
const wall = (x: number) => spatialIndex([{ a: { x, y: 0 }, b: { x, y: 100 } }])
function setup(editor?: import("@/features/campaigns/table/editor/interaction").Editor, walls?: ReturnType<typeof wall>) {
    const actions = {
        editor,
        walls,
        stamp: "inicial",
        items: [t],
        selected: [t],
        grid: initialGrid,
        owner: false,
        blocked: false,
        pan: false,
        select: vi.fn(),
        send: vi.fn(),
        commit: vi.fn(),
        escape: vi.fn(),
        shortcut: vi.fn(),
        warnPath: vi.fn(),
    }
    const tool = tokenTool(
        () => actions,
        vi.fn(),
        () => 1,
    )
    tool.tool.start({ x: 40, y: 40 }, new PointerEvent("pointerdown"))
    const move = (x: number, y: number) => tool.tool.move({ x, y }, new PointerEvent("pointermove", { shiftKey: true }))
    return { ...tool, actions, move }
}
it.each([true, false])("projeta a soltura livre além da prévia atrasada: sucesso=%s", async (success) => {
    const { actions, tool, move, movement } = setup()
    const request = Promise.withResolvers<{ revision: number }>()
    const queue = new PendingMoves(() => request.promise, vi.fn(), vi.fn())
    actions.commit.mockImplementation((cmd, position) => queue.push(cmd, position))
    const board = { version: 1, revision: 1, items: [t], conflicts: [], barriers: { stamp: "inicial", enabled: true, doors: [] } }
    move(110, 40)
    movement({ x: 70, y: 0 }, 1)
    tool.finish({ x: 130, y: 40 }, new PointerEvent("pointerup", { shiftKey: true }))
    expect(queue.project(board)?.items[0].position.x).toBe(125)
    expect(queue.project({ ...board, barriers: { ...board.barriers, stamp: "nova" } })?.items[0].position.x).toBe(35)
    if (success) {
        board.items = [{ ...t, revision: 2, position: { x: 125, y: 35 } }]
        request.resolve({ revision: 2 })
    } else request.reject()
    await vi.waitFor(() => expect(queue.entries).toHaveLength(0))
    expect(queue.project(board)?.items[0].position.x).toBe(success ? 125 : 35)
})
it("encaixa o último trecho autorizado ao soltar contra uma parede", async () => {
    const { actions, tool, move, movement } = setup()
    const request = Promise.withResolvers<{ revision: number }>()
    const queue = new PendingMoves(() => request.promise, vi.fn(), vi.fn())
    actions.commit.mockImplementation((cmd, position) => queue.push(cmd, position))
    const board = { version: 1, revision: 1, items: [t], conflicts: [], barriers: { stamp: "inicial", enabled: true, doors: [] } }
    move(140, 40)
    move(210, 40)
    movement({ x: 100, y: 0 }, 1, true)
    tool.finish({ x: 210, y: 40 }, new PointerEvent("pointerup"))
    expect(queue.entries[0].cmd).toMatchObject({ position: { x: 135, y: 35 }, free: false, path: [{ x: 100, y: 0 }] })
    expect(queue.project(board)?.items[0].position.x).toBe(105)
    board.items = [{ ...t, revision: 2, position: { x: 105, y: 35 } }]
    request.resolve({ revision: 2 })
    await request.promise
    expect(queue.entries).toHaveLength(0)
    expect(queue.project(board)?.items[0].position.x).toBe(105)
})
it("encaixa antes do primeiro allowed mantendo o caminho bruto", () => {
    const { actions, tool } = setup()
    tool.finish({ x: 100, y: 40 }, new PointerEvent("pointerup"))
    expect(actions.commit).toHaveBeenCalledWith(expect.objectContaining({ position: { x: 95, y: 35 }, path: [{ x: 60, y: 0 }] }), {
        x: 105,
        y: 35,
    })
})
it.each([40, 55])("cancela a prévia sem gravar na origem (%i)", (x) => {
    const { actions, move, tool } = setup()
    move(130, 40)
    tool.finish({ x, y: 40 }, new PointerEvent("pointerup"))
    expect(actions.commit).not.toHaveBeenCalled()
    expect(actions.send).toHaveBeenLastCalledWith(expect.anything(), true)
})
it("descarta a segunda obstrução do caminho anterior sem perder o desvio autorizado", () => {
    const { actions, move, movement, state, tool } = setup()
    const room = new TableSession({ id: "c", me: { userId: "p" } } as Campaign, "s", 1, new QueryClient(), vi.fn())
    room.ready = true
    room.movement = movement
    const receive = (data: object) => room.receive({ session: "g", ...data } as Parameters<TableSession["receive"]>[0])
    actions.send.mockImplementation((cmd, end) => {
        if (end) return room.end()
        room.update(cmd)
        const g = room.gesture!
        g.last = 0
        if (!g.session) receive({ type: "reserved", requestId: g.requestId })
        else room.tick()
    })
    move(60, 40)
    move(180, 40)
    move(190, 40)
    const blocked = { type: "obstructed", count: 1, delta: { x: 20, y: 0 } }
    receive({ ...blocked, sequence: 2 })
    move(60, 210)
    receive({ ...blocked, sequence: 3 })
    receive({ type: "allowed", sequence: 4, count: 2, delta: { x: 20, y: 170 } })
    receive({ ...blocked, sequence: 2 })
    expect(state.local[0].position).toEqual({ x: 55, y: 205 })
    tool.finish({ x: 180, y: 210 }, new PointerEvent("pointerup"))
    expect(actions.commit.mock.calls[0][0].path[1]).toEqual({ x: 20, y: 170 })
})
function mixedSetup(walls?: ReturnType<typeof wall>) {
    const preview = vi.fn(),
        commit = vi.fn()
    const gesture = setup({
        items: [
            {
                id: "d",
                revision: 1,
                author: "p",
                shape: newShape("line", [
                    { x: 0, y: 0 },
                    { x: 20, y: 20 },
                ])!,
            },
        ],
        refs: [
            { type: "token", id: "a", revision: 1 },
            { type: "drawing", id: "d", revision: 1 },
        ],
        preview,
        commit,
        select: vi.fn(),
        edit: vi.fn(),
        canEdit: () => true,
        busy: false,
        snap: "center",
        warn: vi.fn(),
    }, walls)
    return { ...gesture, preview, commit }
}
it.each([0, 3])("mantém a seleção mista unida ao voltar à origem com autorização anterior em trânsito (%i px)", (offset) => {
    const { actions, move, tool, movement, state, preview, commit } = mixedSetup()
    const check = (delta: number) => {
        expect(state.local[0].position.x).toBe(t.position.x + delta)
        expect(preview.mock.calls.at(-1)?.[0][0].shape.points[0].x).toBe(delta)
    }
    move(43, 40)
    expect(actions.send).not.toHaveBeenCalled()
    move(110, 40)
    check(70)
    movement({ x: 70, y: 0 }, 1)
    move(180, 40)
    check(140)
    move(40 + offset, 40)
    expect(actions.send.mock.calls.at(-1)?.[0]).toMatchObject({
        position: t.position,
        path: [
            { x: 70, y: 0 },
            { x: 140, y: 0 },
            { x: offset, y: 0 },
        ],
    })
    check(0)
    movement({ x: 140, y: 0 }, 2)
    check(0)
    movement({ x: 0, y: 0 }, 3)
    check(0)
    tool.finish({ x: 40 + offset, y: 40 }, new PointerEvent("pointerup", { shiftKey: true }))
    expect(commit).not.toHaveBeenCalled()
})
it.each(["soltar", "cancelar"])("preserva a seleção mista ao voltar à origem com 900 amostras até %s", (end) => {
    const { actions, move, tool, movement, state, preview, commit } = mixedSetup()
    move(110, 40)
    movement({ x: 70, y: 0 }, 1)
    for (let i = 1; i < 900; i++) move(110 + i, 40)
    expect(actions.send.mock.calls.at(-1)?.[0].path).toHaveLength(900)
    move(40, 40)
    // O trecho além do limite não anda: token e desenho ficam juntos na última amostra.
    const check = () => {
        expect(state.local[0]?.position).toEqual({ x: 1004, y: 35 })
        expect(preview.mock.calls.at(-1)?.[0][0].shape.points[0]).toMatchObject({ x: 969, y: 0 })
    }
    check()
    movement({ x: 969, y: 0 }, 900)
    check()
    expect(actions.send).toHaveBeenCalledTimes(900)
    if (end === "cancelar") tool.cancel()
    else tool.finish({ x: 40, y: 40 }, new PointerEvent("pointerup"))
    expect(actions.editor?.warn).toHaveBeenCalledOnce()
    expect(commit).not.toHaveBeenCalled()
    expect(state.local).toEqual([])
    expect(preview).toHaveBeenLastCalledWith([])
})
it("volta token e desenho juntos ao deslocamento aceito quando a sala recusa a seleção mista", () => {
    const { move, movement, state, preview } = mixedSetup()
    const at = () => [state.local[0].position.x, preview.mock.calls.at(-1)?.[0][0].shape.points[0].x]
    move(110, 40)
    movement({ x: 70, y: 0 }, 1)
    move(250, 40)
    expect(at()).toEqual([245, 210])
    movement()
    expect(at()).toEqual([105, 70])
    move(260, 40)
    expect(at()).toEqual([105, 70])
    movement({ x: 220, y: 0 }, 2)
    expect(at()).toEqual([255, 220])
})
it.each(["depois", "antes"])("solta a seleção mista contra a parede com a recusa %s da soltura e grava para a sala parar no ponto aceito", (when) => {
    const { move, movement, tool, commit } = mixedSetup()
    move(110, 40)
    movement({ x: 70, y: 0 }, 1)
    move(250, 40)
    if (when === "depois") movement()
    tool.finish({ x: 250, y: 40 }, new PointerEvent("pointerup", { shiftKey: true }))
    // O grupo inteiro vai no comando; a sala encurta até o último ponto válido sem separar token e desenho.
    expect(commit).toHaveBeenCalledOnce()
    expect(commit.mock.calls[0][0]).toMatchObject({ action: "move", stamp: "inicial", path: expect.arrayContaining([{ x: 70, y: 0 }]) })
})
it("solta um token antes de a recusa chegar e grava o caminho inteiro para a sala parar no ponto aceito", () => {
    const { actions, move, movement, tool } = setup()
    move(60, 40)
    movement({ x: 20, y: 0 }, 1)
    move(180, 40)
    tool.finish({ x: 180, y: 40 }, new PointerEvent("pointerup", { shiftKey: true }))
    expect(actions.commit).toHaveBeenCalledOnce()
    expect(actions.commit.mock.calls[0][0].path.slice(0, 2)).toEqual([
        { x: 20, y: 0 },
        { x: 140, y: 0 },
    ])
})
it("envia só o trecho ainda não confirmado e retoma do ponto aceito pela sala", () => {
    const room = new TableSession({ id: "c", me: { userId: "p" } } as Campaign, "s", 1, new QueryClient(), vi.fn())
    const sent: { type: string; from?: number; value?: { path: { x: number }[] } }[] = []
    room.provider = { sendStateless: (s: string) => sent.push(JSON.parse(s)) } as never
    room.ready = true
    const receive = (data: object) => room.receive({ session: "g", ...data } as Parameters<TableSession["receive"]>[0])
    const cmd = (n: number) => ({
        action: "move" as const,
        free: true,
        stamp: "s",
        position: { x: n, y: 0 },
        targets: [{ id: "a", revision: 1 }],
        path: Array.from({ length: n }, (_, i) => ({ x: i + 1, y: 0 })),
    })
    const frame = (n: number) => {
        room.update(cmd(n))
        room.gesture!.last = 0
        room.tick()
        const last = sent.at(-1)!
        return [last.from, last.value?.path.map((p) => p.x)]
    }
    room.update(cmd(3))
    receive({ type: "reserved", requestId: room.gesture!.requestId })
    expect(sent.at(-1)).toMatchObject({ type: "frame", value: { path: [{ x: 1 }, { x: 2 }, { x: 3 }] } })
    expect(sent.at(-1)?.from).toBeUndefined()
    receive({ type: "allowed", sequence: 1, count: 3, delta: { x: 3, y: 0 } })
    expect(frame(5)).toEqual([3, [4, 5]])
    receive({ type: "obstructed", sequence: 2, count: 4, delta: { x: 4, y: 0 } })
    expect(frame(6)).toEqual([4, [5, 6]])
    // Resposta antiga não recua a confirmação.
    receive({ type: "allowed", sequence: 2, count: 1, delta: { x: 1, y: 0 } })
    expect(frame(7)).toEqual([4, [5, 6, 7]])
    // Caminho menor que o confirmado (corte local) volta a enviar tudo desde a origem.
    expect(frame(2)).toEqual([undefined, [1, 2]])
})
it("mantém o caminho bruto e projeta desenho e token juntos no encaixe autorizado", () => {
    const { actions, tool, movement, state, preview, commit } = mixedSetup()
    tool.move({ x: 100, y: 40 }, new PointerEvent("pointermove"))
    expect(actions.send.mock.calls[0][0]).toMatchObject({ position: { x: 105, y: 35 }, path: [{ x: 60, y: 0 }] })
    // Otimista: token e desenho andam juntos antes da resposta da sala.
    expect(state.local[0].position.x).toBe(105)
    expect(preview.mock.calls[0][0][0].shape.points[0].x).toBe(70)
    movement({ x: 70, y: 0 }, 1)
    expect(state.local[0].position.x).toBe(105)
    expect(preview.mock.calls[0][0][0].shape.points[0].x).toBe(70)
    tool.finish({ x: 100, y: 40 }, new PointerEvent("pointerup"))
    expect(commit.mock.calls[0][0].delta.x).toBe(70)
})
it("move o token na hora, segura no último ponto aceito após a recusa e libera ao contornar", () => {
    const { actions, state, tool, move, movement, obstructed } = setup()
    move(60, 40)
    expect(state.local[0].position).toEqual({ x: 55, y: 35 })
    movement({ x: 20, y: 0 }, 1)
    move(180, 40)
    expect(state.local[0].position).toEqual({ x: 175, y: 35 })
    movement()
    expect(obstructed()).toBe(true)
    expect(state.local[0].position).toEqual({ x: 55, y: 35 })
    expect(state.destination[0].position).toEqual({ x: 175, y: 35 })
    move(60, 210)
    // Segurado: não pisca do outro lado da parede enquanto a sala não libera o trecho novo.
    expect(state.local[0].position).toEqual({ x: 55, y: 35 })
    expect(state.destination[0].position).toEqual({ x: 55, y: 205 })
    movement({ x: 20, y: 0 }, 1)
    expect(state.local[0].position).toEqual({ x: 55, y: 35 })
    movement({ x: 20, y: 170 }, 2)
    expect(state.local[0].position).toEqual({ x: 55, y: 205 })
    move(180, 210)
    expect(state.local[0].position).toEqual({ x: 175, y: 205 })
    tool.finish({ x: 180, y: 40 }, new PointerEvent("pointerup", { shiftKey: true }))
    expect(actions.commit.mock.calls[0][0]).toMatchObject({
        stamp: "inicial",
        position: { x: 175, y: 35 },
        path: [
            { x: 20, y: 0 },
            { x: 20, y: 170 },
            { x: 140, y: 170 },
            { x: 140, y: 0 },
        ],
    })
})
it("solta sem Shift após a recusa e grava o ponto aceito que o encaixe devolveria à célula de origem", () => {
    const { actions, tool, move, movement } = setup()
    move(60, 40)
    movement({ x: 20, y: 0 }, 1)
    move(180, 40)
    movement({ x: 20, y: 0 }, 1, true)
    tool.finish({ x: 180, y: 40 }, new PointerEvent("pointerup"))
    expect(actions.commit).toHaveBeenCalledOnce()
    expect(actions.commit).toHaveBeenCalledWith(
        expect.objectContaining({ position: { x: 55, y: 35 }, free: true, path: [{ x: 20, y: 0 }] }),
        { x: 55, y: 35 },
    )
})
it("aplica a recusa com contagem zero: descarta a ponta aprovada e volta o token à origem do gesto", () => {
    const { state, move, movement, actions, tool } = setup()
    move(60, 40)
    movement({ x: 20, y: 0 }, 1)
    move(180, 40)
    expect(state.local[0].position).toEqual({ x: 175, y: 35 })
    // O mestre muda o tamanho sem mover: a sala descarta a ponta e responde sem delta.
    movement(undefined, 0, true)
    expect(state.local[0].position).toEqual({ x: 35, y: 35 })
    move(100, 40)
    expect(state.local[0].position).toEqual({ x: 35, y: 35 })
    // O caminho recomeça da origem: o primeiro trecho confirmado libera o token.
    movement({ x: 60, y: 0 }, 1)
    expect(state.local[0].position).toEqual({ x: 95, y: 35 })
    tool.finish({ x: 100, y: 40 }, new PointerEvent("pointerup", { shiftKey: true }))
    expect(actions.commit.mock.calls[0][0].path[0]).toEqual({ x: 60, y: 0 })
})
it("invalida a captura se o mestre muda a geometria e recusa percurso truncado", () => {
    const { actions, tool, move, stale } = setup()
    move(41, 50)
    actions.stamp = "alterada"
    expect(stale()).toBe(true)
    tool.cancel()
    const other = setup()
    for (let x = 0; x < 910; x++) other.move(x, 60)
    other.tool.finish({ x: 100, y: 60 }, new PointerEvent("pointerup"))
    expect(other.actions.warnPath).toHaveBeenCalledOnce()
    expect(other.actions.commit).not.toHaveBeenCalled()
})
it("uma resposta tardia não revela uma porta novamente nem antecipa a posição pendente", () => {
    const board = {
        sequence: 5,
        version: 1,
        revision: 1,
        conflicts: [],
        items: [t],
        barriers: { stamp: "nova", enabled: false, doors: [] },
    }
    const old = { ...board, sequence: 4, barriers: { ...board.barriers, stamp: "antiga" } }
    expect(latestBoard(board, old).barriers).toEqual(board.barriers)
    const pending = pendingBoard(board, {
        action: "move",
        stamp: "nova",
        targets: [{ id: "a", revision: 1 }],
        position: { x: 300, y: 0 },
        free: true,
    })
    expect(pending?.items[0].position).toEqual(t.position)
})
it("para na parede conhecida sem esperar a sala e segue quando o ponteiro a contorna", () => {
    const { actions, move, state } = setup(undefined, wall(200))
    const at = () => state.local[0].position
    move(150, 40)
    expect(at()).toEqual({ x: 145, y: 35 })
    move(300, 40)
    expect(at()).toEqual({ x: 145, y: 35 })
    // Direto do ponto parado, o trecho ainda cruza a parede; por baixo dela, não.
    move(300, 60)
    expect(at()).toEqual({ x: 145, y: 35 })
    move(150, 250)
    move(300, 250)
    expect(at()).toEqual({ x: 295, y: 245 })
    expect(actions.send.mock.calls.at(-1)?.[0].path).toEqual([
        { x: 110, y: 0 },
        { x: 110, y: 210 },
        { x: 260, y: 210 },
    ])
})
it.each([
    ["encaixado antes da parede", 125, false, 105],
    ["livre", 145, true, 145],
    // O encaixe em 175 cruzaria a parede em 200: vale o ponto parado.
    ["quando o encaixe cairia do outro lado", 145, false, 145],
])("soltar contra a parede grava o último ponto válido: %s", (_, stop, shiftKey, destination) => {
    const { actions, move, tool } = setup(undefined, wall(200))
    move(stop + 5, 40)
    move(300, 40)
    tool.finish({ x: 300, y: 40 }, new PointerEvent("pointerup", { shiftKey }))
    expect(actions.commit).toHaveBeenCalledOnce()
    expect(actions.commit.mock.calls[0]).toEqual([
        expect.objectContaining({ position: { x: stop, y: 35 }, path: [{ x: stop - 35, y: 0 }] }),
        { x: destination, y: 35 },
    ])
})
it("não grava quando a parede barra o token já na origem", () => {
    const { actions, move, tool, state } = setup(undefined, wall(75))
    move(300, 40)
    expect(state.local[0].position).toEqual(t.position)
    tool.finish({ x: 300, y: 40 }, new PointerEvent("pointerup", { shiftKey: true }))
    expect(actions.commit).not.toHaveBeenCalled()
})
it("a parede para a seleção mista inteira, e a soltura grava token e desenho no último ponto válido", () => {
    const { move, state, preview, tool, commit } = mixedSetup(wall(200))
    const at = () => [state.local[0].position.x, preview.mock.calls.at(-1)?.[0][0].shape.points[0].x]
    move(150, 40)
    move(300, 40)
    expect(at()).toEqual([145, 110])
    tool.finish({ x: 300, y: 40 }, new PointerEvent("pointerup", { shiftKey: true }))
    expect(commit).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ delta: { x: 110, y: 0 }, path: [{ x: 110, y: 0 }] }))
})
it("o mestre atravessa a parede", () => {
    const { actions, move, state } = setup(undefined, wall(200))
    actions.owner = true
    move(300, 40)
    expect(state.local[0].position.x).toBe(295)
})
