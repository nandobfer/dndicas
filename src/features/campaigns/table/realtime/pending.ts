import type { Command, Board } from "../../tokens/schema"
import { pendingBoard } from "../../tokens/reconciliation"
type Move = Extract<Command, { action: "move" }>
type Entry = { cmd: Move; operation: string; started: boolean; approved?: Move["position"] }

/** Uma dependência existe apenas entre movimentos que compartilham pelo menos um alvo. */
export class PendingMoves {
    entries: Entry[] = []
    constructor(
        private send: (cmd: Move, id: string) => Promise<{ revision: number }>,
        private changed: () => void,
        private failed: () => void,
    ) {}
    project(board: Board | undefined) {
        return this.entries.reduce((b, e) => pendingBoard(b, e.cmd, e.approved), board)
    }
    push(cmd: Move, approved?: Move["position"]) {
        this.entries.push({ cmd, approved, operation: crypto.randomUUID(), started: false })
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
            for (const e of this.entries)
                if (!e.started) e.cmd = { ...e.cmd, targets: e.cmd.targets.map((t) => (ids.has(t.id) ? { ...t, revision } : t)) }
        } catch {
            this.entries = this.entries.filter((e) => {
                if (e.started || !e.cmd.targets.some((t) => ids.has(t.id))) return true
                for (const t of e.cmd.targets) ids.add(t.id)
                return false
            })
            this.failed()
        } finally {
            this.entries = this.entries.filter((e) => e !== entry)
            this.changed()
            this.drain()
        }
    }
}
