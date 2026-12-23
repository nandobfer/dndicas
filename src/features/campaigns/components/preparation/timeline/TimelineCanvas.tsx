"use client"

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Background, BackgroundVariant, ReactFlow, ReactFlowProvider, useReactFlow, useStore, ViewportPortal, type Connection, type Edge, type Node } from "@xyflow/react"
import { MapPin, Maximize, Minus, Plus, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { randomId } from "@/lib/random-id"
import { cn } from "@/lib/utils"
import { PLAN_ZOOM } from "../../../plan/camera"
import { connectCommands } from "../../../plan/commands"
import { dropMark, planDrop, type PlanDrop } from "../../../plan/layout"
import { describeItem, kindsAt, neighborOf, visibleLines, type PlanDirection } from "../../../plan/view"
import { TIMELINE_EDGES } from "./edges"
import { anchorsOf, HANDLE, LEVEL_SCALE, MapFocusContext, TIMELINE_NODES, type MapFocus } from "./nodes"
import { useTimeline, useTimelineActions } from "./timeline-context"
import { useTimelineCamera, useTimelineLevel } from "./useTimelineCamera"

const FLOW_THEME = { background: "transparent", "--xy-background-pattern-dots-color-default": "rgb(255 255 255 / 0.12)" } as React.CSSProperties
const DIRECTIONS: Partial<Record<string, PlanDirection>> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" }
/** Antes disto o gesto ainda é um clique. */
const DRAG_THRESHOLD = 4

type Reused<T> = ReadonlyMap<string, { key: string; item: T }>
function reuse<T extends { id: string }>(items: readonly T[], before?: Reused<T>): Reused<T> {
    return new Map(
        items.map((item) => {
            const key = JSON.stringify(item)
            const known = before?.get(item.id)
            return [item.id, known?.key === key ? known : { key, item }]
        }),
    )
}
/** Guarda o objeto anterior de cada item igual: o React Flow só mexe no que mudou, sem piscar. */
function useReused<T extends { id: string }>(items: T[]): T[] {
    const [state, setState] = useState(() => ({ items, reused: reuse(items) }))
    const now = state.items === items ? state : { items, reused: reuse(items, state.reused) }
    if (now !== state) setState(now)
    const { reused } = now
    return useMemo(() => [...reused.values()].map(({ item }) => item), [reused])
}

interface Drag {
    id: string
    x: number
    y: number
    drop: PlanDrop | null
}

export interface TimelineCanvasProps {
    selected: string | null
    start: string | null
    /** Largura coberta pelo painel. */
    right: number
    className?: string
    children?: ReactNode
}

export function TimelineCanvas(props: TimelineCanvasProps) {
    return (
        <ReactFlowProvider>
            <Canvas {...props} />
        </ReactFlowProvider>
    )
}

function Canvas({ selected, start, right, className, children }: TimelineCanvasProps) {
    const model = useTimeline()
    const { content, tree, layout, stages, issues } = model
    const { editable, revision, run, open, menu } = useTimelineActions()
    const flow = useReactFlow()
    const root = useRef<HTMLDivElement>(null)
    const level = useTimelineLevel()
    const zoomed = useStore((state) => [state.transform[2] <= PLAN_ZOOM.min, state.transform[2] >= PLAN_ZOOM.max].join())
    // O foco do teclado fica no botão de voltar.
    const goBack = useCallback((id: string | null) => open(id, false), [open])
    const camera = useTimelineCamera({ selected, start, right, onOpen: goBack })
    const [active, setActive] = useState<string | null>(null)
    const [spoken, say] = useState("")
    const [drag, setDrag] = useState<Drag | null>(null)

    const shown = useMemo(() => tree.sequence.filter((node) => kindsAt(level).includes(node.kind)), [tree, level])
    const nodes = useReused(
        useMemo<Node[]>(
            () => [
                ...layout.arcs.map(({ id, x, y, width, height }): Node => ({ id, type: "arc", position: { x, y }, width, height, data: {}, zIndex: 0 })),
                ...shown.map((node): Node => {
                    const { x, y, width, height } = layout.boxes.get(node.id)!
                    const anchors = anchorsOf(node, node.parentId ? tree.byId.get(node.parentId)!.kind : null, { width, height })
                    const handle = (side: "in" | "out") => ({ id: side, type: side === "in" ? ("target" as const) : ("source" as const), position: anchors[side].position, x: anchors[side].x - HANDLE / 2, y: anchors[side].y - HANDLE / 2, width: HANDLE, height: HANDLE })
                    return { id: node.id, type: "plan", position: { x, y }, width, height, data: {}, zIndex: tree.ancestorsOf(node.id).length * 2 + 1, handles: [handle("in"), handle("out")] }
                }),
            ],
            [layout, shown, tree],
        ),
    )
    const edges = useReused(
        useMemo<Edge[]>(() => {
            const depth = (id: string) => tree.ancestorsOf(id).length
            return visibleLines(layout.lines, new Set(shown.map((node) => node.id)), tree.byId).map((line): Edge => ({ id: line.id, type: "plan", source: line.from, target: line.to, sourceHandle: "out", targetHandle: "in", data: { ...line }, zIndex: Math.max(depth(line.from), depth(line.to)) * 2 }))
        }, [layout, shown, tree]),
    )

    const focusItem = useCallback(
        (id: string) => {
            setActive(null)
            if (selected === id) camera.focus(id)
            else open(id)
        },
        [selected, camera, open],
    )

    const now = useRef({ content, layout, revision })
    useLayoutEffect(() => {
        now.current = { content, layout, revision }
    }, [content, layout, revision])
    const cancelDrag = useRef<(() => void) | null>(null)
    useEffect(() => () => cancelDrag.current?.(), [])
    const grip = useCallback(
        (event: ReactPointerEvent, id: string) => {
            if (event.button !== 0 || event.pointerType === "touch") return
            event.preventDefault()
            event.stopPropagation()
            const from = { x: event.clientX, y: event.clientY }
            // A revisão é a do começo do gesto: o que mudar no meio dele vira conflito, não uma troca às cegas.
            const seen = now.current.revision
            let latest: Drag | null = null
            const stop = () => {
                window.removeEventListener("pointermove", move)
                window.removeEventListener("pointerup", up)
                window.removeEventListener("pointercancel", stop)
                window.removeEventListener("keydown", key, true)
                cancelDrag.current = null
                setDrag(null)
            }
            const move = ({ clientX: x, clientY: y }: globalThis.PointerEvent) => {
                if (!latest && Math.hypot(x - from.x, y - from.y) < DRAG_THRESHOLD) return
                latest = { id, x, y, drop: planDrop(now.current.content, now.current.layout, id, flow.screenToFlowPosition({ x, y })) }
                setDrag(latest)
            }
            const up = () => {
                stop()
                const drop = latest?.drop
                const node = now.current.content.nodes.find((item) => item.id === id)
                if (drop && node && (drop.parentId !== node.parentId || drop.index !== node.order)) void run([{ type: "move", id, ...drop }], seen)
            }
            const key = (pressed: globalThis.KeyboardEvent) => {
                if (pressed.key !== "Escape") return
                pressed.stopPropagation()
                stop()
            }
            window.addEventListener("pointermove", move)
            window.addEventListener("pointerup", up)
            window.addEventListener("pointercancel", stop)
            window.addEventListener("keydown", key, true)
            cancelDrag.current = stop
        },
        [flow, run],
    )
    const connect = ({ source, target }: Connection) => void run(connectCommands(content, { from: source, to: target }, randomId))

    const dragging = drag?.id ?? null
    const target = drag?.drop?.parentId ?? null
    const focus = useMemo<MapFocus>(() => ({ level, selected, active, dragging, target, grip }), [level, selected, active, dragging, target, grip])
    const mark = drag?.drop ? dropMark(content, layout, drag.id, drag.drop) : null

    const step = (id: string) => {
        setActive(id)
        camera.reveal(id)
        say(describeItem(tree.byId.get(id)!, tree, stages.get(id)!, { current: content.currentNodeId === id, issues: issues.get(id)?.length }))
    }
    const visible = (id: string | null) => (id && shown.some((node) => node.id === id) ? id : null)
    const cursor = visible(active) ?? visible(selected)
    const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        // Só com o foco no próprio mapa: os botões por cima dele cuidam das suas teclas.
        if (event.target !== event.currentTarget || event.ctrlKey || event.metaKey || event.altKey) return
        const direction = DIRECTIONS[event.key]
        const at = cursor
        if (direction) {
            const next = at ? neighborOf(layout, shown, at, direction) : (visible(start) ?? shown[0]?.id)
            if (next) step(next)
        } else if ((event.key === "Enter" || event.key === " ") && at) focusItem(at)
        else if (event.key === "Escape" && (at || selected)) {
            const parent = tree.byId.get(at ?? selected!)?.parentId
            setActive(null)
            if (parent) focusItem(parent)
            else {
                open(null)
                camera.fit()
            }
        } else if ((event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey) || event.key.toLowerCase() === "m") && at && menu) {
            const box = root.current?.querySelector(`[id="plan-item-${at}"]`)?.getBoundingClientRect()
            menu(at, { x: (box?.left ?? 0) + 24, y: (box?.top ?? 0) + 24 })
        } else if (event.key === "+" || event.key === "=") void flow.zoomIn()
        else if (event.key === "-") void flow.zoomOut()
        else if (event.key === "0") camera.fit()
        else return
        event.preventDefault()
        event.stopPropagation()
    }

    return (
        <div className={cn("relative overflow-hidden rounded-2xl border border-white/10 bg-black/30", className)} data-testid="timeline-map" data-level={level}>
            <div
                ref={root}
                role="application"
                tabIndex={0}
                aria-label={`Mapa da linha do tempo. Use as setas para andar entre os itens, Enter para abrir${menu ? ", M para as ações" : ""} e Esc para voltar um nível.`}
                aria-activedescendant={cursor ? `plan-item-${cursor}` : undefined}
                className="absolute inset-0 rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary"
                style={{ "--plan-scale": LEVEL_SCALE[level] } as React.CSSProperties}
                onKeyDown={onKeyDown}
            >
                <MapFocusContext.Provider value={focus}>
                    <ReactFlow
                        nodes={nodes}
                        edges={edges}
                        nodeTypes={TIMELINE_NODES}
                        edgeTypes={TIMELINE_EDGES}
                        colorMode="dark"
                        style={FLOW_THEME}
                        nodesDraggable={false}
                        nodesConnectable={editable}
                        nodesFocusable={false}
                        edgesFocusable={false}
                        elementsSelectable={false}
                        disableKeyboardA11y
                        connectOnClick={false}
                        connectionRadius={40}
                        zIndexMode="manual"
                        panOnDrag
                        zoomOnScroll
                        zoomOnPinch
                        zoomOnDoubleClick={false}
                        onlyRenderVisibleElements
                        minZoom={PLAN_ZOOM.min}
                        maxZoom={PLAN_ZOOM.max}
                        onNodeClick={(_, node) => {
                            const band = node.type === "arc" && layout.arcs.find((arc) => arc.id === node.id)
                            if (band) camera.frameArc(band)
                            else focusItem(node.id)
                        }}
                        onNodeContextMenu={(event, node) => {
                            if (node.type === "arc" || !menu) return
                            event.preventDefault()
                            menu(node.id, { x: event.clientX, y: event.clientY })
                        }}
                        onConnect={connect}
                        proOptions={{ hideAttribution: true }}
                    >
                        <Background variant={BackgroundVariant.Dots} gap={32} size={1.5} />
                        {mark && (
                            <ViewportPortal>
                                <div data-testid="plan-drop-mark" className="pointer-events-none absolute rounded-full bg-primary" style={{ transform: `translate(${mark.x}px, ${mark.y}px)`, width: mark.width, height: mark.height, zIndex: 30, boxShadow: "0 0 0 calc(1.5px / var(--plan-scale)) hsl(var(--primary))" }} />
                            </ViewportPortal>
                        )}
                    </ReactFlow>
                </MapFocusContext.Provider>
            </div>
            <div className="absolute bottom-3 left-3 z-10 flex gap-1 rounded-xl border border-white/10 bg-zinc-900/90 p-1" role="group" aria-label="Câmera">
                <Button size="icon" variant="ghost" className="size-9 pointer-coarse:size-11" aria-label="Voltar ao foco anterior" title="Voltar" disabled={!camera.canGoBack} onClick={camera.back}>
                    <Undo2 aria-hidden />
                </Button>
                <Button size="icon" variant="ghost" className="size-9 pointer-coarse:size-11" aria-label="Ajustar à tela" title="Ajustar à tela" onClick={() => camera.fit()}>
                    <Maximize aria-hidden />
                </Button>
                {content.currentNodeId && (
                    <Button size="icon" variant="ghost" className="size-9 pointer-coarse:size-11" aria-label="Ir para o momento atual" title="Momento atual" onClick={() => focusItem(content.currentNodeId!)}>
                        <MapPin aria-hidden />
                    </Button>
                )}
                <Button size="icon" variant="ghost" className="size-9 pointer-coarse:size-11" aria-label="Afastar" title="Afastar" disabled={zoomed.startsWith("true")} onClick={() => void flow.zoomOut()}>
                    <Minus aria-hidden />
                </Button>
                <Button size="icon" variant="ghost" className="size-9 pointer-coarse:size-11" aria-label="Aproximar" title="Aproximar" disabled={zoomed.endsWith("true")} onClick={() => void flow.zoomIn()}>
                    <Plus aria-hidden />
                </Button>
            </div>
            <p className="sr-only" role="status" aria-live="polite">
                {spoken}
            </p>
            {drag &&
                createPortal(
                    <div className="pointer-events-none fixed z-[60] max-w-60 truncate rounded-lg border border-primary/60 bg-zinc-900/95 px-3 py-1.5 text-sm text-white shadow-xl" style={{ left: drag.x + 14, top: drag.y + 14 }}>
                        {tree.byId.get(drag.id)?.title}
                        <span className="block text-xs text-white/60">{drag.drop ? (drag.drop.parentId ? `Em ${tree.byId.get(drag.drop.parentId)?.title}` : "Entre os capítulos") : "Não cabe aqui"}</span>
                    </div>,
                    document.body,
                )}
            {children}
        </div>
    )
}
