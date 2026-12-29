import type { Drawing, Shape } from "../../drawings/schema"
import { resizeAnchor, touchAnchor, transformDrag, translateShape } from "../../drawings/geometry"
import { add, type Point } from "../../maps/geometry"
import type { Grid } from "../../maps/schema"
import type { View } from "../../tokens/schema"
import { sameDrop } from "../../tokens/geometry"
import { leaders } from "../../tokens/groups"
import { classicMovement } from "../../engine/classic-movement"
import type { Group, Ref } from "./schema"
import { snapPoint, type Snap } from "../../tools/snapping"
import { TOUCH_REACH, type Intent } from "../touch"
import { candidates, matches, selectHit } from "./selection"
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
/** Movimento dos tokens da seleção, com o motor preso ao gesto. */
export type Carrier = {
    carry: (group: View[], delta: Point) => View[]
    land: (group: View[], p: Point, free: boolean) => Point
    sent: (cmd: Group) => void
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
    intent?: Intent,
    /** `false` quando uma parede conhecida corta o trecho entre os dois deslocamentos dos tokens. */
    clear: (tokens: View[], from: Point, to: Point) => boolean = () => true,
    /** Ferramenta Mover: só um token que se move começa o gesto; desenhos e as alças deles contam como fundo. */
    hand = false,
    movement: Carrier = {
        carry: (group, delta) => classicMovement.carry(tokens, group, delta),
        land: (group, p, free) => classicMovement.land(grid, tokens, group, p, free),
        sent: () => {},
    },
) {
    const path: Point[] = []
    const { refs, items, canEdit } = editor
    const selected = refs.length === 1 && refs[0].type === "drawing" ? items.find((d) => d.id === refs[0].id) : undefined
    const corner = (d: Drawing) =>
        intent ? touchAnchor(d.shape, start, zoom, intent, grid) : resizeAnchor(d.shape, start, 7 / zoom, grid)
    const anchor = !hand && selected && canEdit(selected) ? corner(selected) : undefined
    const under = candidates(tokens, items, grid, start, zoom, intent && TOUCH_REACH)
    // O dedo só arrasta o que já está selecionado, mesmo com outro item por cima.
    const hit = intent === "drag" ? under.find((c) => refs.some((r) => matches(r, c))) : under[0]
    if (!anchor && !hit) return
    if (hand && !tokens.some((t) => t.id === hit?.id && t.canMove)) return
    const targets = anchor || !hit ? refs : selectHit(refs, hit, toggle)
    if (toggle && !anchor) {
        editor.select(targets)
        return { click: true } as const
    }
    const drawings = items.filter((d) => targets.some((r) => r.type === "drawing" && d.id === r.id))
    if (!drawings.length) return
    editor.select(targets)
    const chosen = tokens.filter((t) => targets.some((r) => r.type === "token" && t.id === r.id))
    // O membro sob o ponteiro conduz o próprio grupo: encaixe e colisão valem para ele.
    // Sem ele (arraste pelo desenho), um membro travado não pode conduzir no lugar de um livre.
    const dragged = chosen.filter((t) => t.groupId && hit?.type === "token" && t.id === hit.id)
    const group = leaders(
        [...dragged, ...chosen.filter((t) => !dragged.includes(t)).sort((a, b) => Number(b.canMove) - Number(a.canMove))],
        (t) => t.canMove,
    )
    const picked = targets.filter((r) => r.type === "drawing" || group.some((t) => t.id === r.id))
    const reference = drawings.find((d) => hit?.type === "drawing" && d.id === hit.id) ?? drawings[0]
    let warned = false,
        full = false,
        walled = false,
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
            const offset = (to: Point) => groupOffset(group[0], reference, grid, to, editor.snap, zoom, free, (p) => movement.land(group, p, free))
            let delta = atOrigin ? { x: 0, y: 0 } : offset(raw)
            if (group.length && stamp) {
                if (path.length >= 900) {
                    if (!warned) editor.warn()
                    warned = true
                    full = true
                    return []
                }
                const last = () => path.at(-1) ?? { x: 0, y: 0 }
                walled = !clear(group, last(), raw)
                if (walled) delta = path.length ? offset(last()) : last()
                else {
                    path.push(raw)
                    if (atOrigin) returnAt = path.length
                }
                // O encaixe na grade também pode cair do outro lado: fica o ponto livre.
                if (!clear(group, last(), delta)) {
                    walled = true
                    delta = last()
                }
            }
            if (finish) {
                if ((delta.x || delta.y) && (!group.length || !sameDrop(group[0], grid, add(group[0].position, delta), free || walled))) {
                    const cmd = { action: "move" as const, targets: picked, delta, ...(path.length ? { stamp, path } : {}) }
                    movement.sent(cmd)
                    editor.commit(cmd)
                }
            } else if (!hold) preview(delta)
            return group.length ? movement.carry(group, delta) : []
        },
    } as const
}
