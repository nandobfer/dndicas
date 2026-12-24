import type { Board, View, Command } from "./schema"
import { add } from "../maps/geometry"
import { followers } from "./groups"
import type { Preview } from "../server/token-realtime"
import type { Glimpse } from "../vision/scene"
import { resolveTokenOrder } from "./geometry"
export function latestBoard(prev: Board | undefined, next: Board) {
    if (prev?.vision && (prev.sequence ?? 0) > (next.sequence ?? 0)) return prev
    if (prev?.vision?.live && !next.vision?.live && prev.sequence === next.sequence) return prev
    if (prev && prev.revision > next.revision) return prev
    return prev && (prev.sequence ?? 0) > (next.sequence ?? 0)
        ? { ...next, barriers: prev.barriers, sequence: prev.sequence, undo: prev.undo, redo: prev.redo }
        : next
}
export function projected(items: View[], events: Preview[]) {
    const positions = events.flatMap((e) => e.items)
    return items.map((t) => {
        const target = positions.find((i) => i.id === t.id && i.revision === t.revision)
        if (!target) return t
        const { size, rotation } = target
        return { ...t, position: target.position, ...(size ? { size } : {}), ...(rotation !== undefined ? { rotation } : {}) }
    })
}
/** Tokens como aparecem no Canvas: os do quadro, os revelados e os arrastes em curso. Nada disto entra no cache. */
export function drawnTokens(items: View[], frames: (Preview & { gone?: string[] })[], local: View[], glimpse?: Glimpse) {
    const known = new Set(items.map((t) => t.id)),
        revealed = glimpse?.items.filter((t) => !known.has(t.id)) ?? [],
        gone = new Set(frames.flatMap((f) => f.gone ?? []))
    const all = projected(revealed.length ? [...items, ...revealed].sort(resolveTokenOrder) : items, frames).flatMap((t) => {
        const dragged = local.find((i) => i.id === t.id)
        return dragged ?? (gone.has(t.id) ? [] : t)
    })
    if (!revealed.some((t) => t.lead)) return all
    // O acompanhante revelado segue quem o conduz no gesto deste jogador, que não recebe os próprios quadros.
    return all.map((t) => {
        const lead = revealed.find((r) => r.id === t.id)?.lead,
            leader = lead && all.find((other) => other.id === lead.id)
        return leader ? { ...t, position: add(leader.position, lead.offset) } : t
    })
}
const geometric = ["size", "rotation", "position"]
export type TransformEdit = Extract<Command, { action: "edit" }>
/** Edição feita pelas alças: um alvo e só tamanho, ângulo ou posição. Segue a fila dos movimentos. */
export function isTransformEdit(cmd: Command): cmd is TransformEdit {
    if (cmd.action !== "edit" || cmd.targets.length !== 1) return false
    const keys = Object.keys(cmd.patch)
    return keys.length > 0 && keys.every((k) => geometric.includes(k))
}
export function pendingBoard(board: Board | undefined, cmd?: Command, destination?: View["position"]) {
    if (board && cmd && isTransformEdit(cmd)) {
        const [ref] = cmd.targets
        return {
            ...board,
            items: board.items.map((t) => (t.id === ref.id && t.revision === ref.revision ? { ...t, ...cmd.patch } : t)),
        }
    }
    if (board && cmd?.action === "visibility") {
        const changing = (t: View) => cmd.targets.some((ref) => ref.id === t.id && ref.revision === t.revision)
        return { ...board, items: board.items.map((t) => (t.hidden !== cmd.hidden && changing(t) ? { ...t, hidden: cmd.hidden } : t)) }
    }
    if (!board || cmd?.action !== "move") return board
    if (cmd.stamp !== undefined && (cmd.stamp !== board.barriers?.stamp || (!!cmd.stamp && !board.barriers.graph && !destination))) return board
    const group = cmd.targets.map((ref) => board.items.find((t) => t.id === ref.id && t.revision === ref.revision && t.canMove))
    const anchor = group[0]
    if (!anchor || group.includes(undefined)) return board
    const delta = add(destination ?? cmd.position, anchor.position, -1)
    const moving = new Set([
        ...group,
        ...followers(
            board.items,
            group.flatMap((t) => t ?? []),
        ),
    ])
    return { ...board, items: board.items.map((t) => (moving.has(t) ? { ...t, position: add(t.position, delta) } : t)) }
}
