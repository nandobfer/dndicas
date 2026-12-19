import { beginSelection, type Editor } from "../table/editor/interaction"
import { marquee } from "../table/editor/selection"
import { add, type Point } from "../maps/geometry"
import type { Grid } from "../maps/schema"
import type { TableTool } from "../table/extensions"
import {
    hitTestToken,
    resizeHandle,
    resizeToken,
    rotateToken,
    snapTokenPosition,
    tokenBounds,
    tokensInSelection,
    translateTokenGroup,
} from "./geometry"
import { newToken, references, type Command, type Origin, type View } from "./schema"
export type Actions = {
    editor?: Editor
    items: View[]
    selected: View[]
    grid: Grid
    owner: boolean
    blocked: boolean
    pan: boolean
    inactive?: boolean
    placing?: Origin
    preview?: string
    select: (ids: string[]) => void
    commit: (c: Command) => void
    send: (c: Command, cancel?: boolean) => void
    escape: () => void
    shortcut: (e: KeyboardEvent) => boolean
}
export function tokenTool(read: () => Actions, paint: () => void, zoom: () => number) {
    let mixed: ReturnType<typeof beginSelection>
    let start: Point | undefined,
        group: View[] = [],
        mode: "move" | "resize" | "rotate" | "box" | "place" | "click" = "click",
        cmd: Command | undefined
    const state: { local: View[]; destination: View[]; box?: [Point, Point] } = { local: [], destination: [] }
    const reset = () => {
        if (mixed) read().editor?.preview([])
        mixed = undefined
        start = undefined
        cmd = undefined
        group = []
        state.destination = []
        state.local = []
        state.box = undefined
        paint()
    }
    const near = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y) * zoom() < 10
    function move(p: Point, e: PointerEvent) {
        if (mixed) {
            if (!mixed.click) state.local = mixed.move(p, e.shiftKey, false)
            return paint()
        }
        const a = read(),
            free = e.shiftKey
        if (mode === "place" && a.placing) {
            const origin = a.placing,
                t = newToken(origin, "preview", 1, p, 0)
            cmd = { action: "create", origin, position: p, free }
            state.local = [
                {
                    ...t,
                    image: a.preview,
                    position: snapTokenPosition(a.grid, p, t.size, free),
                    color: "#fff",
                    canFrame: false,
                    canMove: false,
                },
            ]
        } else if (start) {
            const t = group[0]
            if (mode === "box") state.box = [start, p]
            if (mode === "move" && (cmd || Math.hypot(p.x - start.x, p.y - start.y) * zoom() > 3)) {
                const position = add(t.position, add(p, start, -1))
                state.local = translateTokenGroup(group, a.grid, position, true)
                state.destination = translateTokenGroup(group, a.grid, position, free)
                cmd = { action: "move", position, free, targets: references(group) }
                if (e.type !== "pointerup") a.send({ ...cmd, free: true })
            }
            if (mode === "resize" || mode === "rotate") {
                if (Math.hypot(p.x - start.x, p.y - start.y) * zoom() <= 3) {
                    cmd = undefined
                    state.local = []
                    return paint()
                }
                const patch = mode === "resize" ? { size: resizeToken(t, p, a.grid.size, start) } : { rotation: rotateToken(t, p) }
                cmd = { action: "edit", targets: references(group), patch }
                state.local = [{ ...t, ...patch }]
            }
        }
        paint()
    }
    const tool: TableTool = {
        start(p, e) {
            const a = read()
            if (a.pan || a.blocked || a.inactive) return false
            start = p
            mode = "click"
            cmd = undefined
            if (a.placing) {
                mode = "place"
                move(p, e)
                return true
            }
            const s = a.grid.size,
                first = a.selected[0]
            if (a.owner && a.selected.length === 1 && !first.locked && (!a.editor || a.editor.refs.length === 1)) {
                const { min } = tokenBounds(first, s),
                    max = resizeHandle(first, s)
                if (near(max, p) || near({ x: first.position.x, y: min.y - 18 / zoom() }, p)) {
                    group = [first]
                    mode = near(max, p) ? "resize" : "rotate"
                    return true
                }
            }
            if (a.editor) {
                mixed = beginSelection(a.editor, a.items, a.grid, p, zoom(), e.ctrlKey || e.metaKey)
                if (mixed) return true
            }
            const hit = hitTestToken(a.items, p, s)
            if (!hit) {
                mode = "box"
                a.select([])
                return true
            }
            const inside = a.selected.some((t) => t.id === hit.id)
            if (e.ctrlKey || e.metaKey) {
                a.select((inside ? a.selected.filter((t) => t.id !== hit.id) : [...a.selected, hit]).map((t) => t.id))
                return true
            }
            group = inside ? [hit, ...a.selected.filter((t) => t.id !== hit.id)] : [hit]
            a.select(group.map((t) => t.id))
            if (group.every((t) => t.canMove)) mode = "move"
            else if (group.length > 1) a.editor?.warn()
            return true
        },
        move,
        hover(p, e) {
            if (read().placing) {
                mode = "place"
                move(p, e)
            }
        },
        finish(p, e) {
            const a = read()
            if (mixed) {
                if (!a.blocked && !mixed.click) mixed.move(p, e.shiftKey, true)
                return reset()
            }
            move(p, e)
            if (state.box && a.editor) {
                if (start && Math.hypot(p.x - start.x, p.y - start.y) * zoom() > 3)
                    a.editor.select(marquee(a.items, a.editor.items, a.grid, ...state.box))
            } else if (state.box) a.select(tokensInSelection(a.items, ...state.box, a.grid.size).map((t) => t.id))
            if (cmd && !a.blocked) {
                a.commit(cmd.action === "move" ? { ...cmd, position: state.destination[0].position } : cmd)
                a.send(cmd, true)
                if (cmd.action === "create") a.escape()
            }
            reset()
        },
        cancel() {
            if (cmd) read().send(cmd, true)
            reset()
        },
        key(e) {
            if (read().inactive) return read().editor ? read().shortcut(e) : false
            if (e.key === "Escape") {
                if (cmd) read().send(cmd, true)
                reset()
                read().escape()
                return true
            }
            return read().shortcut(e)
        },
    }
    return {
        tool,
        state,
        reset,
        stale: () =>
            group.some((t) => {
                const current = read().items.find((i) => i.id === t.id)
                if (!current || current.canMove !== t.canMove) return true
                if (
                    current.revision !== t.revision &&
                    mode === "move" &&
                    current.position.x === t.position.x &&
                    current.position.y === t.position.y
                )
                    group = group.map((i) => (i === t ? current : i))
                else if (current.revision !== t.revision) return true
                return false
            }),
    }
}
