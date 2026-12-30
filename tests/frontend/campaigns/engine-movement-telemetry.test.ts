/** @vitest-environment happy-dom */
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { AxiosError } from "axios"
import { MoveBlocked } from "@/features/campaigns/barriers/blocked"
import { classicCore } from "@/features/campaigns/engine/classic"
import { TableEngine } from "@/features/campaigns/engine/measurement"
import { MovementUsage } from "@/features/campaigns/engine/telemetry"
import { CommandRefused, UnconfirmedOperation } from "@/features/campaigns/table/realtime/errors"
import { moveOutcome } from "@/features/campaigns/table/realtime/outcome"
import { PendingMoves } from "@/features/campaigns/table/realtime/pending"
import { newToken, type Board, type View } from "@/features/campaigns/tokens/schema"

const token = (id: string, x: number, revision = 1): View => ({
    ...newToken({ kind: "pseudo", name: id }, id, revision, { x, y: 35 }, 1), color: "#fff", canMove: true, canFrame: false,
})
const move = (id: string, x: number) => ({ action: "move" as const, free: true, position: { x, y: 35 }, targets: [{ id, revision: 1 }] })
const board = (...items: View[]): Board => ({ version: 1, revision: 1, conflicts: [], items })
let usage: MovementUsage
const drop = (cmd: object) => {
    usage.begin("rust")
    usage.sent(cmd, "rust")
    usage.end("cancelled")
}
beforeEach(() => {
    usage = new MovementUsage()
})
afterEach(() => vi.restoreAllMocks())

it("cada arraste tem um único desfecho, e resposta repetida não conta", () => {
    const cmd = {}
    drop(cmd)
    usage.settle(cmd, "confirmed", true)
    usage.settle(cmd, "confirmed", true)
    usage.settle({}, "refused")
    usage.begin("classic")
    usage.end("unchanged")
    usage.end("cancelled")
    expect(usage.snapshot()).toMatchObject({ adjusted: 1, rust: { started: 1, confirmed: 1, refused: 0, cancelled: 0 }, classic: { started: 1, unchanged: 1, cancelled: 0 } })
})
it("a amostra zerada não recebe o desfecho de um arraste anterior", () => {
    const cmd = {}
    drop(cmd)
    usage.clear()
    usage.settle(cmd, "confirmed")
    expect(usage.snapshot().rust).toMatchObject({ started: 0, confirmed: 0 })
})
it("separa recusa, falta de confirmação e falha", () => {
    const http = (status?: number) => new AxiosError("x", undefined, undefined, undefined, status ? ({ status, data: {} } as never) : undefined)
    expect([new MoveBlocked(), new CommandRefused(), http(409), http(403), new UnconfirmedOperation(), http(500), http(408), http(), new Error()].map(moveOutcome)).toEqual([
        "refused", "refused", "refused", "refused", "uncertain", "failed", "failed", "failed", "failed",
    ])
})
it("a fila dá um desfecho a cada soltura: confirmada, ajustada e a dependente derrubada", async () => {
    const answers = [board(token("a", 100, 2)), board(token("a", 150, 3))]
    const queue = new PendingMoves(vi.fn().mockResolvedValue({ revision: 2 }), vi.fn(), vi.fn(), async () => answers.shift()!, usage.settle)
    const first = move("a", 100)
    drop(first)
    queue.push(first, undefined, board(token("a", 35)))
    await vi.waitFor(() => expect(queue.entries).toHaveLength(0))
    expect(usage.snapshot()).toMatchObject({ adjusted: 0, rust: { confirmed: 1 } })
    const second = move("a", 200),
        third = move("a", 300)
    drop(second)
    drop(third)
    queue.push(second, undefined, board(token("a", 100)))
    queue.push(third, undefined, board(token("a", 200)))
    await vi.waitFor(() => expect(queue.entries).toHaveLength(0))
    expect(usage.snapshot()).toMatchObject({ adjusted: 1, rust: { started: 3, confirmed: 2, refused: 1 } })
})
it("o tempo até o desenho vai do último movimento ao quadro, por motor, e ignora o que não chegou à tela", () => {
    const engine = new TableEngine(async () => classicCore),
        leave = engine.enter()
    let clock = 1000
    vi.spyOn(performance, "now").mockImplementation(() => clock)
    const items = [token("a", 0)],
        view = engine.movement.view("a"),
        { diagnostics } = engine
    const step = (x: number) => {
        view.aim()
        view.carry(items, items, { x, y: 0 })
    }
    view.confirm({ items, revision: 1 })
    // Sem movimento, o quadro não vale amostra.
    diagnostics.shown()
    view.begin()
    step(1)
    clock += 5
    step(2)
    // O destino encaixado passa pelo motor sem ser um movimento novo.
    view.carry(items, items, { x: 3, y: 0 })
    clock += 8
    diagnostics.shown()
    diagnostics.shown()
    step(3)
    view.end()
    clock += 100
    diagnostics.shown()
    const report = diagnostics.snapshot()
    expect(report.responses.classic).toMatchObject({ count: 1, total: 8 })
    expect([report.superseded, report.responses.rust]).toEqual([1, null])
    leave()
})
