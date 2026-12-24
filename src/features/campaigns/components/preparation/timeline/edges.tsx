"use client"

import { memo, useContext, useRef } from "react"
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps, type EdgeTypes } from "@xyflow/react"
import { linkKey } from "../../../divergence/compare"
import type { PlanLine } from "../../../plan/layout"
import { lineStage, type PlanStage } from "../../../plan/view"
import { MapFocusContext } from "./nodes"
import { useDraw } from "./compare/CompareMarks"
import { useTimeline } from "./timeline-context"

const STROKES: Record<PlanStage, { stroke: string; strokeDasharray?: string }> = {
    lived: { stroke: "rgb(110 231 183 / 0.8)" },
    prepared: { stroke: "rgb(255 255 255 / 0.55)" },
    suggested: { stroke: "rgb(255 255 255 / 0.5)", strokeDasharray: "7 5" },
}
/** Na comparação, o traço diz de que camada é a ligação: contínuo o vivido, tracejado o atual, pontilhado o original. */
const LAYERS: Record<PlanStage | "original", { stroke: string; strokeDasharray?: string; strokeLinecap?: "round" }> = {
    lived: STROKES.lived,
    prepared: { stroke: "rgb(255 255 255 / 0.6)", strokeDasharray: "9 6" },
    suggested: { stroke: "rgb(255 255 255 / 0.6)", strokeDasharray: "9 6" },
    original: { stroke: "rgb(196 181 253 / 0.9)", strokeDasharray: "0.5 6", strokeLinecap: "round" },
}

/** Um caminho do plano. O traço é o do trecho menos certo; a ordem natural, sem caminho desenhado, fica mais apagada. */
const PlanEdge = memo(function PlanEdge({ id, source, target, data, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition }: EdgeProps) {
    const { stages, filter, tree, compare } = useTimeline()
    const { level } = useContext(MapFocusContext)
    const line = data as unknown as PlanLine
    const [path, x, y] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, curvature: line.back ? 0.6 : 0.3 })
    const dimmed = filter && !(filter.kept.has(source) && filter.kept.has(target))
    const key = linkKey(line.from, line.to)
    const layer = compare?.links.get(key)
    const stage = layer ?? lineStage(stages.get(source) ?? "suggested", stages.get(target) ?? "suggested")
    const hidden = compare?.hidden.has(source) || compare?.hidden.has(target)
    const root = useRef<SVGGElement>(null)
    useDraw(root, layer === "lived" && !hidden ? key : null)
    // De longe só há espaço para o rótulo no vão entre os capítulos.
    const labelled = line.label && (level === "near" || level === "detail" || !tree.byId.get(source)?.parentId)
    return (
        <>
            <g ref={root}>
                <BaseEdge id={id} path={path} data-route={line.kind} data-stage={stage} style={{ ...(stage === "original" || compare?.on ? LAYERS[stage] : STROKES[stage]), ...(line.back ? { stroke: "rgb(251 191 36 / 0.75)", strokeDasharray: "6 4" } : {}), strokeWidth: line.kind === "sequence" ? 1.25 : 2.25, vectorEffect: "non-scaling-stroke", opacity: hidden ? 0 : dimmed ? 0.12 : line.kind === "sequence" ? 0.6 : 1 }} />
            </g>
            {labelled && level !== "far" && (
                <EdgeLabelRenderer>
                    <span title={line.label} className="pointer-events-none absolute line-clamp-3 w-max max-w-52 rounded-xl border border-white/15 bg-zinc-900 px-3 py-1 text-center leading-tight text-white/85" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`, fontSize: "calc(10px / var(--plan-scale))", opacity: hidden ? 0 : dimmed ? 0.12 : 1, zIndex: 20 }}>
                        {line.label}
                    </span>
                </EdgeLabelRenderer>
            )}
        </>
    )
})

export const TIMELINE_EDGES: EdgeTypes = { plan: PlanEdge }
