import { useCallback, useEffect, useRef, useState } from "react"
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
import type { Options } from "../tools/schema"
import type { useToolRealtime } from "./useToolRealtime"
import type { useCampaignDrawings } from "./useCampaignDrawings"

export function useTableTools(owner: boolean, color: string) {
    const [mode, setModeState] = useState<ToolMode>("select")
    const [drawKind, setDrawKind] = useState<DrawKind>("pen")
    const [options, setOptionsState] = useState<Options>({ ...initialOptions })
    const [pinned, setPinned] = useState(false)
    const [style, setStyleState] = useState<ShapeStyle>({
        color,
        stroke: 4,
        opacity: 1,
        fill: false,
        font: 24,
        rotation: 0,
    })
    const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null)
    const setMode = useCallback((next: ToolMode) => setModeState(next), [])
    const setOptions = useCallback((patch: Partial<Options>) => setOptionsState((old) => ({ ...old, ...patch })), [])
    const setMeasureMode = useCallback((m: MeasureMode) => setOptionsState((old) => ({ ...old, mode: m })), [])
    const setStyle = useCallback((patch: Partial<ShapeStyle>) => setStyleState((old) => ({ ...old, ...patch })), [])
    useEffect(() => {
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
        setSelectedDrawingId,
        owner,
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
    tools,
    drawings,
    realtime,
    onOpenEditor,
    onFocusFail,
}: {
    control: Control | null
    campaign: Campaign
    map: Preview
    publication: number
    draft: boolean
    paused: boolean
    tools: TableTools
    drawings: ReturnType<typeof useCampaignDrawings>
    realtime: ReturnType<typeof useToolRealtime>
    onOpenEditor: (kind: "text" | "note", at: { x: number; y: number }) => void
    onFocusFail?: () => void
}) {
    const [editOverride, setEditOverride] = useState<{ id: string; shape: Shape } | undefined>()
    const latest = useRef({
        campaign,
        map,
        publication,
        draft,
        paused,
        tools,
        drawings,
        realtime,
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
        tools,
        drawings,
        realtime,
        editOverride,
        onOpenEditor,
        onFocusFail,
    }
    const editOverrideRef = useRef(editOverride)
    editOverrideRef.current = editOverride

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
                    mode = l.tools.mode
                return {
                    mode,
                    drawKind: l.tools.drawKind,
                    options: l.tools.options,
                    pinned: l.tools.pinned,
                    style: l.tools.style,
                    grid: l.map.grid,
                    owner: l.tools.owner,
                    blocked:
                        l.paused ||
                        ((["draw", "edit", "text", "note"].includes(mode) || (mode === "measure" && l.tools.pinned)) &&
                            (l.drawings.blocked || !!l.drawings.failed)),
                    drawings: l.drawings.items,
                    selectedId: l.tools.selectedDrawingId,
                    zoom: () => control.camera().zoom,
                    begin: l.realtime.begin,
                    update: l.realtime.update,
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
                    setMode: l.tools.setMode,
                }
            },
            interaction = createToolInteraction(callback),
            removeTool = control.addTool(interaction.tool),
            cancelOnBlock = () => {
                if (latest.current.paused || latest.current.drawings.blocked) control.cancel()
            }
        cancelOnBlock()
        const full = control.register("tools", (ctx, frame) => {
                const l = latest.current,
                    override = editOverrideRef.current
                for (const item of l.drawings.items) {
                    const shape = override?.id === item.id ? override.shape : item.shape
                    if (shape.kind === "measure" && shape.options) {
                        drawVisual(
                            ctx,
                            frame,
                            {
                                memberId: item.author,
                                at: 0,
                                visual: { kind: "measure", points: shapeWorldPoints(shape), options: shape.options },
                            },
                            { ...metaOf(item.author), color: shape.color, stroke: shape.stroke, opacity: shape.opacity },
                        )
                    } else drawDrawings(ctx, [item], override)
                }
                const entries: VisualEntry[] = l.realtime.frames.map((f) => ({
                    memberId: f.memberId,
                    visual: f.visual,
                    at: f.at,
                }))
                if (l.realtime.local)
                    entries.push({
                        memberId,
                        visual: l.realtime.local.visual,
                        at: l.realtime.local.at,
                    })
                if (l.realtime.localFocus)
                    entries.push({
                        memberId,
                        visual: l.realtime.localFocus.visual,
                        at: l.realtime.localFocus.at,
                    })
                drawVisuals(ctx, frame, entries, metaOf)
            }),
            selection = control.register("selection", (ctx, frame) => {
                const l = latest.current
                if (l.tools.mode !== "edit" || !l.tools.selectedDrawingId) return
                const item = l.drawings.items.find((d) => d.id === l.tools.selectedDrawingId)
                if (!item) return
                drawDrawingSelection(
                    ctx,
                    editOverrideRef.current?.id === item.id ? editOverrideRef.current.shape : item.shape,
                    frame,
                    l.tools.owner || item.author === l.campaign.me.id,
                )
            })
        control.invalidate()
        return () => {
            control.cancel()
            removeTool()
            full()
            selection()
        }
    }, [control, draft, campaign.me.id])

    useEffect(() => {
        if (draft || !control || typeof control.cancel !== "function") return
        // Trocar de ferramenta encerra a captura anterior sem alterar o estado persistente.
        control.cancel()
        control.invalidate()
    }, [control, draft, tools.mode, tools.drawKind, tools.optionsMode, paused, publication])

    useEffect(() => {
        if (draft || !control || typeof control.element !== "function") return
        const element = control.element(),
            onKeyDown = (e: KeyboardEvent) => {
                if (e.defaultPrevented || document.activeElement !== element) return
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
        window.addEventListener("keydown", onKeyDown)
        return () => window.removeEventListener("keydown", onKeyDown)
    }, [control, tools, draft])

    useEffect(() => {
        const selected = tools.selectedDrawingId
        if (selected && !drawings.items.some((d) => d.id === selected)) tools.setSelectedDrawingId(null)
    }, [drawings.items, tools])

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
