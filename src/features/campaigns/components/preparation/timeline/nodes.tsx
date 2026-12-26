"use client"

import { createContext, memo, useContext, useRef, type CSSProperties, type PointerEvent } from "react"
import { Handle, Position, type NodeProps, type NodeTypes } from "@xyflow/react"
import { ArrowUpRight, GripVertical, MoreHorizontal, Waypoints } from "lucide-react"
import { cn } from "@/lib/utils"
import { PLAN_KIND_LABELS } from "../../../plan/constants"
import { headerOf, isVertical, type PlanBox } from "../../../plan/layout"
import type { PlanNode } from "../../../plan/types"
import type { PlanLevel } from "../../../plan/view"
import { ChapterBadge } from "../chapters/ChapterRuns"
import { PickMark } from "../chapters/ChapterPicking"
import { CompareMarks } from "./compare/CompareMarks"
import { RouteMark } from "./RouteMarks"
import { useTimeline, useTimelineActions, useTimelineChapters } from "./timeline-context"
import { Cast, countsText, IssueMark, NowBadge, PLAN_ICONS, STAGE_BORDERS, StageBadge, useGrow } from "./timeline-ui"

/** Zoom típico de cada nível: o texto do mapa é dividido por ele para ser lido em qualquer distância. */
export const LEVEL_SCALE: Record<PlanLevel, number> = { far: 0.17, medium: 0.38, near: 0.74, detail: 1.05 }
const px = (size: number) => `calc(${size}px / var(--plan-scale))`

/** Foco, nível e arraste ficam fora dos dados dos itens: passar por eles não recria nada no mapa. */
export interface MapFocus {
    level: PlanLevel
    selected: string | null
    active: string | null
    /** Item sendo arrastado e o lugar que o receberia. */
    dragging: string | null
    target: string | null
    grip: ((event: PointerEvent, id: string) => void) | null
}
export const MapFocusContext = createContext<MapFocus>({ level: "medium", selected: null, active: null, dragging: null, target: null, grip: null })

export const HANDLE = 14
/** A ligação sai e chega na altura do título, não no meio de uma caixa alta. */
export function anchorsOf(node: PlanNode, parentKind: PlanNode["kind"] | null, box: Pick<PlanBox, "width" | "height">) {
    const vertical = isVertical(parentKind)
    const y = Math.min(box.height, 112) / 2
    return vertical
        ? { in: { position: Position.Top, x: box.width / 2, y: 0 }, out: { position: Position.Bottom, x: box.width / 2, y: box.height } }
        : { in: { position: Position.Left, x: 0, y }, out: { position: Position.Right, x: box.width, y } }
}
const at = ({ x, y }: { x: number; y: number }): CSSProperties => ({ left: x, top: y, right: "auto", bottom: "auto", transform: "translate(-50%, -50%)", width: HANDLE, height: HANDLE })

const PlanCard = memo(function PlanCard({ id }: NodeProps) {
    const { tree, layout, stages, summaries, issues, content, filter, images, scenes, compare } = useTimeline()
    const { editable, menu, unsaved } = useTimelineActions()
    const { level, selected, active, dragging, target, grip } = useContext(MapFocusContext)
    const chapters = useTimelineChapters()
    const root = useRef<HTMLDivElement>(null)
    const node = tree.byId.get(id)
    const box = layout.boxes.get(id)
    const origin = chapters?.growth && layout.boxes.get(chapters.growth.chapterId)
    const grown = useGrow(root, id, origin && box ? { x: origin.x + origin.width / 2 - box.x - box.width / 2, y: origin.y - box.y } : { x: 0, y: 0 })
    if (!node || !box) return null
    const ghost = compare?.ghosts.get(id)
    const stage = stages.get(id)!
    const summary = summaries.get(id)!
    const Icon = PLAN_ICONS[node.kind]
    const current = content.currentNodeId === id
    // Sem o que há dentro à vista, o cartão usa a caixa inteira para o resumo.
    const closed = level === "far" || (level === "medium" && node.kind !== "chapter")
    const leaf = node.kind === "event" || node.kind === "milestone"
    const image = level === "detail" && node.kind === "scene" ? ((node.imageId && images.get(node.imageId)?.thumbnailUrl) ?? (node.sceneId && scenes.get(node.sceneId)?.thumbnailUrl)) : null
    const anchors = anchorsOf(node, node.parentId ? (tree.byId.get(node.parentId)?.kind ?? null) : null, box)
    const header = closed || leaf ? box.height : headerOf(node.kind)
    const counts = countsText(summary.counts)
    const small = level === "medium" && node.kind !== "chapter"
    const marks = (
        <>
            {current && <NowBadge />}
            {stage === "lived" && !ghost && <StageBadge stage={stage} />}
            <CompareMarks id={id} folded={closed && !leaf} />
            <RouteMark id={id} />
            {level !== "far" && <ChapterBadge node={node} className="normal-case tracking-normal" />}
            <IssueMark count={issues.get(id)?.length ?? 0} />
        </>
    )
    const handle = cn("!rounded-full !border-2 !border-background !bg-primary transition-opacity", editable && !ghost ? "opacity-0 group-hover:opacity-100 pointer-coarse:!pointer-events-none pointer-coarse:!opacity-0" : "!pointer-events-none !opacity-0")
    return (
        <div
            ref={root}
            id={`plan-item-${id}`}
            data-grown={grown}
            title={node.title}
            data-kind={node.kind}
            data-stage={stage}
            data-current={current || undefined}
            data-ghost={ghost}
            data-hidden={compare?.hidden.has(id) || undefined}
            data-dimmed={filter ? !filter.matches.has(id) && !filter.kept.has(id) : undefined}
            className={cn(
                "group relative size-full cursor-pointer rounded-2xl text-white transition-[opacity,box-shadow] duration-200 motion-reduce:transition-none",
                STAGE_BORDERS[stage],
                { chapter: "bg-white/[0.03]", session: "bg-white/[0.05]", scene: "bg-zinc-900/90", event: "rounded-lg bg-zinc-800/90", milestone: "bg-primary/15" }[node.kind],
                filter && !filter.matches.has(id) && (filter.kept.has(id) ? "opacity-70" : "opacity-20"),
                dragging === id && "opacity-40",
                ghost === "original" && "border-dotted border-violet-300/80 bg-transparent",
                compare?.fresh.has(id) && "ring-4 ring-emerald-300/70",
                compare?.hidden.has(id) && "pointer-events-none !opacity-0",
            )}
            style={{
                borderWidth: px(1.5),
                boxShadow: current ? `0 0 0 ${px(3)} hsl(var(--primary))` : undefined,
                outline: chapters?.picking?.has(id) ? `${px(4)} solid hsl(var(--primary))` : selected === id || active === id || target === id ? `${px(2)} ${active === id && selected !== id ? "dashed" : "solid"} ${target === id ? "hsl(var(--primary))" : "rgb(255 255 255 / 0.9)"}` : undefined,
                outlineOffset: px(3),
            }}
        >
            <div className={cn("flex overflow-hidden", closed && level === "far" ? "flex-col items-center justify-center text-center" : "items-start")} style={{ height: header, padding: node.kind === "event" ? "0 8px" : px(9), gap: px(6), alignItems: node.kind === "event" ? "center" : undefined, fontSize: px(small ? 10 : 11) }}>
                {editable && grip && !ghost && (
                    <span
                        aria-hidden
                        data-testid={`plan-grip-${id}`}
                        title="Arraste para mudar de lugar"
                        className={cn("nopan nodrag shrink-0 cursor-grab touch-none text-white/40 hover:text-white pointer-coarse:hidden", (closed || leaf) && node.kind !== "event" && "absolute z-10 opacity-0 group-hover:opacity-100")}
                        style={(closed || leaf) && node.kind !== "event" ? { bottom: px(4), right: px(4) } : undefined}
                        onPointerDown={(event) => grip(event, id)}
                        onClick={(event) => event.stopPropagation()}
                    >
                        <GripVertical style={{ width: px(14), height: px(14) }} />
                    </span>
                )}
                {image && (
                    // eslint-disable-next-line @next/next/no-img-element -- imagens privadas exigem a sessão do mestre.
                    <img src={image} alt="" draggable={false} className="h-full w-20 shrink-0 rounded-lg object-cover" />
                )}
                <div className="min-w-0 flex-1" style={{ width: closed && level === "far" ? "100%" : undefined }}>
                    {node.kind !== "event" && !small && level !== "far" && (
                        <p className={cn("flex items-center truncate uppercase tracking-wide text-white/55")} style={{ gap: px(4), fontSize: px(small ? 8 : 9) }}>
                            <Icon className="shrink-0 text-primary" style={{ width: px(11), height: px(11) }} aria-hidden /> {PLAN_KIND_LABELS[node.kind]}
                            {level === "medium" && marks}
                        </p>
                    )}
                    <p className={cn("break-words font-semibold leading-tight", node.kind === "event" ? "truncate" : level === "far" ? "line-clamp-2" : closed ? "line-clamp-3" : node.kind === "scene" ? "line-clamp-2" : "line-clamp-1")} style={{ fontSize: px(small ? 11 : level === "far" ? 12 : node.kind === "chapter" ? 15 : node.kind === "event" ? 11 : 13) }}>
                        {(small || level === "far") && <Icon className="mr-[0.35em] inline shrink-0 align-[-0.1em] text-primary" style={{ width: px(11), height: px(11) }} aria-label={PLAN_KIND_LABELS[node.kind]} />}
                        <PickMark id={id} className="mr-[0.35em]" />
                        {node.title}
                    </p>
                    {node.kind !== "event" && (level !== "medium" || small) && (
                        <div className={cn("flex min-w-0 flex-wrap items-center overflow-hidden text-white/65", closed && level === "far" && "justify-center")} style={{ gap: px(5), marginTop: px(3) }}>
                            {marks}
                            {unsaved.has(id) && <span className="text-amber-200">não salvo</span>}
                            {counts && level !== "far" && node.kind !== "scene" && <span className="truncate">{counts}</span>}
                            {(level === "far" || level === "detail" || (node.kind === "milestone" && !small)) && <Cast ids={summary.cast} max={level === "far" ? 3 : 5} />}
                        </div>
                    )}
                    {node.summary && (node.kind === "scene" || (small && node.kind === "session")) && (
                        <p className={cn("text-white/55", small ? "line-clamp-3" : "line-clamp-2")} style={{ marginTop: px(3), fontSize: px(10) }}>
                            {node.summary}
                        </p>
                    )}
                </div>
                {node.kind === "event" && <CompareMarks id={id} />}
                {node.kind === "event" && (current || stage === "lived") && (current ? <NowBadge /> : <StageBadge stage={stage} />)}
                {node.kind === "event" && <IssueMark count={issues.get(id)?.length ?? 0} />}
                {menu && !ghost && (
                    <button
                        type="button"
                        tabIndex={-1}
                        aria-label={`Ações de ${node.title}`}
                        className={cn("nopan absolute right-0 top-0 rounded-lg bg-zinc-900/90 text-white/60 opacity-0 transition-opacity hover:text-white group-hover:opacity-100 pointer-coarse:opacity-100")}
                        style={{ padding: px(3) }}
                        onClick={(event) => {
                            event.stopPropagation()
                            menu(id, { x: event.clientX, y: event.clientY })
                        }}
                    >
                        <MoreHorizontal style={{ width: px(16), height: px(16) }} aria-hidden />
                    </button>
                )}
            </div>
            <Handle id="in" type="target" position={anchors.in.position} style={at(anchors.in)} isConnectable={editable && !ghost} className={handle} />
            <Handle id="out" type="source" position={anchors.out.position} style={at(anchors.out)} isConnectable={editable && !ghost} className={handle} title="Arraste até outro item para criar um caminho" />
        </div>
    )
})

const ArcBand = memo(function ArcBand({ id }: NodeProps) {
    const { content, layout, summaries } = useTimeline()
    const { openArc } = useTimelineActions()
    const band = layout.arcs.find((arc) => arc.id === id)
    const arc = content.arcs.find((item) => item.id === id)
    if (!band || !arc) return null
    const members = content.nodes.filter((node) => node.arcIds.includes(id))
    const cast = [...new Set(members.flatMap((node) => summaries.get(node.id)?.cast ?? []))]
    return (
        <div className="relative size-full cursor-pointer text-white" title={arc.title} data-testid={`plan-arc-${id}`}>
            <span aria-hidden className="absolute inset-x-0 top-1/2 border-t-4 border-dashed" style={{ borderColor: arc.color }} />
            {band.segments.map((segment) => (
                <span key={segment.x} aria-hidden className="absolute inset-y-0 rounded-2xl border-2" style={{ left: segment.x, width: segment.width, borderColor: arc.color, background: `color-mix(in srgb, ${arc.color} 28%, #0b0b12)` }} />
            ))}
            <div className="relative flex h-full items-center overflow-hidden" style={{ gap: px(8), padding: `0 ${px(8)}`, fontSize: px(11) }}>
                <Waypoints className="shrink-0" style={{ width: px(14), height: px(14) }} aria-hidden />
                <span className="truncate font-semibold" style={{ fontSize: px(13) }}>
                    {arc.title}
                </span>
                <span className="shrink-0 text-white/70">
                    {band.count} {band.count === 1 ? "item" : "itens"}
                </span>
                <Cast ids={cast} max={4} className="shrink-0" />
                {openArc && (
                    <button
                        type="button"
                        tabIndex={-1}
                        aria-label={`Abrir o arco ${arc.title}`}
                        className="nopan ml-auto shrink-0 rounded-lg text-white/70 transition-colors hover:bg-white/15 hover:text-white"
                        style={{ padding: px(4) }}
                        onClick={(event) => {
                            event.stopPropagation()
                            openArc(id)
                        }}
                    >
                        <ArrowUpRight style={{ width: px(16), height: px(16) }} aria-hidden />
                    </button>
                )}
            </div>
        </div>
    )
})

export const TIMELINE_NODES: NodeTypes = { plan: PlanCard, arc: ArcBand }
