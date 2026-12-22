import type { Board, View, Command } from "./schema"
import { add } from "../maps/geometry"
import { followers } from "./groups"
import type { Preview } from "../server/token-realtime"
export function latestBoard(prev: Board | undefined, next: Board) {
    if (prev?.vision && (prev.sequence ?? 0) > (next.sequence ?? 0)) return prev
    if (prev?.vision?.tiles && !next.vision?.tiles && prev.sequence === next.sequence) return prev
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
