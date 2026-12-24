"use client"

import { memo, useMemo, useRef } from "react"
import { cn } from "@/lib/utils"
import { linkKey } from "../../../../divergence/compare"
import type { CampaignLine, LineLink } from "../../../../plan/line"
import type { LineSizes } from "../../../../plan/line-camera"
import { LABEL_HEIGHT, linkStages, trackPath, type LineLabel } from "../../../../plan/line-view"
import { PickMark } from "../../chapters/ChapterPicking"
import { ChapterBadge } from "../../chapters/ChapterRuns"
import { useDraw } from "../compare/CompareMarks"
import { useTimeline, useTimelineActions, useTimelineChapters } from "../timeline-context"
import { PLAN_ICONS } from "../timeline-ui"
import { LINE_STROKES } from "./line-strokes"

/** Trecho visível, em casas. */
export interface LineRange {
    from: number
    to: number
}

/** O traçado inteiro: o zoom muda só a escala dele, nunca o que ele conta. */
export const LineTracks = memo(function LineTracks({ line, scale, lane, range, emphasis }: { line: CampaignLine; scale: number; lane: number; range: LineRange; /** Ligações da prévia aberta. */ emphasis: ReadonlySet<string> | null }) {
    const { tree, stages, content, filter, compare } = useTimeline()
    const strokes = useMemo(() => linkStages(line, tree, stages, content.currentNodeId), [line, tree, stages, content])
    return (
        <svg aria-hidden data-testid="line-tracks" className="pointer-events-none absolute left-0 top-0 size-px overflow-visible" fill="none" strokeLinecap="round">
            <defs>
                <marker id="line-back" viewBox="0 0 8 8" refX="6" refY="4" markerWidth="7" markerHeight="7" orient="auto" markerUnits="userSpaceOnUse">
                    <path d="M0 0L8 4L0 8Z" fill="rgb(251 191 36 / 0.9)" />
                </marker>
            </defs>
            {line.links.map((link) => {
                const [from, to] = [line.points.get(link.from)!, line.points.get(link.to)!]
                if (Math.max(from.x, to.x) < range.from || Math.min(from.x, to.x) > range.to) return null
                const key = linkKey(link.source, link.target)
                const layer = compare?.links.get(key)
                const own = strokes.get(link.id)!
                // Na comparação, tudo o que ainda é plano leva o mesmo tracejado: o que muda é a camada.
                const stage = link.back ? "back" : (layer ?? (compare?.on && own === "suggested" ? "prepared" : own))
                if (compare?.hidden.has(link.source) || compare?.hidden.has(link.target)) return null
                const lit = emphasis?.has(link.id) ?? false
                const kept = !filter || (filter.kept.has(link.from) && filter.kept.has(link.to))
                const d = trackPath(link, line, scale, lane)
                return (
                    <g key={link.id} opacity={kept ? 1 : 0.15}>
                        {lit && <path d={d} stroke="hsl(var(--primary))" strokeWidth={9} opacity={0.45} />}
                        <Track link={link} d={d} stage={stage} lit={lit} draws={layer === "lived" ? key : null} />
                    </g>
                )
            })}
        </svg>
    )
})

function Track({ link, d, stage, lit, draws }: { link: LineLink; d: string; stage: keyof typeof LINE_STROKES; lit: boolean; draws: string | null }) {
    const root = useRef<SVGPathElement>(null)
    useDraw(root, draws)
    return <path ref={root} d={d} data-link={link.id} data-stage={stage} data-lit={lit || undefined} {...LINE_STROKES[stage]} markerEnd={link.back ? "url(#line-back)" : undefined} />
}

/** Mais baixa que isto, a linha não cabe o título: ele volta ao aproximar. */
const TITLE_ROW = 18

/** Os capítulos são trechos com título; o título acompanha a tela enquanto o trecho estiver nela. */
export function LineChapters({ line, scale, x, width, sizes: { row, height }, selected }: { line: CampaignLine; scale: number; x: number; width: number; sizes: LineSizes; selected: string | null }) {
    const { tree, filter } = useTimeline()
    const { open, menu } = useTimelineActions()
    const chapters = useTimelineChapters()
    const Icon = PLAN_ICONS.chapter
    const last = Math.max(width, x + line.width * scale + 44)
    return line.chapters.map((chapter) => {
        // De longe, a folga em volta dos pontos encolhe para um trecho não invadir o vizinho.
        const around = line.chapters.filter((other) => other !== chapter && other.row === chapter.row).map((other) => (other.start > chapter.start ? other.start - chapter.end : chapter.start - other.end))
        const pad = Math.max(2, Math.min(22, (Math.min(...around, 99) * scale) / 2 - 2))
        const [start, end] = [x + chapter.start * scale - pad, x + chapter.end * scale + pad]
        const next = Math.min(last, ...line.chapters.filter((other) => other.row === chapter.row && other.start > chapter.start).map((other) => x + other.start * scale - pad - 6))
        if (next < 0 || start > width) return null
        const left = Math.max(start, 6)
        const room = Math.min(next, width - 6) - left
        const node = tree.byId.get(chapter.id)!
        const { title } = node
        const picked = chapters?.picking?.has(chapter.id)
        return (
            <div key={chapter.id} className={cn(filter && !filter.kept.has(chapter.id) && "opacity-25")}>
                <span aria-hidden className={cn("pointer-events-none absolute rounded-2xl border", picked ? "border-primary bg-primary/10" : "border-white/[0.06] bg-white/[0.025]")} style={{ left: Math.max(start, -40), width: Math.min(end, width + 40) - Math.max(start, -40), top: 8 + chapter.row * row, height: height - 16 - chapter.row * row }} />
                {room > 28 && row >= TITLE_ROW && (
                    <button
                        type="button"
                        tabIndex={-1}
                        title={title}
                        aria-label={`Capítulo ${title}`}
                        data-line-chapter={chapter.id}
                        className={cn("absolute flex items-center gap-1.5 rounded-md px-1.5 text-xs font-semibold text-white/75 hover:bg-white/10 hover:text-white", selected === chapter.id && "bg-white/10 text-white ring-2 ring-white/80")}
                        style={{ left, top: 10 + chapter.row * row, height: row - 4, maxWidth: room }}
                        onClick={() => (chapters?.picking ? chapters.pick(chapter.id) : open(chapter.id))}
                        onContextMenu={(event) => {
                            if (!menu) return
                            event.preventDefault()
                            menu(chapter.id, { x: event.clientX, y: event.clientY })
                        }}
                    >
                        {room >= 84 && <Icon className="size-3.5 shrink-0 text-primary" aria-hidden />}
                        <PickMark id={chapter.id} />
                        <span className="min-w-0 truncate">{title}</span>
                        {room >= 260 && <ChapterBadge node={node} />}
                    </button>
                )}
            </div>
        )
    })
}

/** O nome de cada opção, sobre a rota dela. */
export const LineOptions = memo(function LineOptions({ line, labels }: { line: CampaignLine; labels: readonly LineLabel[] }) {
    const { filter } = useTimeline()
    const links = useMemo(() => new Map(line.links.map((link) => [link.id, link])), [line])
    const kept = (id: string) => !filter || (filter.kept.has(links.get(id)!.from) && filter.kept.has(links.get(id)!.to))
    return labels.map((label) => (
        <span key={label.id} aria-hidden title={label.text} className={cn("pointer-events-none absolute truncate rounded-full border border-white/15 bg-zinc-900 px-1.5 text-center text-[11px] leading-[18px] text-white/85", !kept(label.id) && "opacity-25")} style={{ left: label.x, top: label.y, width: label.width, height: LABEL_HEIGHT }}>
            {label.text}
        </span>
    ))
})
