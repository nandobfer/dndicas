"use client"

import { memo, useRef, type MouseEvent, type PointerEvent } from "react"
import { GitFork } from "lucide-react"
import { cn } from "@/lib/utils"
import { LABEL_HEIGHT, type LineLabel, type LineMark } from "../../../../plan/line-view"
import type { PlanStage } from "../../../../plan/view"
import { compareText, PointMarks } from "../compare/CompareMarks"
import { RoutePoint, routeText, useRouteMarks } from "../RouteMarks"
import { useTimeline, useTimelineActions } from "../timeline-context"
import { NowBadge, PLAN_ICONS, useGrow } from "../timeline-ui"

const FILL: Record<PlanStage, string> = { lived: "border-emerald-300 bg-emerald-600 text-white", prepared: "border-white/75 bg-zinc-700 text-white", suggested: "border-dashed border-white/60 bg-zinc-900 text-white/80" }

export interface LinePointProps {
    mark: LineMark
    label: LineLabel | undefined
    /** Posição no desenho, em pixels. */
    x: number
    y: number
    description: string
    /** É o ponto da ordem do Tab. */
    tab: boolean
    expanded: boolean
    selected: boolean
    current: boolean
    rank: number
    /** De onde sai o que acabou de entrar num capítulo; nulo sem novidade. */
    origin: number | null
    onEnter: (mark: LineMark, event: PointerEvent) => void
    onLeave: (event: PointerEvent) => void
    onFocus: (mark: LineMark) => void
    onBlur: () => void
    onPin: (mark: LineMark, event: MouseEvent) => void
}

/** Um ponto, ou um grupo deles, com o rótulo. O tamanho do toque não depende do tamanho do desenho. */
export const LinePoint = memo(function LinePoint({ mark, label, x, y, description, tab, expanded, selected, current, rank, origin, onEnter, onLeave, onFocus, onBlur, onPin }: LinePointProps) {
    const { tree, stages, filter, issues, compare } = useTimeline()
    const { menu } = useTimelineActions()
    const marks = useRouteMarks()
    const root = useRef<HTMLButtonElement>(null)
    const grown = useGrow(root, mark.id, { x: origin === null ? 0 : origin - x, y: 0 })
    const node = tree.byId.get(mark.id)
    if (!node) return null
    const ghost = compare?.ghosts.get(mark.id)
    const Icon = mark.routes ? GitFork : PLAN_ICONS[node.kind]
    const group = mark.items.length > 1 && !mark.routes
    const big = rank === 0 || group || mark.routes !== null
    const matches = !filter || mark.items.some((id) => filter.matches.has(id))
    const kept = !filter || mark.items.some((id) => filter.kept.has(id))
    return (
        <button
            ref={root}
            type="button"
            data-grown={grown}
            tabIndex={tab ? 0 : -1}
            data-line-mark={mark.id}
            data-line-keep
            data-kind={node.kind}
            data-stage={stages.get(mark.id)}
            data-current={current || undefined}
            data-dimmed={kept ? undefined : true}
            data-ghost={ghost}
            data-hidden={compare?.hidden.has(mark.id) || undefined}
            aria-label={`${description}${compareText(compare, mark.items)}${routeText(marks, mark.items)}`}
            aria-expanded={expanded}
            aria-current={current ? "step" : undefined}
            className={cn("group absolute grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full outline-none transition-opacity motion-reduce:transition-none pointer-coarse:size-11", !matches && (kept ? "opacity-70" : "opacity-20"), (expanded || selected) && "z-[1]", compare?.hidden.has(mark.id) && "pointer-events-none !opacity-0")}
            style={{ left: x, top: y }}
            onPointerEnter={(event) => onEnter(mark, event)}
            onPointerLeave={onLeave}
            onFocus={() => onFocus(mark)}
            onBlur={onBlur}
            onClick={(event) => onPin(mark, event)}
            onContextMenu={(event) => {
                if (!menu || ghost) return
                event.preventDefault()
                menu(mark.id, { x: event.clientX, y: event.clientY })
            }}
        >
            <span
                aria-hidden
                className={cn(
                    "grid place-items-center border-2 text-[11px] font-semibold tabular-nums transition-transform group-hover:scale-110 group-focus-visible:ring-2 group-focus-visible:ring-primary group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-black motion-reduce:transition-none",
                    FILL[stages.get(mark.id)!],
                    ghost === "original" && !group && "border-dotted border-violet-300 bg-transparent text-violet-200",
                    compare?.fresh.has(mark.id) && "ring-4 ring-emerald-300/60",
                    big ? "size-6" : rank === 1 ? "size-4" : "size-2.5",
                    node.kind === "milestone" && !group ? "rounded-md" : "rounded-full",
                    current && "ring-[3px] ring-primary",
                    (selected || expanded) && "outline outline-2 outline-offset-[5px] outline-white/90",
                )}
            >
                {group ? mark.items.length : big && <Icon className="size-3.5" />}
            </span>
            {(issues.get(mark.id)?.length ?? 0) > 0 && <span aria-hidden className="absolute right-0 top-0 size-2 rounded-full bg-amber-300 pointer-coarse:right-2 pointer-coarse:top-2" />}
            <PointMarks items={mark.items} />
            <RoutePoint items={mark.items} />
            {label && (
                <span aria-hidden className="absolute flex items-center justify-center gap-1 whitespace-nowrap" style={{ left: `calc(50% + ${label.x - x}px)`, top: `calc(50% + ${label.y - y}px)`, width: label.width, height: LABEL_HEIGHT }}>
                    {current && <NowBadge className="text-[10px]" />}
                    {label.text && <span className={cn("min-w-0 truncate rounded bg-black/60 px-1 text-xs", rank === 0 || selected || current ? "font-medium text-white" : "text-white/70")}>{label.text}</span>}
                </span>
            )}
        </button>
    )
})
