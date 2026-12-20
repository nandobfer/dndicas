/** @vitest-environment happy-dom */
import { expect, it, vi } from "vitest"
import { QueryClient } from "@tanstack/react-query"
import { TableSession } from "@/features/campaigns/table/realtime/session"
import type { Campaign } from "@/features/campaigns/types"
import { PendingMoves } from "@/features/campaigns/table/realtime/pending"

function setup() {
    const client = new QueryClient()
    const room = new TableSession({ id: "c", me: { userId: "u" } } as Campaign, "s", 1, client, vi.fn())
    const receive = (packet: object) => room.receive(packet as Parameters<TableSession["receive"]>[0])
    return { room, client, receive }
}
it("descarta o lote privado incompleto ao desconectar e substitui a projeção em uma única atualização", () => {
    const { room, client, receive } = setup()
    receive({ type: "boardData", chunk: '{"stamp":"secreta' })
    room.disconnect()
    const barriers = { stamp: "opaca", doors: [], enabled: false }
    const json = JSON.stringify(barriers)
    receive({ type: "boardData", chunk: json.slice(0, 9) })
    receive({ type: "boardData", chunk: json.slice(9) })
    expect(client.getQueryData(room.key)).toBeUndefined()
    const board = { version: 1, items: [], revision: 3, sequence: 8 }
    receive({ type: "board", board: { ...board } })
    expect(client.getQueryData(room.key)).toEqual({ ...board, barriers })
    client.clear()
})
it("exibe só posições validadas e retira a prévia na troca da geometria", () => {
    const { room, client, receive } = setup()
    const frame = (x: number) =>
        receive({ type: "frame", member: "m", sequence: x, items: [{ id: "i", position: { x, y: 0 }, revision: 1 }] })
    frame(1)
    frame(150)
    expect(room.frames()[0].items[0].position.x).toBe(150)
    receive({ type: "board", board: { items: [], revision: 3, barriers: { stamp: "nova", doors: [] } } })
    expect(room.frames()).toEqual([])
    client.clear()
})
it("mantém a revisão inicial na fila e descarta só os dependentes da recusa", async () => {
    let refuse!: () => void
    const first = new Promise<{ revision: number }>((_, reject) => {
        refuse = reject
    })
    const send = vi.fn().mockReturnValueOnce(first).mockResolvedValue({ revision: 10 })
    const fail = vi.fn(),
        queue = new PendingMoves(send, vi.fn(), fail)
    const push = (id: string) =>
        queue.push({ action: "move", stamp: "anterior", targets: [{ id, revision: 1 }], position: { x: 80, y: 0 }, free: true })
    push("t1")
    push("t1")
    push("t2")
    refuse()
    await vi.waitFor(() => expect(queue.entries).toHaveLength(0))
    expect(fail).toHaveBeenCalledOnce()
    expect(send.mock.calls.map(([cmd]) => [cmd.targets[0].id, cmd.stamp])).toEqual([
        ["t1", "anterior"],
        ["t2", "anterior"],
    ])
})
