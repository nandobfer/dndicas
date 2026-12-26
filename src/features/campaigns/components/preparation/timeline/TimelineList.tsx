"use client"

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react"
import { ArrowRight, ChevronRight, MoreHorizontal, SearchX } from "lucide-react"
import { EmptyState } from "@/components/ui/empty-state"
import { cn } from "@/lib/utils"
import type { PlanNode } from "../../../plan/types"
import { planRoutes, type PlanRoute } from "../../../plan/tree"
import { describeItem } from "../../../plan/view"
import { PickMark } from "../chapters/ChapterPicking"
import { ChapterBadge } from "../chapters/ChapterRuns"
import { CompareMarks, compareText, ItemStage } from "./compare/CompareMarks"
import { RouteMark, routeText, useRouteMarks } from "./RouteMarks"
import { useTimeline, useTimelineActions, useTimelineChapters } from "./timeline-context"
import { Cast, countsText, IssueMark, NowBadge, PLAN_ICONS, STAGE_BORDERS, useGrow } from "./timeline-ui"

/** O mesmo plano em lista: hierarquia, ações e filtro iguais aos do mapa. */
export function TimelineList({ selected, className }: { selected: string | null; className?: string }) {
    const { content, tree, filter, compare } = useTimeline()
    const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
    const root = useRef<HTMLUListElement>(null)
    const routes = useMemo(() => {
        const list = new Map<string, PlanRoute[]>()
        for (const route of planRoutes(content)) list.set(route.from, [...(list.get(route.from) ?? []), route])
        return list
    }, [content])
    const toggle = (id: string, open: boolean) =>
        setClosed((before) => {
            const next = new Set(before)
            if (open) next.delete(id)
            else next.add(id)
            return next
        })
    // O item aberto por fora (link, aviso, momento atual) aparece mesmo que estivesse dentro de um lugar recolhido.
    const [seen, setSeen] = useState(selected)
    if (seen !== selected) {
        setSeen(selected)
        const parents = selected ? tree.ancestorsOf(selected).filter((node) => closed.has(node.id)) : []
        if (parents.length) setClosed(new Set([...closed].filter((id) => !parents.some((node) => node.id === id))))
    }
    useEffect(() => {
        if (selected) root.current?.querySelector(`[data-plan-row="${selected}"]`)?.scrollIntoView({ block: "nearest" })
    }, [selected])

    const onKeyDown = (event: KeyboardEvent<HTMLUListElement>) => {
        const row = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-plan-row]") : null
        if (!row || event.target !== row) return
        const rows = [...root.current!.querySelectorAll<HTMLElement>("[data-plan-row]")]
        const at = rows.indexOf(row)
        const id = row.dataset.planRow!
        const nested = tree.childrenOf(id).length > 0
        if (event.key === "ArrowDown") rows[at + 1]?.focus()
        else if (event.key === "ArrowUp") rows[at - 1]?.focus()
        else if (event.key === "Home") rows[0]?.focus()
        else if (event.key === "End") rows.at(-1)?.focus()
        else if (event.key === "ArrowRight" && nested) toggle(id, true)
        else if (event.key === "ArrowLeft" && nested && !closed.has(id)) toggle(id, false)
        else if (event.key === "ArrowLeft") rows.find((item) => item.dataset.planRow === tree.byId.get(id)?.parentId)?.focus()
        else return
        event.preventDefault()
    }
    const visible = (nodes: readonly PlanNode[]) => nodes.filter((node) => (!filter || filter.kept.has(node.id)) && !compare?.hidden.has(node.id))
    const roots = visible(tree.childrenOf(null))
    if (!roots.length) return <EmptyState card size="sm" icon={SearchX} title="Nada no plano com este registro." description="Escolha outro registro ou limpe o filtro." />
    const branch = (nodes: readonly PlanNode[]) =>
        nodes.map((node) => {
            const children = visible(tree.childrenOf(node.id))
            const open = !closed.has(node.id)
            return (
                <li key={node.id} className="min-w-0">
                    <Row node={node} routes={routes.get(node.id)} selected={selected === node.id} open={children.length ? open : null} onToggle={() => toggle(node.id, !open)} />
                    {children.length > 0 && open && <ul className="ml-3 space-y-1 border-l border-white/10 pl-2 pt-1 sm:ml-5 sm:pl-3">{branch(children)}</ul>}
                </li>
            )
        })
    return (
        <ul ref={root} aria-label="Itens da linha do tempo" data-testid="timeline-list" className={cn("space-y-2", className)} onKeyDown={onKeyDown}>
            {branch(roots)}
        </ul>
    )
}

function Row({ node, routes, selected, open, onToggle }: { node: PlanNode; routes?: readonly PlanRoute[]; selected: boolean; /** Nulo quando não há nada dentro. */ open: boolean | null; onToggle: () => void }) {
    const { tree, stages, summaries, issues, content, filter, compare } = useTimeline()
    const { open: show, menu, unsaved } = useTimelineActions()
    const chapters = useTimelineChapters()
    const marks = useRouteMarks()
    const picking = chapters?.picking
    const root = useRef<HTMLDivElement>(null)
    const grown = useGrow(root, node.id, { x: -16, y: -28 })
    const Icon = PLAN_ICONS[node.kind]
    const stage = stages.get(node.id)!
    const summary = summaries.get(node.id)!
    const current = content.currentNodeId === node.id
    const ghost = compare?.ghosts.get(node.id)
    const warnings = issues.get(node.id)?.length ?? 0
    const counts = open === false ? countsText(summary.counts) : ""
    return (
        <div ref={root} data-kind={node.kind} data-stage={stage} data-grown={grown} data-ghost={ghost} className={cn("flex items-start gap-1 rounded-xl border bg-white/[0.03] p-1.5 text-sm", STAGE_BORDERS[stage], ghost === "original" && "border-dotted border-violet-300/70 bg-transparent", compare?.fresh.has(node.id) && "ring-2 ring-emerald-300/70", picking?.has(node.id) ? "ring-2 ring-primary" : selected && "ring-2 ring-white/80", current && "bg-primary/15", filter && !filter.matches.has(node.id) && "opacity-60")}>
            {open === null ? (
                <span className="w-8 shrink-0" aria-hidden />
            ) : (
                <button type="button" aria-expanded={open} aria-label={`${open ? "Recolher" : "Abrir"} o que há em ${node.title}`} onClick={onToggle} className="grid size-8 shrink-0 place-items-center rounded-md text-white/60 hover:bg-white/10 hover:text-white pointer-coarse:size-11">
                    <ChevronRight className={cn("size-4 transition-transform motion-reduce:transition-none", open && "rotate-90")} aria-hidden />
                </button>
            )}
            <button
                type="button"
                data-plan-row={node.id}
                aria-current={current ? "step" : undefined}
                aria-pressed={picking ? picking.has(node.id) : selected}
                aria-label={`${describeItem(node, tree, stage, { current, issues: warnings })}${compareText(compare, [node.id], open === false)}${routeText(marks, [node.id])}`}
                onClick={() => (picking ? chapters!.pick(node.id) : show(node.id))}
                onContextMenu={(event) => {
                    if (!menu || ghost) return
                    event.preventDefault()
                    menu(node.id, { x: event.clientX, y: event.clientY })
                }}
                className="min-w-0 flex-1 rounded-lg px-1 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <PickMark id={node.id} />
                    <Icon className="size-4 shrink-0 text-primary" aria-hidden />
                    <span className={cn("min-w-0 break-words text-white", node.kind === "chapter" && "text-base font-semibold")}>{node.title}</span>
                    <span className="flex flex-wrap items-center gap-1.5 text-xs">
                        {current && <NowBadge />}
                        <ItemStage id={node.id} />
                        <CompareMarks id={node.id} folded={open === false} badge={false} />
                        <RouteMark id={node.id} />
                        <ChapterBadge node={node} />
                        <IssueMark count={warnings} />
                        {unsaved.has(node.id) && <span className="text-amber-200">não salvo</span>}
                        <Cast ids={node.involved} max={4} />
                    </span>
                </span>
                {node.summary && <span className="mt-0.5 line-clamp-2 text-xs text-white/60">{node.summary}</span>}
                {counts && <span className="mt-0.5 block text-xs text-white/50">{counts}</span>}
                {routes?.map((route) => (
                    <span key={route.id} className="mt-0.5 flex min-w-0 items-center gap-1 text-xs text-white/60">
                        <ArrowRight className="size-3 shrink-0" aria-hidden />
                        <span className="truncate">
                            {route.label ? `${route.label}: ` : ""}
                            {tree.byId.get(route.to)?.title}
                        </span>
                    </span>
                ))}
            </button>
            {menu && (
                <button
                    type="button"
                    aria-label={`Ações de ${node.title}`}
                    aria-haspopup="menu"
                    onClick={(event) => {
                        const box = event.currentTarget.getBoundingClientRect()
                        menu(node.id, { x: box.left, y: box.bottom })
                    }}
                    className="grid size-8 shrink-0 place-items-center rounded-md text-white/60 hover:bg-white/10 hover:text-white pointer-coarse:size-11"
                >
                    <MoreHorizontal className="size-4" aria-hidden />
                </button>
            )}
        </div>
    )
}
