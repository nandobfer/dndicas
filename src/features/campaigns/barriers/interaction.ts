import type { TableTool } from "../table/extensions"
import { add, type Point } from "../maps/geometry"
import type { Grid } from "../maps/schema"
import type { Graph, Portal, Projection } from "./schema"
import { at, diff, length, projectPointToSegment, snapBarrierPoint, wallsOf } from "./geometry"
import { connect, drawWalls } from "./graph"
import { DOOR_ICON_RADIUS, doorAt } from "./door-menu"
export type Mode = "Selecionar" | "Parede" | "Porta" | "Dividir" | "Excluir"
export type Inputs = {
    view: Projection
    mode?: Mode
    grid: Grid
    disabled: boolean
    selected: string
    select: (id: string) => void
    save: (g: Graph) => void
    remove: (id: string) => void
    operate: (d: Portal) => void
    history: (action: "undo" | "redo") => void
    exit: () => void
    error: (s: string) => void
}
const uid = () => crypto.randomUUID()
export function barrierInteraction(read: () => Inputs, zoom: () => number, paint: () => void) {
    let points: Point[] = [],
        cursor: Point | undefined,
        start: Point | undefined,
        id = "",
        control: Portal | undefined,
        dragged = false,
        preview: Graph | undefined,
        last = 0,
        timer: ReturnType<typeof setTimeout> | undefined,
        pendingDoor = ""
    function reset() {
        points = []
        cursor = start = preview = control = undefined
        id = ""
        clearTimeout(timer)
        timer = undefined
        paint()
    }
    function attempt(fn: () => void) {
        try {
            fn()
        } catch (e) {
            read().error(e instanceof Error ? e.message : "Confira a geometria.")
            reset()
        }
    }
    function finishWall() {
        const { save, view } = read()
        if (points.length >= 2 && view.graph) {
            const g = structuredClone(view.graph)
            attempt(() => {
                drawWalls(g, points, uid)
                save(g)
            })
        }
        reset()
    }
    function move(p: Point, e: PointerEvent) {
        if (control && start && length(diff(p, start)) * zoom() > 3) dragged = true
        const { view, mode, grid } = read(),
            g = view.graph
        if (!g || !mode) return
        const q = snapBarrierPoint(g, p, grid, zoom(), e.shiftKey, id)
        if (mode === "Parede") cursor = q
        if (start && id && !control) {
            const copy = structuredClone(g),
                wall = copy.walls.find((w) => w.id === id)
            if (mode === "Porta" && wall) {
                const s = wallsOf(g).get(id)!,
                    a = projectPointToSegment(snapBarrierPoint(g, start, grid, zoom(), e.shiftKey, id), s).t,
                    b = projectPointToSegment(q, s).t
                copy.doors.push({
                    id: uid(),
                    wall: id,
                    start: Math.min(a, b),
                    end: Math.max(a, b),
                    revision: 0,
                    locked: false,
                    secret: false,
                    open: false,
                })
                preview = copy
            }
            if (mode === "Selecionar" && length(diff(start, p)) * zoom() > 3) {
                if (wall) {
                    const from = start
                    const ends = copy.vertices.filter((v) => v.id === wall.a || v.id === wall.b)
                    const fixed = {
                        ...g,
                        vertices: g.vertices.filter((v) => v.id !== wall.a && v.id !== wall.b),
                        walls: g.walls.filter((w) => !ends.some((v) => w.a === v.id || w.b === v.id)),
                    }
                    let delta = diff(p, start)
                    for (const v of ends.sort((a, b) => length(diff(a, from)) - length(diff(b, from)))) {
                        const target = add(v, delta)
                        const snap = snapBarrierPoint(fixed, target, grid, zoom(), e.shiftKey)
                        if (snap !== target) {
                            delta = diff(snap, v)
                            break
                        }
                    }
                    for (const v of ends) Object.assign(v, add(v, delta))
                } else if (copy.vertices.some((v) => v.id === id))
                    Object.assign(
                        copy.vertices.find((v) => v.id === id)!,
                        q,
                    )
                else return
                preview = copy
            }
        }
        paint()
    }
    const tool: TableTool = {
        releaseDrag(p) {
            return !!control && !!start && !read().mode && length(diff(p, start)) * zoom() > 3
        },
        start(p, e) {
            const { view, mode, disabled, grid, select, remove } = read(),
                g = view.graph
            if (disabled) return !!mode
            control = doorAt(view.doors, p, zoom())
            dragged = false
            if (control) start = p
            if (!mode || !g) return !!control
            start = p
            preview = undefined
            if (mode === "Parede") {
                control = undefined
                id = ""
                const q = snapBarrierPoint(g, p, grid, zoom(), e.shiftKey),
                    now = Date.now()
                if (points.length && length(diff(points.at(-1)!, q)) * zoom() < 4 && now - last < 400) finishWall()
                else if (points.length > 2 && length(diff(points[0], q)) * zoom() <= 8) {
                    points.push(points[0])
                    finishWall()
                } else points.push(q)
                last = now
                paint()
                return true
            }
            const r = 9 / zoom(),
                wall = [...wallsOf(g)].find(([, s]) => projectPointToSegment(p, s).distance <= r)
            if (mode === "Dividir" || mode === "Porta") control = undefined
            id =
                control?.id ??
                (mode === "Selecionar" || mode === "Excluir"
                    ? (g.vertices.find((v) => length(diff(v, p)) <= r)?.id ??
                      view.doors.find((d) => projectPointToSegment(p, d).distance <= r)?.id)
                    : undefined) ??
                wall?.[0] ??
                ""
            select(id)
            if (mode === "Excluir" && id) {
                control = undefined
                remove(id)
            }
            if (mode === "Dividir" && wall)
                attempt(() => {
                    const copy = structuredClone(g)
                    connect(copy, projectPointToSegment(p, wall[1]).point, uid)
                    if (copy.walls.length > g.walls.length) read().save(copy)
                })
            return true
        },
        move,
        hover: move,
        finish(p, e) {
            const { mode, operate, remove, save } = read()
            if (control) {
                const d = control
                const click = !dragged && start && length(diff(p, start)) * zoom() <= 3 && length(diff(at(d, 0.5), p)) * zoom() <= DOOR_ICON_RADIUS
                control = undefined
                start = undefined
                if (!click) return
                if (!mode) operate(d)
                else if (timer && pendingDoor === d.id) {
                    clearTimeout(timer)
                    timer = undefined
                    remove(d.id)
                } else {
                    clearTimeout(timer)
                    pendingDoor = d.id
                    timer = setTimeout(() => {
                        timer = undefined
                        read().operate(d)
                    }, 320)
                }
                return
            }
            move(p, e)
            start = undefined
            const copy = preview
            preview = undefined
            if (copy)
                attempt(() => {
                    const v = copy.vertices.find((v) => v.id === id)
                    if (v) connect(copy, v, uid, id)
                    if (mode === "Selecionar") {
                        const wall = copy.walls.find((w) => w.id === id)
                        if (wall)
                            for (const end of [wall.a, wall.b])
                                connect(
                                    copy,
                                    copy.vertices.find((v) => v.id === end)!,
                                    uid,
                                    end,
                                )
                    }
                    if (mode === "Porta") read().select(copy.doors.at(-1)!.id)
                    save(copy)
                })
            paint()
        },
        cancel: reset,
        key(e) {
            const { mode, selected, exit, remove, history } = read()
            if (!mode) return false
            if ((e.metaKey || e.ctrlKey) && ["z", "y"].includes(e.key.toLowerCase())) {
                reset()
                history(e.shiftKey || e.key.toLowerCase() === "y" ? "redo" : "undo")
            } else if (e.key === "Escape") {
                if (!points.length && !start) exit()
                reset()
            } else if (e.key === "Enter") finishWall()
            else if (e.key === "Backspace" && points.length) {
                points.pop()
                paint()
            } else if (e.key === "Delete" && selected) remove(selected)
            else return false
            return true
        },
    }
    return { tool, reset, state: () => ({ preview, points: cursor && points.length ? [...points, cursor] : points }) }
}
