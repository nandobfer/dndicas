"use client"

import { memo, useContext } from "react"
import { BaseEdge, EdgeLabelRenderer, getBezierPath, type EdgeProps, type EdgeTypes } from "@xyflow/react"
import type { PlanLine } from "../../../plan/layout"
import { lineStage, type PlanStage } from "../../../plan/view"
import { MapFocusContext } from "./nodes"
import { useTimeline } from "./timeline-context"

const STROKES: Record<PlanStage, { stroke: string; strokeDasharray?: string }> = {
    lived: { stroke: "rgb(110 231 183 / 0.8)" },
    prepared: { stroke: "rgb(255 255 255 / 0.55)" },
    suggested: { stroke: "rgb(255 255 255 / 0.5)", strokeDasharray: "7 5" },
}

/** Um caminho do plano. O traço é o do trecho menos certo; a ordem natural, sem caminho desenhado, fica mais apagada. */
const PlanEdge = memo(function PlanEdge({ id, source, target, data, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition }: EdgeProps) {
    const { stages, filter, tree } = useTimeline()
    const { level } = useContext(MapFocusContext)
    const line = data as unknown as PlanLine
    const [path, x, y] = getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, curvature: line.back ? 0.6 : 0.3 })
    const dimmed = filter && !(filter.kept.has(source) && filter.kept.has(target))
    const stage = lineStage(stages.get(source) ?? "suggested", stages.get(target) ?? "suggested")
    // De longe só há espaço para o rótulo no vão entre os capítulos.
    const labelled = line.label && (level === "near" || level === "detail" || !tree.byId.get(source)?.parentId)
    return (
        <>
            <BaseEdge id={id} path={path} data-route={line.kind} data-stage={stage} style={{ ...STROKES[stage], ...(line.back ? { stroke: "rgb(251 191 36 / 0.75)", strokeDasharray: "6 4" } : {}), strokeWidth: line.kind === "sequence" ? 1.25 : 2.25, vectorEffect: "non-scaling-stroke", opacity: dimmed ? 0.12 : line.kind === "sequence" ? 0.6 : 1 }} />
            {labelled && level !== "far" && (
                <EdgeLabelRenderer>
                    <span title={line.label} className="pointer-events-none absolute line-clamp-3 w-max max-w-52 rounded-xl border border-white/15 bg-zinc-900 px-3 py-1 text-center leading-tight text-white/85" style={{ transform: `translate(-50%, -50%) translate(${x}px, ${y}px)`, fontSize: "calc(10px / var(--plan-scale))", opacity: dimmed ? 0.12 : 1, zIndex: 20 }}>
                        {line.label}
                    </span>
                </EdgeLabelRenderer>
            )}
        </>
    )
})

export const TIMELINE_EDGES: EdgeTypes = { plan: PlanEdge }
