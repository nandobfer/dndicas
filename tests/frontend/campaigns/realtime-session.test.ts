/** @vitest-environment happy-dom */
import { afterEach, describe, expect, it, vi } from "vitest"
import { QueryClient } from "@tanstack/react-query"
import { TableContext, TableSession, interpolate, useTableSession } from "@/features/campaigns/table/realtime/session"
import { useCampaignTokens } from "@/features/campaigns/hooks/useCampaignTokens"
import { QueryClientProvider } from "@tanstack/react-query"
import { createElement } from "react"
import { act, renderHook, waitFor } from "@testing-library/react"
import { PendingMoves } from "@/features/campaigns/table/realtime/pending"
import type { Campaign } from "@/features/campaigns/types"
import type { Board } from "@/features/campaigns/tokens/schema"
import { DrawnTokens, isTransformEdit } from "@/features/campaigns/tokens/reconciliation"
import { api } from "@/lib/api"
vi.mock("@/lib/api", () => ({ api: { post: vi.fn(), get: vi.fn() } }))
const move = (...ids: string[]) => ({
    action: "move" as const,
    position: { x: 32, y: 99 },
    free: true,
    targets: ids.map((id) => ({ id, revision: 1 })),
})
it.each([false, true])("espera a revisão no cache real antes da segunda soltura (ajuste=%s)", async (adjusted) => {
    const client = new QueryClient()
    const campaign = { id: "c", me: { id: "m", userId: "u" } } as Campaign
    const room = new TableSession(campaign, "s", 1, client, vi.fn())
    room.ready = true
    const board = (revision: number, x: number) => ({
        version: 1,
        revision,
        conflicts: [],
        items: [{ id: "a", canMove: true, revision, position: { x, y: 35 } }],
    })
    client.setQueryData(room.key, board(1, 35))
    const ack = Promise.withResolvers<{ revision: number; synced: boolean }>()
    const command = vi.spyOn(room, "command").mockReturnValueOnce(ack.promise).mockResolvedValue({ revision: 3, synced: true })
    const { result, unmount } = renderHook(() => useCampaignTokens(campaign, "s", false, 1, false), {
        wrapper: ({ children }) =>
            createElement(QueryClientProvider, { client }, createElement(TableContext.Provider, { value: room }, children)),
    })
    const drop = (x: number) => act(() => result.current.commit({ ...move("a"), free: false, position: { x: x - 5, y: 35 } }, { x, y: 35 }))
    drop(105)
    drop(175)
    await act(async () => ack.resolve({ revision: 2, synced: true }))
    expect(command).toHaveBeenCalledOnce()
    expect(result.current.data?.items[0].position.x).toBe(175)
    await act(async () => {
        client.setQueryData(room.key, board(2, adjusted ? 95 : 105))
    })
    if (!adjusted) {
        await waitFor(() => expect(command).toHaveBeenCalledTimes(2))
        expect(command.mock.calls[1][1]).toMatchObject({ targets: [{ id: "a", revision: 2 }] })
        expect(result.current.data?.items[0].position.x).toBe(175)
        await act(async () => {
            client.setQueryData(room.key, board(3, 175))
        })
    }
    await waitFor(() => expect(result.current.moving).toBe(false))
    expect(command).toHaveBeenCalledTimes(adjusted ? 1 : 2)
    expect(result.current.data?.items[0].position.x).toBe(adjusted ? 95 : 175)
    unmount()
    client.clear()
})
it("mantém o tamanho da alça após soltar até o quadro novo chegar", async () => {
    const client = new QueryClient()
    const campaign = { id: "c", me: { id: "m", userId: "u" } } as Campaign
    const room = new TableSession(campaign, "s", 1, client, vi.fn())
    room.ready = true
    const board = (revision: number, width: number) => ({
        version: 1,
        revision,
        conflicts: [],
        items: [{ id: "a", canMove: true, revision, rotation: 0, position: { x: width * 35, y: width * 35 }, size: { width, height: width } }],
    })
    client.setQueryData(room.key, board(1, 1))
    const command = vi.spyOn(room, "command").mockResolvedValue({ revision: 2, synced: true })
    const { result, unmount } = renderHook(() => useCampaignTokens(campaign, "s", false, 1, false), {
        wrapper: ({ children }) =>
            createElement(QueryClientProvider, { client }, createElement(TableContext.Provider, { value: room }, children)),
    })
    act(() => result.current.commit({ action: "edit", targets: [{ id: "a", revision: 1 }], patch: { size: { width: 2, height: 2 }, position: { x: 70, y: 70 } } }))
    expect(command).toHaveBeenCalledOnce()
    expect(result.current.data?.items[0].size.width).toBe(2)
    await act(async () => {})
    expect(result.current.data?.items[0].size.width).toBe(2)
    await act(async () => {
        client.setQueryData(room.key, board(2, 2))
    })
    await waitFor(() => expect(result.current.moving).toBe(false))
    expect(result.current.data?.items[0]).toMatchObject({ revision: 2, size: { width: 2 } })
    unmount()
    client.clear()
})
it("atualiza nome e cor do cursor sem recriar a conexão", () => {
    const connect = vi.spyOn(TableSession.prototype, "connect").mockReturnValue(() => {})
    const client = new QueryClient()
    const campaign = (primaryColor: string) =>
        ({ id: "c", me: { id: "m", userId: "u" }, members: [{ id: "q", name: primaryColor, primaryColor }] }) as unknown as Campaign
    try {
        const h = renderHook((c: Campaign) => useTableSession(c, "s", 1), {
            initialProps: campaign("#111111"),
            wrapper: ({ children }) => createElement(QueryClientProvider, { client }, children),
        })
        const room = h.result.current.room!
        room.paint = vi.fn()
        h.rerender(campaign("#222222"))
        expect(h.result.current.room).toBe(room)
        expect(room.campaign.members[0]).toMatchObject({ primaryColor: "#222222", name: "#222222" })
        expect(room.paint).toHaveBeenCalled()
        expect(connect).toHaveBeenCalledOnce()
        h.unmount()
    } finally {
        connect.mockRestore()
    }
})
it("interpola sem extrapolar antes nem depois da janela", () => {
    const a = { x: -2, y: 4 },
        b = { x: 12, y: -4 }
    expect(interpolate(a, b, -10)).toEqual(a)
    expect(interpolate(a, b, 32.5)).toEqual({ x: 5, y: 0 })
    expect(interpolate(a, b, 100)).toEqual(b)
})
it("aplica lotes da mesa juntos e limpa o gesto apenas na saída da última aba", () => {
    const client = new QueryClient()
    const room = new TableSession({ id: "a", me: { userId: "b" } } as Campaign, "scene", 5, client, vi.fn())
    const receive = (packet: object) => room.receive(packet as Parameters<TableSession["receive"]>[0])
    receive({ type: "boardPart", part: [{ id: "first" }] })
    expect(client.getQueryData(room.key)).toBeUndefined()
    receive({ type: "board", board: { items: [{ id: "last" }], version: 5 } })
    expect(client.getQueryData<Board>(room.key)?.items.map((i) => i.id)).toEqual(["first", "last"])
    const roster = (...tabs: string[]) => receive({ type: "roster", members: tabs.map((id) => ({ id, member: "player" })) })
    roster("1", "2")
    receive({ type: "frame", member: "player", items: [{ id: "first", position: { x: 0, y: 0 } }] })
    roster("2")
    expect(room.frames()).toHaveLength(1)
    roster()
    expect(room.frames()).toHaveLength(0)
})
it("aguarda só os alvos compartilhados e interrompe a cadeia recusada", async () => {
    const first = Promise.withResolvers<{ revision: number }>(),
        second = Promise.withResolvers<{ revision: number }>(),
        failure = vi.fn()
    const send = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce({ revision: 2 }).mockReturnValueOnce(second.promise)
    const queue = new PendingMoves(send, vi.fn(), failure)
    queue.push(move("a"))
    queue.push(move("a", "b"))
    queue.push(move("b"))
    queue.push(move("c"))
    expect(send.mock.calls.map(([m]) => m.targets[0].id)).toEqual(["a", "c"])
    first.resolve({ revision: 3 })
    await first.promise
    expect(send.mock.calls[2][0].targets).toEqual([
        { id: "a", revision: 3 },
        { id: "b", revision: 1 },
    ])
    second.reject(Error())
    await second.promise.catch(() => {})
    expect(failure).toHaveBeenCalledOnce()
    expect(send).toHaveBeenCalledTimes(3)
    expect(queue.entries).toHaveLength(0)
})
it.each([false, true])("segura o destino após ACK e reconcilia ajuste=%s antes do próximo envio", async (adjusted) => {
    const token = { id: "a", revision: 1, position: { x: 0, y: 0 }, canMove: true } as Board["items"][number]
    const board = { items: [token], version: 1, revision: 1, conflicts: [] }
    const ready = Promise.withResolvers<Board>()
    const send = vi.fn().mockResolvedValue({ revision: 2 }),
        failed = vi.fn()
    const queue = new PendingMoves(send, vi.fn(), failed, () => ready.promise)
    queue.push(move("a"), undefined, board)
    await Promise.resolve()
    expect(queue.project(board)?.items[0].position).toEqual(move("a").position)
    queue.push({ ...move("a"), position: { x: 80, y: 99 } })
    expect(send).toHaveBeenCalledOnce()
    const official = { ...board, items: [{ ...token, revision: 2, position: adjusted ? { x: 22, y: 99 } : move("a").position }] }
    expect(queue.project(official)?.items[0].position.x).toBe(adjusted ? 22 : 80)
    ready.resolve(official)
    await vi.waitFor(() => expect(queue.entries).toHaveLength(0))
    expect(send).toHaveBeenCalledTimes(adjusted ? 1 : 2)
    expect(failed).toHaveBeenCalledTimes(adjusted ? 1 : 0)
    expect(queue.project(official)).toEqual(official)
})
const resize = (revision = 1) => ({
    action: "edit" as const,
    targets: [{ id: "a", revision }],
    patch: { size: { width: 2, height: 2 }, position: { x: 35, y: 35 } },
})
it("projeta tamanho e ângulo da prévia de quem gira ou redimensiona", () => {
    const token = { id: "a", revision: 1, position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, rotation: 0 } as Board["items"][number]
    const preview = { member: "gm", items: [{ id: "a", revision: 1, position: { x: 5, y: 5 }, size: { width: 2, height: 3 }, rotation: 45 }] }
    const drawn = (frame: object) => new DrawnTokens().compose([token], [frame as never], [])[0]
    expect(drawn(preview)).toMatchObject({ position: { x: 5, y: 5 }, size: { width: 2, height: 3 }, rotation: 45 })
    expect(drawn({ member: "gm", items: [{ id: "a", revision: 1, position: { x: 5, y: 5 } }] })).toMatchObject({
        size: { width: 1, height: 1 },
        rotation: 0,
    })
})
it("separa a edição das alças da edição do inspetor", () => {
    expect(isTransformEdit(resize())).toBe(true)
    expect(isTransformEdit({ action: "edit", targets: [{ id: "a", revision: 1 }], patch: { rotation: 45 } })).toBe(true)
    expect(isTransformEdit({ action: "edit", targets: [{ id: "a", revision: 1 }], patch: { name: "Lobo", rotation: 45 } })).toBe(false)
    expect(isTransformEdit({ ...resize(), targets: [{ id: "a", revision: 1 }, { id: "b", revision: 1 }] })).toBe(false)
})
it.each([false, true])("segura tamanho e posição da alça até a revisão confirmada (recusa=%s)", async (refused) => {
    const token = { id: "a", revision: 1, position: { x: 0, y: 0 }, size: { width: 1, height: 1 }, rotation: 0, canMove: true } as Board["items"][number]
    const board = { items: [token], version: 1, revision: 1, conflicts: [] }
    const ready = Promise.withResolvers<Board>(),
        ack = Promise.withResolvers<{ revision: number }>()
    const send = vi.fn().mockReturnValueOnce(ack.promise).mockResolvedValue({ revision: 3 }),
        failed = vi.fn()
    const queue = new PendingMoves(send, vi.fn(), failed, () => ready.promise)
    queue.push(resize(), undefined, board)
    queue.push(move("a"))
    expect(queue.project(board)?.items[0]).toMatchObject({ size: { width: 2, height: 2 } })
    if (refused) {
        ack.reject(Error("recusado"))
        await vi.waitFor(() => expect(failed).toHaveBeenCalledOnce())
        expect(failed.mock.calls[0][1]).toMatchObject({ action: "edit" })
        expect(queue.project(board)).toEqual(board)
        expect(send).toHaveBeenCalledOnce()
        return
    }
    ack.resolve({ revision: 2 })
    const official = { ...board, items: [{ ...token, revision: 2, size: { width: 2, height: 2 }, position: { x: 35, y: 35 } }] }
    ready.resolve(official)
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2))
    expect(send.mock.calls[1][0].targets).toEqual([{ id: "a", revision: 2 }])
    expect(failed).not.toHaveBeenCalled()
})
it("confirma sem HTTP com sala pronta e recupera o mesmo UUID em queda", async () => {
    const room = new TableSession({ id: "a", me: { userId: "b" }, accessVersion: 4 } as Campaign, "scene", 5, new QueryClient(), vi.fn())
    room.ready = true
    const send = vi.spyOn(room, "send").mockImplementation(() => {})
    const id = crypto.randomUUID(),
        p = room.command("tokens", move("i"), id)
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ operation: id }))
    room.pending.get(id)?.({ revision: 2, synced: true })
    await p
    expect(api.get).not.toHaveBeenCalled()
    expect(api.post).not.toHaveBeenCalled()
    vi.mocked(api.get).mockResolvedValueOnce({ data: { data: { result: { kind: "tokens", revision: 2 } } } })
    const retry = room.command("tokens", move("i"), id)
    room.disconnect()
    expect(await retry).toMatchObject({ revision: 2 })
    expect(api.post).not.toHaveBeenCalled()
    expect(api.get).toHaveBeenCalledWith(`/campaigns/a/table/operations/${id}`, { headers: { "X-Sync-Reason": "fallback" } })
    await expect(room.command("tokens", move("i"), crypto.randomUUID())).rejects.toThrow("reconexão")
    expect(api.get).toHaveBeenCalledOnce()
    expect(api.post).not.toHaveBeenCalled()
})
it("recupera a colagem gravada quando a resposta do POST de fallback se perde", async () => {
    vi.clearAllMocks()
    const room = new TableSession({ id: "a", me: { userId: "b" }, accessVersion: 4 } as Campaign, "scene", 5, new QueryClient(), vi.fn())
    room.ready = true
    vi.spyOn(room, "send").mockImplementation(() => {})
    const operation = crypto.randomUUID(),
        created = [{ type: "drawing", id: "new", revision: 2 }]
    const commits = new Map<string, object>()
    vi.mocked(api.get).mockImplementation(async (url) => ({ data: { data: { result: commits.get(url) } } }))
    vi.mocked(api.post).mockImplementationOnce(async (_url, _data, config) => {
        commits.set(`/campaigns/a/table/operations/${config?.headers?.["X-Operation"]}`, { kind: "group", revision: 2, created })
        throw Error("Resposta perdida")
    })
    const result = room.command(
        "group",
        { action: "paste", targets: [{ type: "drawing", id: "d", revision: 1 }], delta: { x: 20, y: 10 } },
        operation,
    )
    room.disconnect()
    await expect(result).resolves.toMatchObject({ created, synced: true })
    expect(api.post).toHaveBeenCalledOnce()
    expect(api.get).toHaveBeenCalledTimes(2)
    expect(commits.size).toBe(1)
})
it("declara por que o comando foi por HTTP: grande demais para a sala ou sem resposta dela (DND-108)", async () => {
    vi.clearAllMocks()
    const room = new TableSession({ id: "a", me: { userId: "b" }, accessVersion: 4 } as Campaign, "scene", 5, new QueryClient(), vi.fn())
    room.ready = true
    const send = vi.spyOn(room, "send").mockImplementation(() => {})
    vi.mocked(api.get).mockResolvedValue({ data: { data: { result: null } } })
    vi.mocked(api.post).mockResolvedValue({ data: { data: { kind: "group", revision: 2 } } })
    const reasons = () => vi.mocked(api.post).mock.calls.map(([, , config]) => config?.headers?.["X-Sync-Reason"])
    const paste = (count: number) => ({ action: "paste", targets: Array.from({ length: count }, (_, i) => ({ type: "drawing", id: `desenho-${i}`.padEnd(80, "x"), revision: 1 })), delta: { x: 1, y: 1 } })
    await room.command("group", paste(1000), crypto.randomUUID())
    expect(send).not.toHaveBeenCalled()
    expect(reasons()).toEqual(["oversize"])
    const lost = room.command("group", paste(1), crypto.randomUUID())
    room.disconnect()
    await lost
    expect(reasons()).toEqual(["oversize", "fallback"])
})
describe("a conferência dos comandos sem resposta tem limite (DND-108)", () => {
    /** Uma mesa sem HTTP, com a sala indo e voltando. `asked`: comandos conferidos, na ordem. */
    function table() {
        vi.useFakeTimers()
        vi.clearAllMocks()
        const room = new TableSession({ id: "a", me: { userId: "b" }, accessVersion: 4 } as Campaign, "scene", 5, new QueryClient(), vi.fn())
        const send = vi.spyOn(room, "send").mockImplementation(() => {})
        const back = (proof: string | undefined = "prova") => room.receive({ type: "roster", members: [], diceSince: 0, proof } as unknown as Parameters<typeof room.receive>[0])
        const down = () => vi.mocked(api.get).mockRejectedValue(Error("Sem rede"))
        const asked = () => vi.mocked(api.get).mock.calls.filter(([, config]) => (config?.headers as Record<string, string>)?.["X-Sync-Reason"] === "recheck").map(([url]) => url.split("/").at(-1))
        const lost = () => send.mock.calls.map(([message]) => message as { type: string; count: number }).filter(({ type }) => type === "lost").map(({ count }) => count)
        down()
        back()
        return {
            room, back, down, asked, lost,
            /** A sala volta, ou avisa de alguém, com a coleta desligada. */
            off: () => room.receive({ type: "roster", members: [], diceSince: 0 } as unknown as Parameters<typeof room.receive>[0]),
            async drop() {
                const operation = crypto.randomUUID()
                if (!room.ready) back()
                const sent = room.command("tokens", move("i"), operation).catch(() => {})
                room.disconnect()
                await sent
                return operation
            },
        }
    }
    afterEach(() => {
        vi.useRealTimers()
        vi.mocked(api.get).mockReset()
    })

    it("um de cada vez, com a prova da sala", async () => {
        const { room, drop, back, asked } = table()
        // Cada volta tenta um só: sem rede para ele, sem rede para os outros.
        const operations = [await drop(), await drop(), await drop()]
        const before = asked().length
        back()
        await vi.advanceTimersByTimeAsync(0)
        expect(asked()).toHaveLength(before + 1)
        room.disconnect()
        vi.mocked(api.get).mockClear()
        const answers: (() => void)[] = []
        vi.mocked(api.get).mockImplementation(() => new Promise((resolve) => answers.push(() => resolve({ data: { data: { result: null } } }))))
        back()
        for (let i = 1; i <= 3; i++) {
            expect(asked()).toHaveLength(i)
            answers.at(-1)!()
            await vi.advanceTimersByTimeAsync(0)
        }
        expect(asked().sort()).toEqual(operations.sort())
        expect(api.get).toHaveBeenCalledWith(expect.any(String), { headers: { "X-Sync-Reason": "recheck", "X-Sync-Proof": "prova" }, timeout: 10_000 })
        await vi.advanceTimersByTimeAsync(60_000)
        expect(asked()).toHaveLength(3)
    })

    it("desiste depois de três tentativas, espaçadas, e avisa a sala uma vez", async () => {
        const { drop, back, asked, lost } = table()
        const operation = await drop()
        back()
        await vi.advanceTimersByTimeAsync(4_999)
        expect(asked()).toEqual([operation])
        await vi.advanceTimersByTimeAsync(1)
        expect([asked().length, lost()]).toEqual([2, []])
        await vi.advanceTimersByTimeAsync(5_000)
        expect([asked().length, lost()]).toEqual([3, [1]])
        await vi.advanceTimersByTimeAsync(120_000)
        expect([asked().length, lost()]).toEqual([3, [1]])
    })

    it("fora do ar não consulta, e o que venceu sai da fila sem consulta", async () => {
        const { drop, back, asked, lost } = table()
        await drop()
        await vi.advanceTimersByTimeAsync(10 * 60_000 + 1)
        expect(asked()).toEqual([])
        back()
        await vi.advanceTimersByTimeAsync(0)
        expect([asked(), lost()]).toEqual([[], [1]])
    })

    it("desligar a coleta esvazia a fila, cancela a passada marcada e esquece a consulta em curso", async () => {
        const { room, drop, back, off, asked, lost } = table()
        await drop()
        back()
        await vi.advanceTimersByTimeAsync(0)
        // Passada marcada, com a sala no ar.
        expect(asked()).toHaveLength(1)
        off()
        await vi.advanceTimersByTimeAsync(60_000)
        room.disconnect()
        back()
        await vi.advanceTimersByTimeAsync(60_000)
        expect([asked().length, lost()]).toEqual([1, []])
        // Consulta em curso, com outro comando esperando.
        await drop()
        await drop()
        let fail!: () => void
        vi.mocked(api.get).mockImplementation(() => new Promise((_, reject) => (fail = () => reject(Error("Sem rede")))))
        back()
        const before = asked().length
        off()
        fail()
        await vi.advanceTimersByTimeAsync(0)
        room.disconnect()
        back()
        await vi.advanceTimersByTimeAsync(60_000)
        expect([asked().length, lost()]).toEqual([before, []])
    })

    it.each([
        ["Do Not Track", "doNotTrack", "1"],
        ["Global Privacy Control", "globalPrivacyControl", true],
    ])("%s: não confere nem avisa, e a recuperação do jogo continua", async (_, key, value) => {
        const { room, drop, back, asked, lost } = table()
        const prefer = () => Object.defineProperty(navigator, key, { value, configurable: true })
        try {
            // Ligada com a sala no ar e a próxima passada já marcada.
            await drop()
            back()
            await vi.advanceTimersByTimeAsync(0)
            expect(asked()).toHaveLength(1)
            prefer()
            await vi.advanceTimersByTimeAsync(60_000)
            expect([asked().length, lost()]).toEqual([1, []])
            vi.mocked(api.get).mockClear()
            // E desde o começo.
            await drop()
            back()
            await vi.advanceTimersByTimeAsync(11 * 60_000)
            expect([asked(), lost()]).toEqual([[], []])
            // Consulta e reenvio por HTTP seguem iguais, sem a prova.
            const operation = crypto.randomUUID()
            vi.mocked(api.get).mockClear().mockResolvedValue({ data: { data: { result: null } } })
            vi.mocked(api.post).mockClear().mockResolvedValue({ data: { data: { operation, revision: 2 } } })
            const sent = room.command("tokens", move("i"), operation)
            room.disconnect()
            await expect(sent).resolves.toMatchObject({ operation })
            expect(vi.mocked(api.get).mock.calls.map(([url, config]) => [url.split("/").at(-1), config?.headers])).toEqual([[operation, { "X-Sync-Reason": "fallback" }]])
            const headers = vi.mocked(api.post).mock.calls[0]![2]!.headers as Record<string, unknown>
            expect(headers).toMatchObject({ "X-Operation": operation, "X-Sync-Reason": "fallback" })
            expect(headers).not.toHaveProperty("X-Sync-Proof")
        } finally {
            Reflect.deleteProperty(navigator, key)
        }
        // Sem a preferência, volta a conferir.
        vi.mocked(api.get).mockReset().mockRejectedValue(Error("Sem rede"))
        const operation = await drop()
        back()
        await vi.advanceTimersByTimeAsync(0)
        expect(asked()).toEqual([operation])
    })

    it.each([
        ["Do Not Track", "doNotTrack", "1"],
        ["Global Privacy Control", "globalPrivacyControl", true],
    ])("%s ligado e desligado sem a sala cair: o próximo comando sem resposta ainda é conferido", async (_, key, value) => {
        const { room, drop, back, asked } = table()
        const first = await drop()
        back()
        await vi.advanceTimersByTimeAsync(0)
        expect(asked()).toEqual([first])
        // A passada marcada vence com a preferência ligada.
        Object.defineProperty(navigator, key, { value, configurable: true })
        try {
            await vi.advanceTimersByTimeAsync(5_000)
            expect(asked()).toEqual([first])
        } finally {
            Reflect.deleteProperty(navigator, key)
        }
        // A sala segue no ar e não responde ao comando; a consulta do jogo também falha.
        const second = crypto.randomUUID()
        const sent = room.command("tokens", move("i"), second).catch(() => {})
        await vi.advanceTimersByTimeAsync(9_000)
        await sent
        expect(room.ready).toBe(true)
        expect(asked()).toEqual([first])
        vi.mocked(api.get).mockResolvedValue({ data: { data: { result: null } } })
        await vi.advanceTimersByTimeAsync(5_000)
        expect(asked()).toEqual([first, first, second])
    })

    it("a fila tem teto: o mais antigo sai e entra na mesma soma", async () => {
        const { UNSETTLED_ITEMS, Unsettled } = await import("@/features/campaigns/table/realtime/unsettled")
        vi.useFakeTimers()
        let ready = false
        const ask = vi.fn(async () => true),
            lose = vi.fn()
        const queue = new Unsettled({ ready: () => ready, ask, lose })
        for (let i = 0; i < UNSETTLED_ITEMS + 2; i++) queue.add(`c${i}`)
        queue.add(`c${UNSETTLED_ITEMS}`)
        ready = true
        await queue.settle()
        expect(ask.mock.calls.flat()).toEqual(Array.from({ length: UNSETTLED_ITEMS }, (_, i) => `c${i + 2}`))
        expect(lose.mock.calls).toEqual([[2]])
        // Esvaziar descarta também a soma por avisar e a passada marcada.
        ready = false
        for (let i = 0; i < UNSETTLED_ITEMS + 2; i++) queue.add(`d${i}`)
        ready = true
        queue.add("d")
        expect(vi.getTimerCount()).toBe(1)
        queue.clear()
        expect(vi.getTimerCount()).toBe(0)
        await queue.settle()
        expect([ask.mock.calls.length, lose.mock.calls.length]).toEqual([UNSETTLED_ITEMS, 1])
    })
})
it("arrastar por vários quadros usa só a sala, sem HTTP, e solta com um cancelamento (DND-108)", () => {
    vi.useFakeTimers()
    try {
        vi.mocked(api.get).mockClear()
        vi.mocked(api.post).mockClear()
        const room = new TableSession({ id: "a", me: { userId: "b" }, accessVersion: 4 } as Campaign, "scene", 5, new QueryClient(), vi.fn())
        room.ready = true
        const send = vi.spyOn(room, "send").mockImplementation(() => {})
        const sample = (x: number) => ({ items: [{ id: "i", position: { x, y: 0 } }] }) as unknown as Parameters<TableSession["update"]>[0]
        room.update(sample(0))
        const { requestId } = send.mock.calls[0]![0] as { requestId: string }
        room.receive({ type: "reserved", requestId, session: "s", name: "Lia" } as unknown as Parameters<TableSession["receive"]>[0])
        for (let step = 1; step <= 30; step++) {
            room.update(sample(step))
            vi.advanceTimersByTime(50)
            room.tick()
        }
        room.end()
        const types = send.mock.calls.map(([packet]) => (packet as { type: string }).type)
        expect(types.filter((type) => type === "frame").length).toBeGreaterThanOrEqual(30)
        expect(types.filter((type) => type === "reserve")).toHaveLength(1)
        expect(types.at(-1)).toBe("cancel")
        expect(api.get).not.toHaveBeenCalled()
        expect(api.post).not.toHaveBeenCalled()
    } finally {
        vi.useRealTimers()
    }
})

it.each([true, false])("quadro repetido, atrasado ou de gesto encerrado não muda nada (com entrega=%s)", (counted) => {
    const client = new QueryClient(),
        room = new TableSession({ id: "a", me: { userId: "b" } } as Campaign, "scene", 1, client, vi.fn())
    const frame = (session: string, sequence: number, delivery: number, x?: number) =>
        room.receive({
            type: "frame", member: "m", session, sequence, ...(counted ? { delivery, generation: 0 } : {}),
            ...(x === undefined ? {} : { items: [{ id: "a", revision: 1, position: { x, y: 0 } }] }),
        } as unknown as Parameters<TableSession["receive"]>[0])
    const x = () => room.frames()[0]?.items[0].position.x
    frame("g", 2, 2, 20)
    frame("g", 1, 1, 10)
    expect(x()).toBe(20)
    frame("g", 4, 4)
    frame("g", 3, 3, 30)
    frame("g", 4, 4, 40)
    expect(x()).toBeUndefined()
    // O UUID não ordena os gestos: o encerramento atrasado do antigo não derruba o novo.
    frame("h", 1, 5, 50)
    frame("g", 4, 4)
    expect(x()).toBe(50)
    // Nem um movimento do antigo, mesmo com sequência que ainda não tinha chegado.
    frame("g", 5, 4, 60)
    expect(x()).toBe(50)
    // Depois de reconectar, a sala conta de novo.
    room.disconnect()
    frame("i", 1, 1, 70)
    expect(x()).toBe(70)
    client.clear()
})
it("sala anterior: gesto superado não volta e quadro repetido não reinicia a interpolação", () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1000 })
    const client = new QueryClient(),
        room = new TableSession({ id: "a", me: { userId: "b" } } as Campaign, "scene", 1, client, vi.fn())
    const receive = (m: object) => room.receive(m as Parameters<TableSession["receive"]>[0]),
        frame = (session: string, sequence: number, x?: number, revision = 1) =>
            receive({ type: "frame", member: "m", session, sequence, ...(x === undefined ? {} : { items: [{ id: "a", revision, position: { x, y: 0 } }] }) })
    const seen = () => room.frames().map((f) => [f.session, f.items[0]?.position.x, f.at])
    try {
        frame("g", 1, 10)
        frame("h", 1, 50)
        vi.setSystemTime(1030)
        frame("g", 2, 20)
        frame("h", 1, 50)
        expect(seen()).toEqual([["h", 50, 1000]])
        // Saiu da visão e voltou: o gesto é o mesmo.
        receive({ type: "frame", member: "m", session: "h", sequence: 2, items: [] })
        expect(seen()).toEqual([])
        frame("h", 3, 60)
        expect(seen()).toEqual([["h", 60, 1030]])
        // Outra aba tomou o lugar sem aparecer: o encerramento traz a sequência dela, menor.
        frame("h", 1)
        frame("h", 4, 70)
        expect(seen()).toEqual([])
        frame("i", 1, 80)
        room["arrivals"].end("i")
        room["moves"].clear()
        frame("i", 2, 90)
        expect(seen()).toEqual([])
        // Quem continua arrastando depois do lote já manda a revisão nova.
        frame("i", 3, 95, 2)
        expect(seen()).toEqual([["i", 95, 1030]])
    } finally {
        vi.useRealTimers()
        client.clear()
    }
})
it("sala anterior: gesto aposentado não volta nem depois de centenas de outros sobre a mesma revisão", () => {
    const client = new QueryClient(),
        room = new TableSession({ id: "a", me: { userId: "b" } } as Campaign, "scene", 1, client, vi.fn())
    const frame = (session: string, x?: number) =>
        room.receive({
            type: "frame", member: "m", session, sequence: x === undefined ? 2 : 1, ...(x === undefined ? {} : { items: [{ id: "a", revision: 1, position: { x, y: 0 } }] }),
        } as unknown as Parameters<TableSession["receive"]>[0])
    const seen = () => room.frames().map((f) => [f.session, f.items[0].position.x])
    // `g` foi cancelado; `s`, só superado pelo seguinte.
    frame("g", 10)
    frame("g")
    frame("s", 20)
    for (let i = 0; i < 300; i++) {
        frame(`n${i}`, i)
        frame(`n${i}`)
    }
    frame("h", 50)
    frame("g", 10)
    frame("s", 20)
    expect(seen()).toEqual([["h", 50]])
    room.disconnect()
    expect(room["arrivals"]["sessions"].size).toBe(0)
    client.clear()
})
it("a mensagem de movimento antiga não apaga a prévia de um arraste mais novo", () => {
    const client = new QueryClient(),
        room = new TableSession({ id: "a", me: { userId: "b" } } as Campaign, "scene", 1, client, vi.fn())
    const receive = (m: object) => room.receive(m as Parameters<TableSession["receive"]>[0])
    client.setQueryData(room.key, { version: 1, revision: 5, conflicts: [], items: [{ id: "a", revision: 5, position: { x: 0, y: 0 } }] })
    receive({ type: "frame", member: "m", session: "g", sequence: 1, items: [{ id: "a", revision: 5, position: { x: 9, y: 0 } }] })
    receive({ type: "move", member: "m", revision: 4, items: [{ id: "a", revision: 4, position: { x: 3, y: 0 } }] })
    expect(room.frames()).toHaveLength(1)
    expect(client.getQueryData<Board>(room.key)?.items[0].position.x).toBe(0)
    receive({ type: "move", member: "m", revision: 6, items: [{ id: "a", revision: 6, position: { x: 12, y: 0 } }] })
    expect(room.frames()).toHaveLength(0)
    expect(client.getQueryData<Board>(room.key)?.items[0].position.x).toBe(12)
    client.clear()
})
