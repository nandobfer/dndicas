import { snapPoint, type Snap } from "./snapping"
import { add } from "../maps/geometry"
import { shapeWorldPoints } from "../drawings/geometry"
import { snapToGrid, type Point } from "../maps/geometry"
import type { Grid } from "../maps/schema"
import type { TableTool } from "../table/extensions"
import { DWELL_MS, TOUCH_REACH, type Draft, type ToolEvent } from "../table/touch"
import type { Drawing, Shape } from "../drawings/schema"
import {
    drawKinds,
    newShape,
    normalizeSquare,
    resizeAnchor,
    touchAnchor,
    transformDrag,
    simplifyStroke,
    hitTestDrawing,
    type DrawKind,
} from "../drawings/geometry"
import { snapMeasurePoint, type MeasureMode } from "./measurements"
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
    /** Motor da mesa: encaixe da ferramenta de medição e contagem do gesto. Sem ele, vale a conta clássica. */
    engine?: {
        begin(mode: MeasureMode): void
        aim: typeof snapPoint
        /** `final`: soltou ou concluiu com esta medida. Sem ela, cancelou. */
        end(final?: { grid: Grid; points: Point[] }): void
    }
    style: ShapeStyle
    grid: Grid
    owner: boolean
    /** Fora de uso: o gesto passa adiante e pode mover a câmera. */
    blocked: boolean
    /** Salvamento curto em curso: o gesto fica retido, sem agir e sem mover a câmera. */
    hold?: boolean
    /** Outro fluxo está por cima (posicionar token, paredes, janela) e cuida do Esc. */
    suspended?: boolean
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
    /** Esc sem gesto: limpa a seleção e a autoria, sem trocar a ferramenta. */
    clear: () => void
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
    /** Caminho ou polígono feito no toque: continua entre um toque e outro até Concluir. */
    draft?: boolean
    /** O último ponto ainda acompanha o dedo. */
    floating?: boolean
    /** Rascunho aberto pelo gesto em curso. */
    fresh?: boolean
}
const measureVisual = (points: Point[], options: Options, style?: ShapeStyle): Visual => ({
    kind: "measure",
    ...(style ? { style: { color: style.color, stroke: style.stroke, opacity: style.opacity } } : {}),
    points: points.map((p) => ({ ...p })),
    options,
})
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
/** Clicar e soltar no mesmo ponto não mediu nada. */
const measured = (points: Point[]) => points.some((p) => distance(p, points[0]) > 0)

function buildShape(kind: DrawKind, points: Point[], style: ShapeStyle): Shape | null {
    return newShape(
        kind,
        points.map((p) => ({ ...p })),
        style,
    )
}

export function createToolInteraction(read: () => ToolActions, onDraft?: (draft: Draft | undefined) => void) {
    let state: State | undefined
    let seeded = false
    /** Fim de qualquer gesto. Só quem concluiu passa os pontos finais. */
    const reset = (points?: Point[]) => {
        const drafting = state?.draft
        if (state?.kind === "measure") {
            const a = read()
            a.engine?.end(points && measured(points) ? { grid: a.grid, points } : undefined)
        }
        state = undefined
        seeded = false
        if (drafting) onDraft?.(undefined)
    }
    const pathLike = (a: ToolActions) =>
        (a.mode === "measure" && a.options.mode === "path") || (a.mode === "draw" && a.drawKind === "polygon")
    const aim = (a: ToolActions, p: Point, free: boolean) =>
        a.mode === "draw" || a.snap ? snap(a, p, free) : snapMeasurePoint(a.grid, p, free, a.options.snap)
    /** Um ponto só ainda não é traço: a prévia repete o ponto, como o primeiro clique do mouse. */
    const traced = (points: Point[]) => (points.length === 1 ? [points[0], points[0]] : points)
    function showDraft(a: ToolActions, first = false) {
        if (!state?.draft) return
        if (state.kind === "draw") updateDraw(a)
        else {
            const visual = measureVisual(traced(state.points), a.options, a.pinned ? a.style : undefined)
            if (first) a.begin(visual)
            else a.update(visual)
        }
        const fixed = state.points.length - Number(!!state.floating)
        onDraft?.({
            points: fixed,
            floating: !!state.floating,
            ready: fixed >= (state.kind === "draw" ? 3 : 2),
            add: addPoint,
            undo,
            finish: conclude,
            cancel: () => tool.cancel(),
        })
    }
    const limit = () => (state?.kind === "draw" ? 1024 : 128)
    /** Fixa a ponta que acompanha o dedo ou o mouse e abre a próxima. */
    function addPoint() {
        if (!state || state.points.length >= limit() || (state.draft && !state.floating)) return false
        const a = read()
        state.points.push({ ...state.points[state.points.length - 1] })
        if (state.draft) showDraft(a)
        else if (state.kind === "draw") updateDraw(a)
        else a.update(measureVisual(state.points, a.options, a.pinned ? a.style : undefined))
        return true
    }
    function undo() {
        if (!state?.draft) return
        if (state.points.length - Number(!!state.floating) <= 1) return tool.cancel()
        state.points.splice(state.floating ? -2 : -1, 1)
        showDraft(read())
    }
    function conclude() {
        const a = read()
        if (!state?.draft || a.blocked) return
        // A ponta sob o dedo só vira ponto ao soltar.
        const points = state.floating ? state.points.slice(0, -1) : state.points
        if (state.kind === "measure") {
            const fixed = a.pinned && points.length > 1 && newShape("measure", points, { ...a.style, rotation: 0, options: a.options })
            if (fixed) a.commit(fixed)
        } else if (points.length > 2) {
            const shape = buildShape("polygon", points, a.style)
            if (shape) a.commit(shape)
        }
        a.end()
        reset(points)
    }
    function draftStart(a: ToolActions, p: Point, e: ToolEvent) {
        // Cheio: o toque não põe ponto nem ponta, então não há o que encaixar.
        if (state && state.points.length >= limit()) {
            showDraft(a)
            return true
        }
        if (!state && a.mode === "measure") a.engine?.begin(a.options.mode)
        const q = aim(a, p, e.shiftKey)
        if (seeded && state) {
            // "Medir daqui" já deixou o primeiro ponto.
            seeded = false
            state.draft = true
            state.points = [state.start]
        }
        const first = !state
        state ??= {
            kind: a.mode === "draw" ? "draw" : "measure",
            start: q,
            last: q,
            downAt: 0,
            moved: false,
            points: [q],
            draft: true,
            fresh: true,
            ...(a.mode === "draw" ? { drawKind: a.drawKind } : {}),
        }
        if (!first || e.intent === "drag") {
            state.points.push(q)
            state.floating = true
        }
        showDraft(a, first)
        return true
    }
    const snap = (a: ToolActions, p: Point, free: boolean) =>
        a.snap
            ? ((a.mode === "measure" && a.engine?.aim) || snapPoint)(a.grid, p, a.snap, a.zoom(), free)
            : snapToGrid(a.grid, p, free)
    const currentShape = (a: ToolActions): Shape | null => {
        if (!state || state.kind !== "draw" || !state.drawKind) return null
        const style = { ...a.style }
        const points =
            state.drawKind === "pen"
                ? simplifyStroke(state.points, 1.5)
                : state.drawKind === "polygon"
                  ? traced(state.points)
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
        // Apontar ao vivo começa com o dedo parado; os demais modos esperam o arraste.
        dwell: () => (read().mode === "pointer" ? DWELL_MS : undefined),
        start(p, e) {
            const a = read()
            if (a.blocked) return false
            if (a.hold) return true
            if (e.intent && pathLike(a)) return draftStart(a, p, e)
            if (state?.draft) tool.cancel()
            if (e.intent === "drag" && ["text", "note", "focus"].includes(a.mode)) return false
            // Um toque curto não mede nem desenha; ele também não pode passar para outra ferramenta.
            if (e.intent === "tap" && !seeded && ["measure", "draw"].includes(a.mode)) return true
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
                a.engine?.begin(a.options.mode)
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
                    anchor =
                        selected && a.canEdit(selected)
                            ? e.intent
                                ? touchAnchor(selected.shape, p, zoom, e.intent, a.grid)
                                : resizeAnchor(selected.shape, p, 7 / zoom, a.grid)
                            : undefined,
                    reach = 8 / Math.max(0.001, zoom),
                    // O dedo só arrasta o desenho já selecionado; no toque curto, o alcance cresce se nada foi acertado.
                    hit = anchor
                        ? selected
                        : e.intent === "drag"
                          ? selected && hitTestDrawing([selected], p, reach, a.grid)
                          : (hitTestDrawing(a.drawings, p, reach, a.grid) ??
                            (e.intent && hitTestDrawing(a.drawings, p, TOUCH_REACH / Math.max(0.001, zoom), a.grid)))
                if (e.intent === "drag" && !hit) return false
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
            if (state.draft) {
                if (!state.floating) return
                state.points[state.points.length - 1] = aim(a, p, free)
                return showDraft(a)
            }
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
            if (a.blocked || (a.hold && state.kind === "edit")) return tool.cancel()
            tool.move(p, e)
            const s = state
            if (s.draft) {
                const [previous, end] = s.points.slice(-2)
                if (s.floating && distance(previous, end) * a.zoom() < 1) s.points.pop()
                s.floating = s.fresh = false
                return showDraft(a)
            }
            if (s.kind === "pointer") {
                const quick = e.intent ? e.intent === "tap" : !s.moved && performance.now() - s.downAt < 350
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
            reset(s.points)
        },
        cancel() {
            if (!state) return
            const a = read()
            if (state.kind === "pointer" || state.kind === "measure" || state.kind === "draw") a.end()
            if (state.kind === "edit" && state.editItem) a.editPreview(state.editItem.id, null)
            reset()
        },
        pause() {
            if (!state?.draft || state.fresh) return tool.cancel()
            if (state.floating) state.points.pop()
            state.floating = false
            showDraft(read())
        },
        interrupt() {
            if (state?.draft || seeded) tool.cancel()
        },
        key(e) {
            const a = read()
            if (e.key === "Escape") {
                if (state) {
                    tool.cancel()
                    return true
                }
                // Em Mover e Selecionar quem limpa é a ferramenta de tokens.
                if (a.suspended || a.mode === "select" || a.mode === "pan") return false
                a.clear()
                return true
            }
            if (!state) return false
            const joined = state.kind === "measure" ? a.options.mode === "path" : state.drawKind === "polygon"
            if (e.code === "KeyF" && joined && addPoint()) return true
            if (state.draft && ["Backspace", "Enter"].includes(e.key)) {
                if (e.key === "Enter") conclude()
                else undo()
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
            seeded = tool.start(p, { shiftKey: false } as ToolEvent) && !!state
        },
        shift(p: Point, shiftKey: boolean) {
            if (state) tool.move(p, { shiftKey } as ToolEvent)
        },
    }
}
