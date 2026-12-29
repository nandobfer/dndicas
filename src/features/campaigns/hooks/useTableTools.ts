import { snapPoint, type Snap } from "../tools/snapping"
import type { Point } from "../maps/geometry"
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react"
import type { Control } from "../components/maps/MapViewport"
import type { Campaign } from "../types"
import type { Preview } from "../scenes/schema"
import type { Drawing, Shape } from "../drawings/schema"
import { shapeWorldPoints, type DrawKind } from "../drawings/geometry"
import { drawDrawingSelection, drawDrawings } from "../drawings/renderer"
import { createToolInteraction, type ShapeStyle, type ToolActions } from "../tools/interaction"
import { drawVisual, drawVisuals, type VisualEntry, type VisualMeta } from "../tools/renderer"
import { shortcutMode, drawShortcuts, type ToolMode } from "../tools/shortcuts"
import { initialOptions, type MeasureMode } from "../tools/measurements"
import type { Draft, Modifiers } from "../table/touch"
import type { Options } from "../tools/schema"
import type { useToolRealtime } from "./useToolRealtime"
import { useRoom } from "../table/realtime/session"
import { useMeasureEngine } from "./useTableEngine"
import type { useCampaignDrawings } from "./useCampaignDrawings"
import type { MountedVision } from "../vision/renderer"

const noModifiers: Modifiers = { free: false, multiple: false }
/** Ferramenta e opções escolhidas na mesa. Quem guarda é a tela da mesa: a sessão renasce a cada cena ou reconexão. */
export type ToolMemory = {
    mode: ToolMode
    drawKind: DrawKind
    options: Options
    pinned: boolean
    style: ShapeStyle
    snap: Snap
}
export function useTableTools(owner: boolean, color: string, initial: ToolMode = "select", memoryRef?: RefObject<ToolMemory | null>) {
    const [saved] = useState(() => memoryRef?.current)
    const [mode, setModeState] = useState<ToolMode>(saved && (owner || saved.mode !== "focus") ? saved.mode : initial)
    const [modifiers, setModifiers] = useState(noModifiers),
        [touchDraft, storeDraft] = useState<Draft>()
    // Livre e Múltipla valem para a ferramenta em que foram ligadas.
    const [modified, remember] = useState(mode)
    if (modified !== mode) {
        remember(mode)
        setModifiers(noModifiers)
    }
    const setTouchDraft = useCallback(
        (next: Draft | undefined) =>
            storeDraft((old) =>
                old && next && old.points === next.points && old.floating === next.floating && old.ready === next.ready && old.finish === next.finish
                    ? old
                    : next,
            ),
        [],
    )
    const [drawKind, setDrawKind] = useState<DrawKind>(saved?.drawKind ?? "pen")
    const [options, setOptionsState] = useState<Options>({ ...(saved?.options ?? initialOptions) })
    const [pinned, setPinned] = useState(saved?.pinned ?? false)
    const [style, setStyleState] = useState<ShapeStyle>(
        saved?.style ?? {
            color,
            stroke: 4,
            opacity: 1,
            fill: false,
            font: 24,
            rotation: 0,
        },
    )
    const [snap, setSnap] = useState<Snap>(saved?.snap ?? "center"),
        /** Um objeto novo por pedido: vale mesmo com a ferramenta já ativa e no mesmo ponto. */
        [seed, setSeed] = useState<{ mode: ToolMode; at: Point }>()
    const [selection, select] = useState<import("../table/editor/schema").Ref[]>([])
    const selectedDrawingId = selection.length === 1 && selection[0].type === "drawing" ? selection[0].id : null
    const setSelectedDrawingId = (id: string | null) => select(id ? [{ type: "drawing", id, revision: 0 }] : [])
    const setMode = useCallback((next: ToolMode) => setModeState(next), [])
    /** Medir ou desenhar a partir de um ponto já escolhido no menu. */
    const startFrom = useCallback((next: ToolMode, at: Point) => {
        setModeState(next)
        setSeed({ mode: next, at })
    }, [])
    useLayoutEffect(() => {
        if (memoryRef) memoryRef.current = { mode, drawKind, options, pinned, style, snap }
    }, [memoryRef, mode, drawKind, options, pinned, style, snap])
    const setOptions = useCallback((patch: Partial<Options>) => setOptionsState((old) => ({ ...old, ...patch })), [])
    const setMeasureMode = useCallback((m: MeasureMode) => setOptionsState((old) => ({ ...old, mode: m })), [])
    const setStyle = useCallback((patch: Partial<ShapeStyle>) => setStyleState((old) => ({ ...old, ...patch })), [])
    const applied = useRef(color)
    useEffect(() => {
        // Só a troca da cor do participante mexe no estilo: ao renascer, vale o estilo guardado.
        if (applied.current === color) return
        applied.current = color
        setStyleState((old) => (old.color === color ? old : { ...old, color }))
    }, [color])
    return {
        mode,
        setMode,
        drawKind,
        setDrawKind: useCallback((kind: DrawKind) => setDrawKind(kind), []),
        options,
        pinned,
        setPinned,
        optionsMode: options.mode,
        setOptions,
        setMeasureMode,
        style,
        setStyle,
        selectedDrawingId,
        snap,
        setSnap,
        seed,
        startFrom,
        selection,
        select,
        setSelectedDrawingId,
        owner,
        modifiers,
        setModifiers,
        /** Rascunho ponto a ponto aberto no toque, de qualquer ferramenta. */
        touchDraft,
        setTouchDraft,
    }
}
export type TableTools = ReturnType<typeof useTableTools>

export function measureOptionsFrom(tools: TableTools) {
    return {
        options: tools.options,
        setMeasureMode: tools.setMeasureMode,
        setOptions: tools.setOptions,
    }
}

export function useTableToolCanvas({
    control,
    campaign,
    map,
    publication,
    draft,
    paused,
    placing,
    working,
    tools,
    drawings,
    realtime,
    onOpenEditor,
    onClear,
    onFocusFail,
    vision,
}: {
    control: Control | null
    campaign: Campaign
    map: Preview
    publication: number
    draft: boolean
    paused: boolean
    /** Posicionando um token: a ferramenta espera, sem capturar o clique. */
    placing: boolean
    /** Outro salvamento curto da mesa em curso. */
    working: boolean
    tools: TableTools
    drawings: ReturnType<typeof useCampaignDrawings>
    realtime: ReturnType<typeof useToolRealtime>
    onOpenEditor: (kind: "text" | "note", at: { x: number; y: number }) => void
    /** Esc sem gesto em curso. */
    onClear: () => void
    onFocusFail?: () => void
    /** Visão montada no Canvas: esconde na hora o que saiu dela. */
    vision?: RefObject<Pick<MountedVision, "hides" | "expects"> | null>
}) {
    const room = useRoom(),
        engine = useMeasureEngine()
    const active = useRef<ReturnType<typeof createToolInteraction> | null>(null)
    const planted = useRef<TableTools["seed"]>(undefined)
    const [editOverride, setEditOverride] = useState<{ id: string; shape: Shape } | undefined>()
    const latest = useRef({
        campaign,
        map,
        publication,
        draft,
        paused,
        placing,
        working,
        onClear,
        tools,
        drawings,
        realtime,
        room,
        editOverride,
        onOpenEditor,
        onFocusFail,
    })
    latest.current = {
        campaign,
        map,
        publication,
        draft,
        paused,
        placing,
        working,
        onClear,
        tools,
        drawings,
        realtime,
        room,
        editOverride,
        onOpenEditor,
        onFocusFail,
    }
    const editOverrideRef = useRef(editOverride)
    editOverrideRef.current = editOverride

    const { modifiers } = tools
    useEffect(() => control?.modifiers?.(modifiers ?? noModifiers), [control, modifiers])
    useEffect(() => {
        if (!control || draft || typeof control.addTool !== "function" || typeof control.register !== "function") return
        const memberId = campaign.me.id,
            metaOf = (id: string): VisualMeta => {
                const m = latest.current.campaign.members.find((item) => item.id === id)
                return {
                    memberId: id,
                    name: m?.name ?? "Participante",
                    color: m?.primaryColor ?? "#e2e8f0",
                }
            },
            callback = (): ToolActions => {
                const l = latest.current,
                    mode = l.tools.mode,
                    suspended = l.paused || l.placing,
                    persists = ["draw", "edit", "text", "note"].includes(mode) || (mode === "measure" && l.tools.pinned)
                return {
                    mode,
                    drawKind: l.tools.drawKind,
                    options: { ...l.tools.options, snap: l.tools.snap !== "free" },
                    pinned: l.tools.pinned,
                    snap: l.tools.snap,
                    engine: engine ?? undefined,
                    style: l.tools.style,
                    grid: l.map.grid,
                    owner: l.tools.owner,
                    suspended,
                    blocked: suspended || (persists && (l.drawings.unavailable || (mode === "edit" && !!l.drawings.failed))),
                    hold: persists && (l.working || (mode === "edit" && l.drawings.blocked)),
                    drawings: l.drawings.items,
                    selectedId: l.tools.selectedDrawingId,
                    zoom: () => control.camera().zoom,
                    begin: (visual) => {
                        engine?.preview(visual)
                        l.realtime.begin(visual)
                    },
                    update: (visual) => {
                        engine?.preview(visual)
                        l.realtime.update(visual)
                    },
                    end: l.realtime.end,
                    commit: (shape: Shape) => l.drawings.commit({ action: "create", shape }),
                    edit: (item: Drawing, shape: Shape) =>
                        l.drawings.commit({
                            action: "edit",
                            id: item.id,
                            revision: item.revision,
                            shape,
                        }),
                    editPreview: (id: string, shape: Shape | null) => setEditOverride(shape ? { id, shape } : undefined),
                    selectDrawing: l.tools.setSelectedDrawingId,
                    canEdit: (item: Drawing) => l.tools.owner || item.author === l.campaign.me.id,
                    openEditor: l.onOpenEditor,
                    focusAt: (at) => {
                        void l.realtime.sendFocus(at).then((ok) => {
                            if (!ok) l.onFocusFail?.()
                        })
                    },
                    clear: l.onClear,
                }
            },
            interaction = createToolInteraction(callback, (next) => latest.current.tools.setTouchDraft?.(next)),
            removeTool = control.addTool(interaction.tool),
            cancelOnBlock = () => {
                if (latest.current.paused || latest.current.drawings.unavailable) control.cancel()
            }
        active.current = interaction
        let cursor: Point | undefined,
            shift = false
        const canvas = control.element()
        const track = (e: PointerEvent) => {
            cursor = e.type === "pointerleave" ? undefined : control.toWorldClient(e.clientX, e.clientY)
            shift = e.shiftKey || !!latest.current.tools.modifiers?.free
            control.invalidate()
        }
        const key = (e: KeyboardEvent) => {
            if (e.key === "Shift" && cursor) {
                shift = e.type === "keydown"
                interaction.shift(cursor, shift)
                control.invalidate()
            }
        }
        const abort = new AbortController(),
            opts = { signal: abort.signal }
        canvas.addEventListener("pointermove", track, opts)
        canvas.addEventListener("pointerdown", track, opts)
        canvas.addEventListener("pointerleave", track, opts)
        canvas.addEventListener("keydown", key, opts)
        window.addEventListener("keyup", key, opts)
        cancelOnBlock()
        const undrawn = engine && control.onDraw?.(engine.diagnostics.frame)
        const full = control.register("tools", (ctx, frame) => {
                const l = latest.current,
                    override = editOverrideRef.current,
                    known = new Set(l.drawings.items.map((d) => d.id)),
                    // Os revelados por um arraste em curso só são pintados: não entram na lista nem na seleção.
                    painted = [...l.drawings.items, ...(l.room?.glimpse?.drawings.filter((d) => !known.has(d.id)) ?? [])]
                vision?.current?.expects?.(painted.map((d) => d.shape))
                for (const item of painted) {
                    const shape = override?.id === item.id ? override.shape : item.shape
                    if (override?.id !== item.id && vision?.current?.hides?.(shape, !known.has(item.id))) continue
                    if (shape.kind === "measure" && shape.options) {
                        drawVisual(
                            ctx,
                            frame,
                            {
                                memberId: item.author,
                                at: 0,
                                visual: { kind: "measure", points: shapeWorldPoints(shape), options: shape.options },
                                measure: engine?.shared,
                            },
                            {
                                ...metaOf(item.author),
                                ...(item.authorName ? { name: item.authorName } : {}),
                                color: shape.color,
                                rotation: shape.rotation,
                                stroke: shape.stroke,
                                opacity: shape.opacity,
                            },
                        )
                    } else drawDrawings(ctx, [item], override)
                }
                const entries: VisualEntry[] = l.realtime.frames.filter((f) => !vision?.current?.hides?.(f.visual, false)).map((f) => ({
                    memberId: f.memberId,
                    visual: f.visual,
                    at: f.at,
                    name: f.name,
                    measure: engine?.shared,
                }))
                const localName = l.realtime.localName?.()
                engine?.paint(l.realtime.local?.visual)
                if (l.realtime.local)
                    entries.push({
                        memberId,
                        visual: l.realtime.local.visual,
                        at: l.realtime.local.at,
                        measure: engine?.live,
                        name: localName,
                    })
                if (l.realtime.localFocus)
                    entries.push({
                        memberId,
                        visual: l.realtime.localFocus.visual,
                        at: l.realtime.localFocus.at,
                        name: localName,
                    })
                drawVisuals(ctx, frame, entries, (id) =>
                    id === memberId && l.tools.pinned ? { ...metaOf(id), ...l.tools.style } : metaOf(id),
                )
                if (
                    cursor &&
                    !l.placing &&
                    ["measure", "text", "note", "draw"].includes(l.tools.mode) &&
                    !(l.tools.mode === "draw" && l.tools.drawKind === "pen")
                ) {
                    const p = ((l.tools.mode === "measure" && engine?.hover) || snapPoint)(frame.grid, cursor, l.tools.snap, frame.camera.zoom, shift),
                        u = 1 / frame.camera.zoom
                    ctx.save()
                    ctx.beginPath()
                    ctx.arc(p.x, p.y, 5 * u, 0, Math.PI * 2)
                    ctx.lineWidth = 2 * u
                    ctx.strokeStyle = "#111827"
                    ctx.fillStyle = shift || l.tools.snap === "free" || !frame.grid.enabled ? "#fff" : "#38bdf8"
                    ctx.fill()
                    ctx.stroke()
                    ctx.restore()
                }
            }),
            selection = control.register("selection", (ctx, frame) => {
                const l = latest.current,
                    // Nas demais ferramentas o contorno só mostra o que está selecionado: a alça não responderia.
                    handles = ["edit", "select"].includes(l.tools.mode)
                for (const item of l.drawings.items) {
                    if (!l.tools.selection.some((r) => r.type === "drawing" && r.id === item.id)) continue
                    if (editOverrideRef.current?.id !== item.id && vision?.current?.hides?.(item.shape, false)) continue
                    drawDrawingSelection(
                        ctx,
                        editOverrideRef.current?.id === item.id ? editOverrideRef.current.shape : item.shape,
                        frame,
                        handles && l.tools.selection.length === 1 && (l.tools.owner || item.author === l.campaign.me.id),
                    )
                }
            })
        control.invalidate()
        return () => {
            control.cancel()
            abort.abort()
            interaction.tool.cancel()
            active.current = null
            removeTool()
            undrawn?.()
            full()
            selection()
        }
    }, [control, draft, campaign.me.id, engine, vision])

    useEffect(() => {
        if (draft || !control || typeof control.cancel !== "function") return
        // Trocar de ferramenta encerra a captura anterior sem alterar o estado persistente.
        control.cancel()
        active.current?.tool.cancel()
        if (tools.seed && tools.seed !== planted.current && !paused) {
            planted.current = tools.seed
            if (tools.seed.mode === tools.mode) active.current?.seed(tools.seed.at)
        }
        control.invalidate()
    }, [control, draft, tools.mode, tools.seed, tools.drawKind, tools.optionsMode, paused, publication])

    useEffect(() => {
        if (draft || !control || typeof control.element !== "function") return
        const element = control.element(),
            onKeyDown = (e: KeyboardEvent) => {
                if (paused || e.isComposing || e.defaultPrevented || document.activeElement !== element) return
                const mode = shortcutMode(e, tools.owner)
                if (mode) {
                    e.preventDefault()
                    tools.setMode(mode)
                    return
                }
                if (tools.mode === "draw" && drawShortcuts[e.code] && !e.ctrlKey && !e.metaKey && !e.altKey) {
                    e.preventDefault()
                    tools.setDrawKind(drawShortcuts[e.code] as DrawKind)
                }
            }
        element.addEventListener("keydown", onKeyDown)
        return () => element.removeEventListener("keydown", onKeyDown)
    }, [control, tools, draft, paused])

    useEffect(() => {
        const hasAnimated =
            realtime.frames.some((f) => f.visual.kind === "ping" || f.visual.kind === "focus") ||
            realtime.local?.visual.kind === "ping" ||
            realtime.localFocus?.visual.kind === "focus"
        if (!control || !hasAnimated) return
        const timer = setInterval(() => control.invalidate(), 50)
        return () => clearInterval(timer)
    }, [control, realtime.frames, realtime.local, realtime.localFocus])

    return { editOverride, setEditOverride }
}
