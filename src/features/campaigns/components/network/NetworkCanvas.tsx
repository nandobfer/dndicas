"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Background, BackgroundVariant, ReactFlow, ReactFlowProvider, useReactFlow, useStore, type Edge, type Node } from "@xyflow/react"
import { useReducedMotion } from "framer-motion"
import { cn } from "@/lib/utils"
import { useReused } from "../../hooks/useReused"
import { frameBox, revealBox } from "../../plan/camera"
import { CameraControls } from "../preparation/timeline/CameraControls"
import { NETWORK_EDGES } from "./edges"
import { useNetwork } from "./network-context"
import { MapInteractionContext, NETWORK_NODES, NODE, type MapInteraction } from "./nodes"

const FLOW_THEME = { background: "transparent", "--xy-background-pattern-dots-color-default": "rgb(255 255 255 / 0.1)" } as React.CSSProperties
const ZOOM = { min: 0.15, max: 2 } as const
/** Ao enquadrar, a câmera não chega tão perto quanto a pessoa pode. */
const FIT = { min: ZOOM.min, max: 1.1 } as const
const NEAR = 0.6
const MOVE_MS = 300

export function NetworkCanvas(props: { /** Largura coberta pelo painel. */ right: number; className?: string }) {
    return (
        <ReactFlowProvider>
            <Canvas {...props} />
        </ReactFlowProvider>
    )
}

function Canvas({ right, className }: { right: number; className?: string }) {
    const { graph, shown, points, focus, path, expansions, wide, spot, go } = useNetwork()
    const flow = useReactFlow()
    const still = useReducedMotion()
    const width = useStore((state) => state.width)
    const height = useStore((state) => state.height)
    const near = useStore((state) => state.transform[2] >= NEAR)
    const zoomed = useStore((state) => [state.transform[2] <= ZOOM.min, state.transform[2] >= ZOOM.max].join())
    const [active, onActive] = useState<string | null>(null)

    // Só posição e identidade: nome, destaque e contagem o nó lê do contexto.
    const nodes = useReused(
        useMemo<Node[]>(
            () =>
                shown.map(({ id }): Node => {
                    const { x, y } = points.get(id)!
                    const handle = (type: "source" | "target") => ({ type, position: "top" as Node["sourcePosition"] & string, ...NODE.center, width: 1, height: 1 })
                    return { id, type: "entity", position: { x: x - NODE.center.x, y: y - NODE.center.y }, width: NODE.width, height: NODE.height, data: {}, handles: [handle("source"), handle("target")] } as Node
                }),
            [shown, points],
        ),
    )
    const edges = useReused(
        useMemo<Edge[]>(() => {
            const visible = new Set(shown.map(({ id }) => id))
            return [...graph.pairs.values()].filter(({ a, b }) => visible.has(a) && visible.has(b)).map(({ key, a, b }): Edge => ({ id: key, type: "pair", source: a, target: b }))
        }, [graph, shown]),
    )

    const boxOf = useCallback((id: string) => {
        const point = points.get(id)
        return point && { x: point.x - NODE.center.x, y: point.y - NODE.center.y, width: NODE.width, height: NODE.height }
    }, [points])
    const fit = useCallback(
        (duration: number) => {
            const boxes = shown.flatMap(({ id }) => boxOf(id) ?? [])
            if (!boxes.length) return
            const [x, y] = [Math.min(...boxes.map((box) => box.x)), Math.min(...boxes.map((box) => box.y))]
            const bounds = { x, y, width: Math.max(...boxes.map((box) => box.x + box.width)) - x, height: Math.max(...boxes.map((box) => box.y + box.height)) - y }
            void flow.setViewport(frameBox(bounds, { width, height, right }, FIT), { duration: still ? 0 : duration })
        },
        [shown, boxOf, flow, width, height, right, still],
    )
    // A câmera só anda quando a pessoa troca o centro, abre mais ligações, pede um caminho ou abre um par que ficou fora da vista (o
    // painel cobre ou encolhe o mapa); uma mudança vinda de fora não a move.
    const { pair } = spot
    const request = [wide, focus, expansions.length, path?.nodes.join()].join("|")
    const framed = useRef<string | null>(null)
    const revealed = useRef<string | null>(null)
    useEffect(() => {
        if (!width || !height) return
        const opened = [pair, width, height, right].join("|")
        const [fits, reveals] = [framed.current !== request, revealed.current !== opened]
        const first = framed.current === null
        framed.current = request
        revealed.current = opened
        if (fits) return fit(first ? 0 : MOVE_MS)
        const [a, b] = reveals && pair ? pair.split("-").map(boxOf) : []
        if (!a || !b) return
        const box = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x) + NODE.width, height: Math.abs(a.y - b.y) + NODE.height }
        const now = flow.getViewport()
        const next = revealBox(now, box, { width, height, right })
        if (next !== now) void flow.setViewport(next, { duration: still ? 0 : MOVE_MS })
    }, [request, pair, width, height, right, fit, boxOf, flow, still])

    const onReveal = useCallback(
        (id: string) => {
            const box = boxOf(id)
            const now = flow.getViewport()
            const next = box && revealBox(now, box, { width, height, right })
            if (next && next !== now) void flow.setViewport(next, { duration: still ? 0 : MOVE_MS / 2 })
        },
        [boxOf, flow, width, height, right, still],
    )
    const interaction = useMemo<MapInteraction>(() => ({ active, near, lit: active ? new Set([active, ...(graph.around.get(active) ?? []).map(({ id }) => id)]) : null, onActive, onReveal }), [active, near, graph, onReveal])

    return (
        <div className={cn("relative overflow-hidden rounded-2xl border border-white/10 bg-black/30", className)} role="group" aria-label="Mapa da rede. Use Tab para andar entre as entidades e as ligações; a lista mostra o mesmo conteúdo." data-testid="network-map">
            <MapInteractionContext.Provider value={interaction}>
                <ReactFlow
                    nodes={nodes}
                    edges={edges}
                    nodeTypes={NETWORK_NODES}
                    edgeTypes={NETWORK_EDGES}
                    colorMode="dark"
                    style={FLOW_THEME}
                    nodesDraggable={false}
                    nodesConnectable={false}
                    nodesFocusable={false}
                    edgesFocusable={false}
                    elementsSelectable={false}
                    disableKeyboardA11y
                    panOnDrag
                    zoomOnScroll
                    zoomOnPinch
                    zoomOnDoubleClick={false}
                    minZoom={ZOOM.min}
                    maxZoom={ZOOM.max}
                    onEdgeClick={(_, edge) => go({ pair: edge.id })}
                    proOptions={{ hideAttribution: true }}
                >
                    <Background variant={BackgroundVariant.Dots} gap={32} size={1.5} />
                </ReactFlow>
            </MapInteractionContext.Provider>
            <CameraControls atMin={zoomed.startsWith("true")} atMax={zoomed.endsWith("true")} onFit={() => fit(MOVE_MS)} onNow={null} onZoomOut={() => void flow.zoomOut()} onZoomIn={() => void flow.zoomIn()} />
        </div>
    )
}
