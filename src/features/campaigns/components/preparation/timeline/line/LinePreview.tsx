"use client"

import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type Ref } from "react"
import { ArrowRight, CornerDownLeft, MoreHorizontal, PanelRight, X, ZoomIn } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { PLAN_KIND_LABELS } from "../../../../plan/constants"
import type { CampaignLine } from "../../../../plan/line"
import { PREVIEW_NODES, previewOf, type LineMark, type PreviewOption } from "../../../../plan/line-view"
import { ChapterBadge } from "../../chapters/ChapterRuns"
import { useTimeline, useTimelineActions } from "../timeline-context"
import { ItemStage } from "../compare/CompareMarks"
import { RouteMark } from "../RouteMarks"
import { NowBadge, PLAN_ICONS } from "../timeline-ui"

export interface LinePreviewProps {
    mark: LineMark
    line: CampaignLine
    style: CSSProperties
    pinned: boolean
    ref?: Ref<HTMLDivElement>
    onPin: () => void
    onClose: () => void
    onHold: () => void
    onLeave: () => void
    onZoom: (ids: readonly string[]) => void
    /** Realça as ligações de uma opção; nulo volta ao trecho todo. */
    onTrace: (links: readonly string[] | null) => void
}

/** O que há num ponto, sem sair do lugar: os nós de dentro, as rotas que saem dele ou os itens de um grupo. */
export function LinePreview({ mark, line, style, pinned, ref, onPin, onClose, onHold, onLeave, onZoom, onTrace }: LinePreviewProps) {
    const { tree, content, compare } = useTimeline()
    const { open, menu } = useTimelineActions()
    const { kind, sequence, follows, options } = useMemo(() => previewOf(mark, line, tree), [mark, line, tree])
    const node = tree.byId.get(mark.id)!
    const chapter = tree.ancestorsOf(node.id).at(-1)
    const Icon = PLAN_ICONS[node.kind]
    const group = kind === "group"
    const show = (id: string) => {
        onPin()
        open(id)
    }
    const zoomable = mark.items.length > 1
    return (
        <div
            ref={ref}
            role="group"
            aria-label={group ? `${sequence.length} itens próximos` : `Prévia de ${node.title}`}
            data-testid="line-preview"
            data-pinned={pinned || undefined}
            data-line-keep
            className="absolute z-20 flex w-80 max-w-[calc(100%-16px)] flex-col overflow-hidden rounded-xl border border-white/15 bg-zinc-950/95 text-sm text-white shadow-2xl"
            style={style}
            onPointerEnter={onHold}
            onPointerLeave={(event) => event.pointerType === "mouse" && onLeave()}
            onPointerDown={(event) => event.stopPropagation()}
            onFocus={onHold}
            onBlur={(event) => !event.currentTarget.contains(event.relatedTarget) && onLeave()}
            onClick={onPin}
        >
            <header className="flex items-start gap-1 border-b border-white/10 p-2">
                <div className="min-w-0 flex-1">
                    {!group && chapter && (
                        <button type="button" data-line-open={chapter.id} className="block max-w-full truncate px-1 text-left text-xs text-white/55 underline-offset-2 hover:text-white hover:underline pointer-coarse:py-1.5" onClick={() => show(chapter.id)}>
                            {chapter.title}
                        </button>
                    )}
                    {group ? (
                        <p className="px-1 py-1 font-semibold">{sequence.length} itens próximos</p>
                    ) : (
                        <button type="button" data-line-open={node.id} title="Abrir detalhes" className="flex w-full items-start gap-1.5 rounded-md px-1 py-0.5 text-left font-semibold hover:bg-white/10 pointer-coarse:py-2" onClick={() => show(node.id)}>
                            <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                            <span className="line-clamp-2 min-w-0 break-words">{node.title}</span>
                        </button>
                    )}
                    {!group && (
                        <p className="flex flex-wrap items-center gap-1.5 px-1 pt-0.5 text-xs text-white/60">
                            {PLAN_KIND_LABELS[node.kind]}
                            {content.currentNodeId === node.id && <NowBadge />}
                            <ItemStage id={node.id} />
                            <RouteMark id={node.id} />
                            <ChapterBadge node={node} />
                        </p>
                    )}
                </div>
                {!group && menu && !compare?.ghosts.has(node.id) && (
                    <Button
                        size="icon"
                        variant="ghost"
                        className="size-8 shrink-0 pointer-coarse:size-11"
                        aria-label={`Ações de ${node.title}`}
                        aria-haspopup="menu"
                        onClick={(event) => {
                            const box = event.currentTarget.getBoundingClientRect()
                            menu(node.id, { x: box.left, y: box.bottom })
                        }}
                    >
                        <MoreHorizontal aria-hidden />
                    </Button>
                )}
                {pinned && (
                    <Button
                        size="icon"
                        variant="ghost"
                        className="size-8 shrink-0 pointer-coarse:size-11"
                        aria-label="Fechar prévia"
                        onClick={(event) => {
                            event.stopPropagation()
                            onClose()
                        }}
                    >
                        <X aria-hidden />
                    </Button>
                )}
            </header>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain p-2">
                {sequence.length > 0 && <Sequence key={mark.id} ids={sequence} follows={follows} onOpen={show} />}
                {options.length > 0 && (
                    <div className="space-y-1">
                        <Heading>{sequence.length ? "Depois daqui" : "Rotas"}</Heading>
                        <ul className="space-y-1">
                            {options.map((option) => (
                                <Option key={option.id} option={option} onOpen={show} onTrace={onTrace} />
                            ))}
                        </ul>
                    </div>
                )}
                {!sequence.length && !options.length && (
                    <div className="space-y-2 px-1">
                        <p className="whitespace-pre-line break-words text-white/70">{node.summary || "Ainda sem resumo."}</p>
                        <Button size="sm" variant="outline" data-line-open={node.id} onClick={() => show(node.id)}>
                            <PanelRight aria-hidden /> Abrir detalhes
                        </Button>
                    </div>
                )}
                {zoomable && (
                    <Button
                        size="sm"
                        variant="outline"
                        onClick={(event) => {
                            event.stopPropagation()
                            onZoom(mark.items)
                        }}
                    >
                        <ZoomIn aria-hidden /> Aproximar
                    </Button>
                )}
            </div>
        </div>
    )
}

const Heading = ({ children }: { children: ReactNode }) => <h4 className="px-1 text-xs font-semibold text-white/60">{children}</h4>

/** Os primeiros nós, ligados como na linha, e, a pedido, o resto ali mesmo. Quem é de outra rota não se liga ao de cima. */
function Sequence({ ids, follows, onOpen }: { ids: readonly string[]; follows: ReadonlySet<string>; onOpen: (id: string) => void }) {
    const [all, setAll] = useState(false)
    const list = useRef<HTMLOListElement>(null)
    const rest = ids.length - PREVIEW_NODES
    useEffect(() => {
        if (all) list.current?.querySelectorAll<HTMLElement>("[data-line-open]")[PREVIEW_NODES]?.focus()
    }, [all])
    return (
        <div>
            <ol ref={list} className="space-y-0.5">
                {(all ? ids : ids.slice(0, PREVIEW_NODES)).map((id) => (
                    <li key={id} className="relative">
                        {/* Do ícone de cima até o deste: as linhas têm a mesma altura. */}
                        {follows.has(id) && <span aria-hidden data-connector className="pointer-events-none absolute bottom-[calc(50%+9px)] left-3 top-[calc(-50%+7px)] w-0.5 rounded-full bg-white/45" />}
                        <ItemRow id={id} onOpen={onOpen} />
                    </li>
                ))}
            </ol>
            {!all && rest > 0 && (
                <button type="button" className="mt-0.5 w-full rounded-md px-1.5 py-1 text-left text-xs font-medium text-primary hover:bg-white/10 pointer-coarse:min-h-11" onClick={() => setAll(true)}>
                    Ver mais {rest}
                </button>
            )}
        </div>
    )
}

function ItemRow({ id, onOpen }: { id: string; onOpen: (id: string) => void }) {
    const { tree, content } = useTimeline()
    const node = tree.byId.get(id)!
    const Icon = PLAN_ICONS[node.kind]
    return (
        <button type="button" data-line-open={id} className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left hover:bg-white/10 pointer-coarse:min-h-11" onClick={() => onOpen(id)}>
            <Icon className="size-3.5 shrink-0 text-primary" aria-label={PLAN_KIND_LABELS[node.kind]} />
            <span className="min-w-0 flex-1 truncate">{node.title}</span>
            {content.currentNodeId === id && <NowBadge className="text-[10px]" />}
            <ItemStage id={id} className="text-[10px]" />
            <RouteMark id={id} />
        </button>
    )
}

function Option({ option, onOpen, onTrace }: { option: PreviewOption; onOpen: (id: string) => void; onTrace: LinePreviewProps["onTrace"] }) {
    const { tree } = useTimeline()
    const target = option.target ? tree.byId.get(option.target) : undefined
    const then = option.then ? tree.byId.get(option.then) : undefined
    const Arrow = option.back ? CornerDownLeft : ArrowRight
    if (!target)
        return (
            <li className="rounded-md border border-dashed border-white/15 px-2 py-1">
                <span className="block break-words">{option.label}</span>
                <span className="text-xs text-white/55">Destino não definido</span>
            </li>
        )
    return (
        <li>
            <button
                type="button"
                data-line-open={target.id}
                className="w-full rounded-md border border-white/10 px-2 py-1 text-left hover:border-primary/60 hover:bg-white/10 focus-visible:border-primary pointer-coarse:min-h-11"
                onClick={() => onOpen(target.id)}
                onPointerEnter={() => onTrace(option.links)}
                onPointerLeave={() => onTrace(null)}
                onFocus={() => onTrace(option.links)}
                onBlur={() => onTrace(null)}
            >
                {option.label && <span className="block break-words">{option.label}</span>}
                <span className="flex min-w-0 items-center gap-1 text-xs text-white/75">
                    <Arrow className="size-3 shrink-0" aria-hidden />
                    <span className="min-w-0 truncate">{option.back ? `Volta a ${target.title}` : target.title}</span>
                </span>
                {then && <span className="block truncate pl-4 text-xs text-white/50">Depois: {then.title}</span>}
            </button>
        </li>
    )
}
