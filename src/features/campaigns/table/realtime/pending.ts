import type { Command, Board } from "../../tokens/schema"
import { pendingBoard, type TransformEdit } from "../../tokens/reconciliation"
/** Movimento ou edição das alças (tamanho, ângulo e posição de um token). */
type Move = Extract<Command, { action: "move" }> | TransformEdit
type Entry = { cmd: Move; operation: string; started: boolean; destination?: Board["items"][number]["position"]; expected?: Board["items"] }

/** Uma dependência existe apenas entre movimentos que compartilham pelo menos um alvo. */
export class PendingMoves {
    entries: Entry[] = []
    constructor(
        private send: (cmd: Move, id: string) => Promise<{ revision: number }>,
        private changed: () => void,
        private failed: (error: unknown, cmd: Move) => void,
        private confirmed?: (cmd: Move, revision: number) => Promise<Board>,
    ) {}
    project(board: Board | undefined) {
        // O quadro pode chegar antes do ACK. Avance apenas a revisão visual
        // dos dependentes cujo antecessor já atingiu o destino esperado.
        const applied = new Map<string, number>()
        for (const entry of this.entries) {
            if (entry.started && entry.expected && board) {
                for (const expected of entry.expected) {
                    const current = board.items.find((t) => t.id === expected.id)
                    if (current?.canMove && current.revision > expected.revision && sameShape(expected, current))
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
        const expected = pendingBoard(source, cmd, destination)?.items.filter((t) => cmd.targets.some((r) => r.id === t.id))
        this.entries.push({ cmd, destination, expected, operation: crypto.randomUUID(), started: false })
        this.changed()
        this.drain()
    }
    private drain() {
        const busy = new Set<string>()
        for (const e of this.entries) {
            const blocked = e.cmd.targets.some((t) => busy.has(t.id))
            for (const ref of e.cmd.targets) busy.add(ref.id)
            if (!blocked && !e.started) {
                e.started = true
                void this.commit(e)
            }
        }
    }
    private async commit(entry: Entry) {
        const ids = new Set(entry.cmd.targets.map((t) => t.id))
        try {
            const { revision } = await this.send(entry.cmd, entry.operation)
            if (this.confirmed && entry.expected) {
                const board = await this.confirmed(entry.cmd, revision)
                const adjusted =
                    (entry.cmd.action === "move" && (entry.cmd.stamp ?? "") !== (board.barriers?.stamp ?? "")) ||
                    entry.expected.some((t) => {
                        const current = board.items.find((i) => i.id === t.id)
                        return !current?.canMove || current.revision !== revision || !sameShape(t, current)
                    })
                if (adjusted && this.entries.some((e) => !e.started && e.cmd.targets.some((t) => ids.has(t.id))))
                    throw Error("O destino anterior mudou.")
            }
            for (const e of this.entries)
                if (!e.started) e.cmd = { ...e.cmd, targets: e.cmd.targets.map((t) => (ids.has(t.id) ? { ...t, revision } : t)) }
        } catch (error) {
            this.entries = this.entries.filter((e) => {
                if (e.started || !e.cmd.targets.some((t) => ids.has(t.id))) return true
                for (const t of e.cmd.targets) ids.add(t.id)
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
