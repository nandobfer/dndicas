import type { Command, Board } from "../../tokens/schema"
import { pendingBoard, type TransformEdit } from "../../tokens/reconciliation"
import { followers } from "../../tokens/groups"
import type { MoveOutcome } from "../../engine/telemetry"
import { moveOutcome } from "./outcome"
/** Movimento ou edição das alças (tamanho, ângulo e posição de um token). */
type Move = Extract<Command, { action: "move" }> | TransformEdit
/** `ids`: tokens que a entrada altera; no movimento, os alvos e os demais membros visíveis dos grupos deles. */
type Entry = {
    cmd: Move
    /** Comando como foi solto, antes de a fila renovar as revisões. */
    dropped: Move
    ids: string[]
    operation: string
    started: boolean
    destination?: Board["items"][number]["position"]
    expected?: Board["items"]
}

const isTarget = (cmd: Move, id: string) => cmd.targets.some((t) => t.id === id)

/** Uma dependência existe apenas entre movimentos que alteram pelo menos um token em comum. */
export class PendingMoves {
    entries: Entry[] = []
    constructor(
        private send: (cmd: Move, id: string) => Promise<{ revision: number }>,
        private changed: () => void,
        private failed: (error: unknown, cmd: Move) => void,
        private confirmed?: (cmd: Move, revision: number) => Promise<Board>,
        /** Desfecho único de cada soltura. */
        private settled?: (cmd: Move, outcome: MoveOutcome, adjusted: boolean) => void,
    ) {}
    project(board: Board | undefined) {
        // O quadro pode chegar antes do ACK. Avance apenas a revisão visual
        // dos dependentes cujo antecessor já atingiu o destino esperado.
        const applied = new Map<string, number>()
        for (const entry of this.entries) {
            if (entry.started && entry.expected && board) {
                for (const expected of entry.expected) {
                    const current = board.items.find((t) => t.id === expected.id)
                    if (
                        current &&
                        (current.canMove || !isTarget(entry.cmd, current.id)) &&
                        current.revision > expected.revision &&
                        sameShape(expected, current)
                    )
                        applied.set(current.id, current.revision)
                }
            }
            const cmd =
                entry.started || !applied.size
                    ? entry.cmd
                    : {
                          ...entry.cmd,
                          targets: entry.cmd.targets.map((t) => ({ ...t, revision: applied.get(t.id) ?? t.revision })),
                      }
            board = pendingBoard(board, cmd, entry.destination)
        }
        return board
    }
    push(cmd: Move, destination?: Board["items"][number]["position"], source?: Board) {
        const targets = cmd.targets.map((t) => t.id)
        const picked = source?.items.filter((t) => targets.includes(t.id)) ?? []
        const carried = cmd.action === "move" ? followers(source?.items ?? [], picked).map((t) => t.id) : []
        const ids = [...targets, ...carried]
        const expected = pendingBoard(source, cmd, destination)?.items.filter((t) => ids.includes(t.id))
        this.entries.push({ cmd, dropped: cmd, ids, destination, expected, operation: crypto.randomUUID(), started: false })
        this.changed()
        this.drain()
    }
    private drain() {
        const busy = new Set<string>()
        for (const e of this.entries) {
            const blocked = e.ids.some((id) => busy.has(id))
            for (const id of e.ids) busy.add(id)
            if (!blocked && !e.started) {
                e.started = true
                void this.commit(e)
            }
        }
    }
    private async commit(entry: Entry) {
        const ids = new Set(entry.ids)
        let adjusted = false,
            accepted = false
        try {
            const { revision } = await this.send(entry.cmd, entry.operation)
            if (this.confirmed && entry.expected) {
                const board = await this.confirmed(entry.cmd, revision)
                accepted = true
                adjusted =
                    (entry.cmd.action === "move" && (entry.cmd.stamp ?? "") !== (board.barriers?.stamp ?? "")) ||
                    entry.expected.some((t) => {
                        const current = board.items.find((i) => i.id === t.id)
                        // O acompanhante pode estar travado ou ter saído da visão; quem foi pego precisa continuar controlável.
                        if (!isTarget(entry.cmd, t.id)) return !!current && (current.revision !== revision || !sameShape(t, current))
                        return !current?.canMove || current.revision !== revision || !sameShape(t, current)
                    })
                if (adjusted && this.entries.some((e) => !e.started && e.ids.some((id) => ids.has(id))))
                    throw Error("O destino anterior mudou.")
            }
            this.settled?.(entry.dropped, "confirmed", adjusted)
            for (const e of this.entries)
                if (!e.started) e.cmd = { ...e.cmd, targets: e.cmd.targets.map((t) => (ids.has(t.id) ? { ...t, revision } : t)) }
        } catch (error) {
            // O destino ajustado só derruba quem dependia dele: este movimento valeu.
            this.settled?.(entry.dropped, accepted ? "confirmed" : moveOutcome(error), adjusted)
            this.entries = this.entries.filter((e) => {
                if (e.started || !e.ids.some((id) => ids.has(id))) return true
                for (const id of e.ids) ids.add(id)
                this.settled?.(e.dropped, "refused", false)
                return false
            })
            this.failed(error, entry.cmd)
        } finally {
            this.entries = this.entries.filter((e) => e !== entry)
            this.changed()
            this.drain()
        }
    }
}

function sameShape(a: Board["items"][number], b: Board["items"][number]) {
    return (
        Math.hypot(a.position.x - b.position.x, a.position.y - b.position.y) < 1e-7 &&
        a.size?.width === b.size?.width &&
        a.size?.height === b.size?.height &&
        a.rotation === b.rotation
    )
}
