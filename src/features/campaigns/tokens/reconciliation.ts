import type { Board, View, Command } from "./schema"
import { add } from "../maps/geometry"
import { followers } from "./groups"
import type { Preview } from "../server/token-realtime"
import type { Glimpse, Revealed } from "../vision/scene"
import { resolveTokenOrder } from "./geometry"
export function latestBoard(prev: Board | undefined, next: Board) {
    if (prev?.vision && (prev.sequence ?? 0) > (next.sequence ?? 0)) return prev
    if (prev?.vision?.live && !next.vision?.live && prev.sequence === next.sequence) return prev
    if (prev && prev.revision > next.revision) return prev
    return prev && (prev.sequence ?? 0) > (next.sequence ?? 0)
        ? { ...next, barriers: prev.barriers, sequence: prev.sequence, undo: prev.undo, redo: prev.redo }
        : next
}
type Frames = readonly (Preview & { gone?: string[] })[]
/**
 * Tokens como aparecem no Canvas: os do quadro, os revelados e os arrastes em curso. Nada disto entra no cache.
 *
 * A lista e o índice valem enquanto os mesmos tokens aparecem: mover um deles troca só a entrada dele, na mesma lista. Quem recebe a
 * lista não pode guardá-la de um quadro para o outro.
 */
export class DrawnTokens {
    private base: View[] = []
    private list: View[] = []
    private readonly places = new Map<string, number>()
    private readonly groups = new Map<string, string[]>()
    private revealed: Revealed[] = []
    private moved = new Set<number>()
    private source?: { items: View[]; glimpse?: Glimpse; shape: string }
    private last?: { frames: Frames; local: View[] }

    compose(items: View[], frames: Frames, local: View[], glimpse?: Glimpse): readonly View[] {
        const { source, last } = this,
            steady = source?.items === items && source.glimpse === glimpse
        if (steady && last?.frames === frames && last.local === local) return this.list
        // Quem some neste arraste e o token ainda sendo posto mudam quem aparece, e não só onde.
        const taken = new Set(local.map((t) => t.id)),
            gone = new Set(frames.flatMap((f) => f.gone ?? []).filter((id) => !taken.has(id))),
            placing = local.filter((t) => t.id === "preview"),
            shape = JSON.stringify([[...gone].sort(), placing.length])
        if (!steady || source.shape !== shape) {
            this.build(items, glimpse, gone, placing)
            this.source = { items, glimpse, shape }
        }
        this.last = { frames, local }
        this.place(frames, local)
        return this.list
    }
    get(id: string): View | undefined {
        return this.list[this.places.get(id) ?? -1]
    }
    /** Os membros do grupo do token que aparecem, inclusive ele. Vazio quando não há grupo. */
    mates(t: View) {
        const ids = (t.groupId && this.groups.get(t.groupId)) || []
        return ids.length > 1 ? ids.map((id) => this.get(id)!) : []
    }
    private build(items: View[], glimpse: Glimpse | undefined, gone: Set<string>, placing: View[]) {
        const known = new Set(items.map((t) => t.id)),
            revealed = glimpse?.items.filter((t) => !known.has(t.id)) ?? [],
            all = revealed.length ? [...items, ...revealed].sort(resolveTokenOrder) : items
        this.base = [...all.filter((t) => !gone.has(t.id)), ...placing]
        this.list = this.base.slice()
        this.revealed = revealed.filter((t) => t.lead)
        this.moved.clear()
        this.places.clear()
        this.groups.clear()
        this.base.forEach((t, i) => {
            this.places.set(t.id, i)
            if (!t.groupId) return
            const group = this.groups.get(t.groupId)
            if (group) group.push(t.id)
            else this.groups.set(t.groupId, [t.id])
        })
    }
    private place(frames: Frames, local: View[]) {
        const { base, list, places } = this
        for (const i of this.moved) list[i] = base[i]
        this.moved.clear()
        const set = (id: string, view: (t: View) => View | undefined) => {
            const i = places.get(id),
                next = i === undefined ? undefined : view(list[i])
            if (i === undefined || !next) return
            list[i] = next
            this.moved.add(i)
        }
        for (const { items } of frames)
            for (const { id, revision, position, size, rotation } of items)
                set(id, (t) => {
                    if (t.revision !== revision || this.moved.has(places.get(id)!)) return
                    return { ...t, position, ...(size ? { size } : {}), ...(rotation !== undefined ? { rotation } : {}) }
                })
        for (const dragged of local) set(dragged.id, () => dragged)
        // O acompanhante revelado segue quem o conduz no gesto deste jogador, que não recebe os próprios quadros.
        const led = this.revealed.map(({ id, lead }) => ({ id, offset: lead!.offset, leader: this.get(lead!.id)?.position }))
        for (const { id, offset, leader } of led) if (leader) set(id, (t) => ({ ...t, position: add(leader, offset) }))
    }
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
