import type { Drawing, Shape } from "../../drawings/schema"
import { resizeAnchor, transformDrag, translateShape } from "../../drawings/geometry"
import { add, type Point } from "../../maps/geometry"
import type { Grid } from "../../maps/schema"
import type { View } from "../../tokens/schema"
import { sameDrop } from "../../tokens/geometry"
import type { Group, Ref } from "./schema"
import { snapPoint, type Snap } from "../../tools/snapping"
import { candidates, selectHit } from "./selection"
import { groupOffset } from "./geometry"
export type Editor = {
    items: Drawing[]
    refs: Ref[]
    snap: Snap
    busy: boolean
    select: (refs: Ref[]) => void
    edit: (d: Drawing, s: Shape) => void
    commit: (g: Group) => void
    canEdit: (d: Drawing) => boolean
    warn: () => void
    preview: (items: Drawing[]) => void
}
export function beginSelection(
    editor: Editor,
    tokens: View[],
    grid: Grid,
    start: Point,
    zoom: number,
    toggle: boolean,
    stamp?: string,
    owner = false,
) {
    const path: Point[] = []
    const { refs, items, canEdit } = editor
    const selected = refs.length === 1 && refs[0].type === "drawing" ? items.find((d) => d.id === refs[0].id) : undefined
    const anchor = selected && canEdit(selected) ? resizeAnchor(selected.shape, start, 7 / zoom, grid) : undefined
    const hit = candidates(tokens, items, grid, start, zoom)[0]
    if (!anchor && !hit) return
    const targets = anchor ? refs : selectHit(refs, hit, toggle)
    if (toggle && !anchor) {
        editor.select(targets)
        return { click: true } as const
    }
    const drawings = items.filter((d) => targets.some((r) => r.type === "drawing" && d.id === r.id))
    if (!drawings.length) return
    editor.select(targets)
    const group = tokens.filter((t) => targets.some((r) => r.type === "token" && t.id === r.id))
    const reference = drawings.find((d) => hit?.type === "drawing" && d.id === hit.id) ?? drawings[0]
    let warned = false,
        full = false,
        returnAt = 0
    const preview = (delta: Point) => editor.preview(drawings.map((d) => ({ ...d, shape: translateShape(d.shape, delta) })))
    return {
        click: false,
        group,
        path,
        get full() {
            return full
        },
        accepts(count: number, obstructed: boolean) {
            // Uma obstrução corta a trajetória e pode reutilizar os índices anteriores.
            if (full) return false
            if (obstructed) returnAt = 0
            return count >= returnAt
        },
        approve(delta: Point) {
            preview(delta)
        },
        /** `hold`: a sala recusou o trecho e a prévia fica no último deslocamento aceito. */
        move(p: Point, free: boolean, finish: boolean, hold = false) {
            if (full) return []
            const raw = add(p, start, -1)
            const atOrigin = Math.hypot(raw.x, raw.y) * zoom <= 3
            if (atOrigin && (owner || !path.length)) {
                editor.preview([])
                return []
            }
            if (editor.busy || !drawings.every(canEdit) || !group.every((t) => t.canMove)) {
                if (!warned) editor.warn()
                warned = true
                return []
            }
            if (anchor && selected) {
                const shape = transformDrag(selected.shape, start, snapPoint(grid, p, editor.snap, zoom, free), anchor)
                if (finish) editor.edit(selected, shape)
                else editor.preview([{ ...selected, shape }])
                return []
            }
            const delta = atOrigin ? { x: 0, y: 0 } : groupOffset(group[0], reference, grid, raw, editor.snap, zoom, free)
            if (group.length && stamp) {
                if (path.length >= 900) {
                    if (!warned) editor.warn()
                    warned = true
                    full = true
                    return []
                }
                path.push(raw)
                if (atOrigin) returnAt = path.length
            }
            if (finish) {
                if ((delta.x || delta.y) && (!group.length || !sameDrop(group[0], grid, add(group[0].position, delta), free))) {
                    const cmd = { action: "move" as const, targets, delta, ...(path.length ? { stamp, path } : {}) }
                    editor.commit(cmd)
                }
            } else if (!hold) preview(delta)
            return group.map((t) => ({ ...t, position: add(t.position, delta) }))
        },
    } as const
}
