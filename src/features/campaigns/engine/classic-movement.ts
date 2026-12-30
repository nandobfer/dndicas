import { EngineFailure, type Glide, type GridParams, type Mover, type MovementSpace, type Origin, type Point } from "@/features/vtt-engine/contracts"
import { add } from "../maps/geometry"
import { initialGrid, type Grid } from "../maps/schema"
import { interpolate } from "../table/realtime/motion"
import { snapTokenPosition } from "../tokens/geometry"
import { followers } from "../tokens/groups"
import type { View } from "../tokens/schema"

/** Movimento de tokens visto pelas ferramentas da mesa. */
export interface Movement {
    /** Começo do arraste, já passado o limiar: o motor não muda até `end`. */
    begin(): void
    /** O ponteiro andou: o próximo `carry` responde a ele. */
    aim(): void
    /** Acabou sem gravar, ou depois de `sent`. */
    end(outcome?: "cancelled" | "unchanged"): void
    /** A soltura virou este comando. */
    sent(cmd: object): void
    /** Os tokens pegos e os demais membros visíveis dos grupos deles, com o mesmo deslocamento. O condutor vem primeiro. */
    carry(items: View[], group: View[], delta: Point): View[]
    /** Onde o condutor para se for solto em `p`. */
    land(grid: Grid, items: View[], group: View[], p: Point, free: boolean): Point
}
/** A referência: refaz a conta a partir da lista, sem estado. É também o caminho de quem não tem motor a escolher. */
export const classicMovement: Movement = {
    begin() {},
    aim() {},
    end() {},
    sent() {},
    carry: (items, group, delta) => [...group, ...followers(items, group)].map((t) => ({ ...t, position: add(t.position, delta) })),
    land: (grid, _items, group, p, free) => snapTokenPosition(grid, p, group[0].size, free),
}

const finite = (p: Point) => Number.isFinite(p.x) && Number.isFinite(p.y)
const gridOf = (params: GridParams): Grid => ({ ...initialGrid, enabled: true, snap: true, ...params })
/** O mesmo estado incremental do Rust, com as contas da mesa. */
export function classicSpace(): MovementSpace {
    const movers = new Map<number, Mover>(),
        groups = new Map<number, Set<number>>(),
        tracks = new Map<number, { at: number; glides: readonly Glide[] }>()
    let last = { revision: 0, lot: 0 },
        held: Mover[] = []
    const remove = (key: number) => {
        const old = movers.get(key)
        if (!old) return
        movers.delete(key)
        const members = groups.get(old.group)
        members?.delete(key)
        if (!members?.size) groups.delete(old.group)
    }
    const valid = ({ key, position, size }: Origin) =>
        Number.isInteger(key) && key > 0 && finite(position) && size.width > 0 && size.height > 0 && size.width < Infinity && size.height < Infinity
    return {
        apply({ revision, lot, replace, upserts, removed }) {
            if (revision < last.revision || (revision === last.revision && lot <= last.lot)) return false
            const keys = new Set([...upserts.map((m) => m.key), ...removed])
            if (!upserts.every(valid) || keys.size !== upserts.length + removed.length || !removed.every((key) => !replace && movers.has(key)))
                throw new EngineFailure("result")
            last = { revision, lot }
            held = []
            if (replace) {
                movers.clear()
                groups.clear()
            }
            removed.forEach(remove)
            for (const mover of upserts) {
                remove(mover.key)
                movers.set(mover.key, mover)
                if (mover.group) groups.set(mover.group, (groups.get(mover.group) ?? new Set()).add(mover.key))
            }
            return true
        },
        grab(leaders, pending = []) {
            held = []
            const taken = new Set(leaders.map((l) => l.key)),
                from = (origin: Origin) => ({ ...movers.get(origin.key)!, ...origin }),
                picked = leaders.filter((origin) => movers.has(origin.key) && valid(origin)).map(from)
            if (!picked.length || picked.length !== leaders.length || taken.size !== leaders.length) throw new EngineFailure("result")
            const mates = [...new Set(picked.map((m) => m.group))].flatMap((g) => [...(groups.get(g) ?? [])]).filter((key) => !taken.has(key))
            const followers = mates.sort((a, b) => a - b).map((key) => from(pending.find((o) => o.key === key) ?? movers.get(key)!))
            if (!followers.every(valid)) throw new EngineFailure("result")
            held = [...picked, ...followers]
            return held.map((m) => m.key)
        },
        carry: (delta) => held.map((m) => add(m.position, delta)),
        land(grid, p) {
            if (!held.length) throw new EngineFailure("result")
            return snapTokenPosition(gridOf(grid), p, held[0].size as View["size"], false)
        },
        follow: (track, at, glides) => void tracks.set(track, { at, glides }),
        unfollow: (track) => void tracks.delete(track),
        sample: (now, span) =>
            [...tracks].sort(([a], [b]) => a - b).flatMap(([, { at, glides }]) => glides.map(({ from, to }) => interpolate(from, to, now - at, span))),
        clear() {
            movers.clear()
            groups.clear()
            tracks.clear()
            held = []
            last = { revision: 0, lot: 0 }
        },
    }
}
