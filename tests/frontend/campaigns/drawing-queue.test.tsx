/** @vitest-environment happy-dom */
import { act, renderHook, waitFor } from "@testing-library/react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { useCampaignDrawings } from "@/features/campaigns/hooks/useCampaignDrawings"
import { TableContext, TableSession } from "@/features/campaigns/table/realtime/session"
import { newShape } from "@/features/campaigns/drawings/geometry"
import type { Command } from "@/features/campaigns/drawings/schema"
import type { Campaign } from "@/features/campaigns/types"

const toast = vi.hoisted(() => ({ error: vi.fn(), warning: vi.fn() }))
vi.mock("sonner", () => ({ toast }))
const campaign = { id: "c", me: { id: "m", userId: "u" }, accessVersion: 1 } as unknown as Campaign
const line = (x: number): Extract<Command, { action: "create" }> => ({ action: "create", shape: newShape("line", [{ x, y: 0 }, { x, y: 50 }])! })
type Reply = { revision: number; synced: boolean; item?: object }
const cleanup: (() => void)[] = []
beforeEach(() => void vi.clearAllMocks())
afterEach(() => cleanup.splice(0).forEach((off) => off()))
function setup(created = vi.fn()) {
    const client = new QueryClient(),
        room = new TableSession(campaign, "s", 1, client, vi.fn())
    room.ready = true
    client.setQueryData(["campaigns", "u", "c", "drawings", "table", "s", 1], { version: 1, revision: 1, items: [] })
    const replies: ReturnType<typeof Promise.withResolvers<Reply>>[] = []
    const command = vi.spyOn(room, "command").mockImplementation(() => {
        const reply = Promise.withResolvers<Reply>()
        replies.push(reply)
        return reply.promise as never
    })
    const hook = renderHook(({ paused }) => useCampaignDrawings(campaign, "s", 1, false, paused, created), {
        initialProps: { paused: false },
        wrapper: ({ children }) => (
            <QueryClientProvider client={client}>
                <TableContext.Provider value={room}>{children}</TableContext.Provider>
            </QueryClientProvider>
        ),
    })
    cleanup.push(() => {
        hook.unmount()
        client.clear()
    })
    const draw = (x: number) => act(async () => void hook.result.current.commit(line(x)))
    const save = (index: number) =>
        act(async () => replies[index].resolve({ revision: index + 2, synced: true, item: { id: `d${index}`, author: "m", revision: index + 2, shape: (command.mock.calls[index][1] as ReturnType<typeof line>).shape } }))
    const seen = () => hook.result.current.items.map((d) => d.shape.points[0].x)
    return { ...hook, room, command, replies, draw, save, seen, created }
}
describe("desenhos em sequência", () => {
    it("o segundo espera o primeiro, visível, e é enviado uma única vez", async () => {
        const { result, command, draw, save, seen, created } = setup()
        await draw(10)
        await waitFor(() => expect(command).toHaveBeenCalledOnce())
        await draw(20)
        await draw(30)
        expect(command).toHaveBeenCalledOnce()
        expect(result.current.unavailable).toBe(false)
        expect(result.current.blocked).toBe(true)
        await waitFor(() => expect(seen()).toEqual([10, 20, 30]))
        await save(0)
        await waitFor(() => expect(command).toHaveBeenCalledTimes(2))
        expect(seen()).toEqual([10, 20, 30])
        await save(1)
        await waitFor(() => expect(command).toHaveBeenCalledTimes(3))
        await save(2)
        await waitFor(() => expect(result.current.blocked).toBe(false))
        expect(seen()).toEqual([10, 20, 30])
        expect(command.mock.calls.map(([, cmd]) => (cmd as ReturnType<typeof line>).shape.points[0].x)).toEqual([10, 20, 30])
        expect(new Set(command.mock.calls.map((call) => call[2])).size).toBe(3)
        expect(created).toHaveBeenCalledTimes(3)
    })
    it("congela a autoria e o encerramento da prévia ao soltar", async () => {
        const { room, command, draw, save } = setup()
        const finish = vi.spyOn(room, "finalizePreview").mockReturnValueOnce({ session: "um", sequence: 3 }).mockReturnValueOnce({ session: "dois", sequence: 5 })
        room.setActing("token-a")
        await draw(10)
        room.setActing("token-b")
        await draw(20)
        room.setActing("token-c")
        expect(finish).toHaveBeenCalledTimes(2)
        await waitFor(() => expect(command).toHaveBeenCalledOnce())
        await save(0)
        await waitFor(() => expect(command).toHaveBeenCalledTimes(2))
        expect(command.mock.calls[0]).toEqual(["drawings", expect.objectContaining({ as: "token-a" }), expect.any(String), { session: "um", sequence: 3 }])
        expect(command.mock.calls[1]).toEqual(["drawings", expect.objectContaining({ as: "token-b" }), expect.any(String), { session: "dois", sequence: 5 }])
    })
    it("uma falha segura a fila; tentar de novo reenvia o mesmo pedido e depois o seguinte", async () => {
        const { result, command, replies, draw, save, seen } = setup()
        await draw(10)
        await waitFor(() => expect(command).toHaveBeenCalledOnce())
        await draw(20)
        await act(async () => replies[0].reject(Error("recusado")))
        await waitFor(() => expect(result.current.failed).toMatchObject({ action: "create" }))
        await draw(30)
        expect(command).toHaveBeenCalledOnce()
        await waitFor(() => expect(seen()).toEqual([20, 30]))
        expect(result.current.blocked).toBe(false)
        await act(async () => result.current.retry())
        await waitFor(() => expect(command).toHaveBeenCalledTimes(2))
        expect(command.mock.calls[1]).toEqual(command.mock.calls[0])
        await save(1)
        await waitFor(() => expect(command).toHaveBeenCalledTimes(3))
        expect(command.mock.calls[2][1]).toMatchObject({ shape: line(20).shape })
    })
    it("descartar remove só o que falhou", async () => {
        const { result, command, replies, draw } = setup()
        await draw(10)
        await waitFor(() => expect(command).toHaveBeenCalledOnce())
        await draw(20)
        await act(async () => replies[0].reject(Error("recusado")))
        await waitFor(() => expect(result.current.failed).toBeTruthy())
        await act(async () => result.current.discard())
        await waitFor(() => expect(command).toHaveBeenCalledTimes(2))
        expect(command.mock.calls[1][1]).toMatchObject({ shape: line(20).shape })
        expect(result.current.failed).toBeUndefined()
    })
    it("só a criação entra na fila, e nada é aceito com a mesa pausada", async () => {
        const { result, command, draw, rerender } = setup()
        await draw(10)
        await waitFor(() => expect(command).toHaveBeenCalledOnce())
        await act(async () => void result.current.commit({ action: "clear", all: false, revision: 1 }))
        expect(result.current.items).toHaveLength(1)
        rerender({ paused: true })
        expect(result.current.unavailable).toBe(true)
        await draw(20)
        expect(result.current.items).toHaveLength(1)
        expect(command).toHaveBeenCalledOnce()
    })
    it("avisa quando a mesa muda com desenhos ainda na fila", async () => {
        const { command, draw, unmount } = setup()
        await draw(10)
        await waitFor(() => expect(command).toHaveBeenCalledOnce())
        await draw(20)
        unmount()
        expect(toast.warning).toHaveBeenCalledExactlyOnceWith(expect.stringContaining("A mesa mudou antes de salvar"))
    })
})
