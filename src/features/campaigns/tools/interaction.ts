import { snapPoint, type Snap } from "./snapping"
import { add } from "../maps/geometry"
import { shapeWorldPoints } from "../drawings/geometry"
import { snapToGrid, type Point } from "../maps/geometry"
import type { Grid } from "../maps/schema"
import type { TableTool } from "../table/extensions"
import type { Drawing, Shape } from "../drawings/schema"
import {
    drawKinds,
    newShape,
    normalizeSquare,
    resizeAnchor,
    transformDrag,
    simplifyStroke,
    hitTestDrawing,
    type DrawKind,
} from "../drawings/geometry"
import { snapMeasurePoint } from "./measurements"
import type { Options, Visual } from "./schema"
import type { ToolMode } from "./shortcuts"

export type ShapeStyle = {
    color: string
    stroke: number
    opacity: number
    fill: boolean
    font: number
    rotation: number
}
export type ToolActions = {
    mode: ToolMode
    drawKind: DrawKind
    options: Options
    pinned?: boolean
    snap?: Snap
    style: ShapeStyle
    grid: Grid
    owner: boolean
    blocked: boolean
    drawings: Drawing[]
    selectedId?: string | null
    zoom: () => number
    begin: (visual: Visual) => void
    update: (visual: Visual) => void
    end: (final?: Visual) => void
    commit: (shape: Shape) => void
    edit: (drawing: Drawing, shape: Shape) => void
    editPreview: (id: string, shape: Shape | null) => void
    selectDrawing: (id: string | null) => void
    canEdit: (drawing: Drawing) => boolean
    openEditor: (kind: "text" | "note", at: Point) => void
    focusAt: (at: Point) => void
    setMode: (mode: ToolMode) => void
}
type State = {
    kind: "pointer" | "measure" | "draw" | "edit" | "focus" | "open"
    start: Point
    last: Point
    downAt: number
    moved: boolean
    points: Point[]
    drawKind?: DrawKind
    previewStarted?: boolean
    editItem?: Drawing
    original?: Shape
    anchor?: Point
}
const measureVisual = (points: Point[], options: Options, style?: ShapeStyle): Visual => ({
    kind: "measure",
    ...(style ? { style: { color: style.color, stroke: style.stroke, opacity: style.opacity } } : {}),
    points: points.map((p) => ({ ...p })),
    options,
})
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

function buildShape(kind: DrawKind, points: Point[], style: ShapeStyle): Shape | null {
    return newShape(
        kind,
        points.map((p) => ({ ...p })),
        style,
    )
}

export function createToolInteraction(read: () => ToolActions) {
    let state: State | undefined
    let seeded = false
    const reset = () => {
        state = undefined
        seeded = false
    }
    const snap = (a: ToolActions, p: Point, free: boolean) =>
        a.snap ? snapPoint(a.grid, p, a.snap, a.zoom(), free) : snapToGrid(a.grid, p, free)
    const currentShape = (a: ToolActions): Shape | null => {
        if (!state || state.kind !== "draw" || !state.drawKind) return null
        const style = { ...a.style }
        const points =
            state.drawKind === "pen"
                ? simplifyStroke(state.points, 1.5)
                : state.drawKind === "polygon"
                  ? state.points
                  : state.points.slice(0, 2)
        return buildShape(state.drawKind, points, style)
    }
    const updateDraw = (a: ToolActions) => {
        const shape = currentShape(a)
        if (!shape || !state) return
        if (!state.previewStarted) {
            state.previewStarted = true
            a.begin({ kind: "preview", shape })
        } else a.update({ kind: "preview", shape })
    }
    const tool: TableTool = {
        start(p, e) {
            const a = read()
            if (a.blocked) return false
            if (seeded && state) {
                seeded = false
                tool.move(p, e)
                return true
            }
            const free = e.shiftKey,
                now = performance.now()
            if (a.mode === "pointer") {
                state = {
                    kind: "pointer",
                    start: p,
                    last: p,
                    downAt: now,
                    moved: false,
                    points: [p],
                }
                a.begin({ kind: "pointer", at: p })
                return true
            }
            if (a.mode === "measure") {
                const q = a.snap ? snap(a, p, free) : snapMeasurePoint(a.grid, p, free, a.options.snap)
                state = {
                    kind: "measure",
                    start: q,
                    last: q,
                    downAt: now,
                    moved: false,
                    points: [q, q],
                }
                a.begin(measureVisual(state.points, a.options, a.pinned ? a.style : undefined))
                return true
            }
            if (a.mode === "text" || a.mode === "note") {
                const at = snap(a, p, free)
                state = {
                    kind: "open",
                    start: at,
                    last: at,
                    downAt: now,
                    moved: false,
                    points: [at],
                }
                a.openEditor(a.mode, at)
                return true
            }
            if (a.mode === "draw") {
                if (!drawKinds.includes(a.drawKind)) return false
                const q = a.drawKind === "pen" ? p : snap(a, p, free)
                state = {
                    kind: "draw",
                    start: q,
                    last: q,
                    downAt: now,
                    moved: false,
                    points: a.drawKind === "pen" ? [q] : [q, q],
                    drawKind: a.drawKind,
                }
                return true
            }
            if (a.mode === "edit") {
                const zoom = a.zoom(),
                    selected = a.drawings.find((d) => d.id === a.selectedId),
                    anchor = selected && a.canEdit(selected) ? resizeAnchor(selected.shape, p, 7 / zoom, a.grid) : undefined,
                    hit = anchor ? selected : hitTestDrawing(a.drawings, p, 8 / Math.max(0.001, zoom), a.grid)
                a.selectDrawing(hit?.id ?? null)
                state = {
                    kind: "edit",
                    start: p,
                    last: p,
                    downAt: now,
                    moved: false,
                    points: [p],
                    editItem: hit,
                    anchor,
                    original: hit?.shape,
                }
                return true
            }
            if (a.mode === "focus") {
                if (!a.owner) return false
                state = {
                    kind: "focus",
                    start: p,
                    last: p,
                    downAt: now,
                    moved: false,
                    points: [p],
                }
                return true
            }
            return false
        },
        move(p, e) {
            const a = read()
            if (!state) return
            const free = e.shiftKey
            state.last = p
            if (distance(p, state.start) * Math.max(0.001, a.zoom()) > 3) state.moved = true
            if (state.kind === "pointer") {
                a.update({ kind: "pointer", at: p })
            } else if (state.kind === "measure") {
                const q = a.snap ? snap(a, p, free) : snapMeasurePoint(a.grid, p, free, a.options.snap)
                state.points[state.points.length - 1] = q
                state.last = q
                a.update(measureVisual(state.points, a.options, a.pinned ? a.style : undefined))
            } else if (state.kind === "draw") {
                const q = state.drawKind === "pen" ? p : snap(a, p, free)
                if (state.drawKind === "pen") {
                    const last = state.points[state.points.length - 1]
                    if (state.points.length >= 1024) state.points = state.points.filter((_, i) => i % 2 === 0)
                    if (distance(last, q) * Math.max(0.001, a.zoom()) >= 1.5) state.points.push(q)
                } else if (state.drawKind === "polygon") {
                    state.points[state.points.length - 1] = q
                } else if (state.drawKind === "square") {
                    state.points[0] = state.start
                    state.points[1] = normalizeSquare(state.start, q)
                } else {
                    state.points[0] = state.start
                    state.points[1] = q
                }
                state.last = q
                updateDraw(a)
            } else if (state.kind === "edit" && state.editItem && state.original && a.canEdit(state.editItem)) {
                const origin = state.anchor ? state.start : shapeWorldPoints(state.original)[0]
                const point = add(origin, add(p, state.start, -1))
                state.last = add(state.start, add(snap(a, point, free), origin, -1))
                if (state.moved) a.editPreview(state.editItem.id, transformDrag(state.original, state.start, state.last, state.anchor))
            } else if (state.kind === "focus") {
                state.last = p
            }
        },
        hover(p, e) {
            if (seeded) tool.move(p, e)
        },
        finish(p, e) {
            const a = read()
            if (!state) return
            if (a.blocked) return tool.cancel()
            tool.move(p, e)
            const s = state
            if (s.kind === "pointer") {
                const quick = !s.moved && performance.now() - s.downAt < 350
                a.end(quick ? { kind: "ping", at: s.start } : undefined)
            } else if (s.kind === "measure") {
                const fixed = a.pinned && newShape("measure", s.points, { ...a.style, rotation: 0, options: a.options })
                if (fixed) a.commit(fixed)
                a.end()
            } else if (s.kind === "draw") {
                const shape = currentShape(a)
                if (shape) {
                    const valid =
                        s.drawKind === "polygon" ? shape.points.length >= 3 : s.drawKind === "pen" ? shape.points.length >= 2 : true
                    if (valid) a.commit(shape)
                }
                if (s.previewStarted) a.end()
            } else if (s.kind === "edit") {
                if (s.editItem && s.original && a.canEdit(s.editItem) && s.moved) {
                    const shape = transformDrag(s.original, s.start, s.last, s.anchor)
                    a.editPreview(s.editItem.id, null)
                    a.edit(s.editItem, shape)
                } else {
                    if (s.editItem) a.editPreview(s.editItem.id, null)
                }
            } else if (s.kind === "focus") {
                a.focusAt(s.last)
            }
            reset()
        },
        cancel() {
            if (!state) return
            const a = read()
            if (state.kind === "pointer" || state.kind === "measure" || state.kind === "draw") a.end()
            if (state.kind === "edit" && state.editItem) a.editPreview(state.editItem.id, null)
            reset()
        },
        key(e) {
            const a = read()
            if (e.key === "Escape") {
                if (state) {
                    tool.cancel()
                    return true
                }
                if (a.mode !== "select") {
                    a.selectDrawing(null)
                    a.setMode("select")
                    return true
                }
                return false
            }
            if (!state) return false
            if (e.code === "KeyF" && state.kind === "measure" && a.options.mode === "path" && state.points.length < 128) {
                state.points.push({ ...state.points[state.points.length - 1] })
                a.update(measureVisual(state.points, a.options, a.pinned ? a.style : undefined))
                return true
            }
            if (e.code === "KeyF" && state.kind === "draw" && state.drawKind === "polygon" && state.points.length < 1024) {
                state.points.push({ ...state.points[state.points.length - 1] })
                updateDraw(a)
                return true
            }
            if (e.key === "Backspace") {
                if (state.kind === "measure" && a.options.mode === "path" && state.points.length > 2) {
                    state.points.splice(-2, 1)
                    a.update(measureVisual(state.points, a.options, a.pinned ? a.style : undefined))
                    return true
                }
                if (state.kind === "draw" && state.drawKind === "polygon" && state.points.length > 2) {
                    state.points.splice(-2, 1)
                    updateDraw(a)
                    return true
                }
            }
            return false
        },
    }
    return {
        tool,
        reset,
        seed(p: Point) {
            tool.cancel()
            seeded = tool.start(p, { shiftKey: false } as PointerEvent)
        },
        shift(p: Point, shiftKey: boolean) {
            if (state) tool.move(p, { shiftKey } as PointerEvent)
        },
    }
}
