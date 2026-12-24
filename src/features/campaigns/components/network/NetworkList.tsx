"use client"

import { useState } from "react"
import { ArrowLeft, ArrowLeftRight, ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../journal/constants"
import type { NetworkLinkDto, NetworkNodeDto } from "../../network/types"
import { EntryStatusChip } from "../journal/journal-ui"
import { useNetwork } from "./network-context"
import { LinkMarks, linkSentence, linkText, NatureIcon, NodePortrait } from "./network-ui"
import { NodeTrigger } from "./NodeTrigger"

const PAGE = 40

export function DirectionIcon({ link, from }: { link: Pick<NetworkLinkDto, "mutual" | "from">; from: string }) {
    const Icon = link.mutual ? ArrowLeftRight : link.from === from ? ArrowRight : ArrowLeft
    return <Icon className="size-3.5 shrink-0 text-white/50" aria-hidden />
}

function NodeRow({ node, central = false }: { node: NetworkNodeDto; central?: boolean }) {
    return (
        <NodeTrigger node={node}>
            <button type="button" aria-current={central || undefined} className="flex min-h-11 min-w-0 items-center gap-3 rounded-xl text-left outline-none hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-primary">
                <NodePortrait node={node} className={cn(central ? "size-14 ring-2 ring-primary" : "size-10")} />
                <span className="min-w-0">
                    <span className="block break-words text-sm font-semibold text-white">{node.title}</span>
                    <span className="flex flex-wrap items-center gap-1.5 text-xs text-white/60">
                        {JOURNAL_ENTRY_KIND_LABELS[node.kind]} <EntryStatusChip status={node.status} />
                    </span>
                </span>
            </button>
        </NodeTrigger>
    )
}

/** A rede sem o mapa: a entidade do centro e tudo o que se liga a ela, com as mesmas ações. */
export function NetworkList({ className }: { className?: string }) {
    const { graph, focus, spot, go } = useNetwork()
    const [page, setPage] = useState({ focus, size: PAGE })
    const size = page.focus === focus ? page.size : PAGE
    const center = graph.nodes.get(focus)
    if (!center) return null
    const neighbors = graph.around.get(focus) ?? []
    const nameOf = (id: string) => graph.nodes.get(id)?.title ?? ""
    return (
        <div className={cn("space-y-3", className)} data-testid="network-list">
            <NodeRow node={center} central />
            {neighbors.length === 0 ? (
                <p className="rounded-xl border border-white/10 p-4 text-sm text-white/60">Nenhum vínculo de {center.title} com os filtros atuais.</p>
            ) : (
                <ul aria-label={`Vínculos de ${center.title}`} className="space-y-2">
                    {neighbors.slice(0, size).map(({ id, pair }) => (
                        <li key={pair.key} data-testid={`network-row-${id}`} className={cn("grid gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-2 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] sm:items-center", spot.pair === pair.key && "border-primary/60")}>
                            <NodeRow node={graph.nodes.get(id)!} />
                            <button
                                type="button"
                                aria-pressed={spot.pair === pair.key}
                                aria-label={`Abrir o vínculo: ${pair.links.map((link) => linkSentence(link, nameOf)).join("; ")}`}
                                onClick={() => go({ pair: spot.pair === pair.key ? null : pair.key })}
                                className="min-h-11 space-y-1 rounded-lg px-2 py-1 text-left text-sm text-white/85 outline-none hover:bg-white/5 focus-visible:ring-2 focus-visible:ring-primary"
                            >
                                {pair.links.map((link) => (
                                    <span key={link.id} className={cn("flex flex-wrap items-center gap-1.5", link.ended && "opacity-60")}>
                                        <DirectionIcon link={link} from={focus} />
                                        <NatureIcon link={link} />
                                        <span className="min-w-0 break-words">{linkText(link)}</span>
                                        <LinkMarks link={link} />
                                    </span>
                                ))}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
            {neighbors.length > size && (
                <Button variant="outline" size="sm" onClick={() => setPage({ focus, size: size + PAGE })}>
                    Mostrar mais ({neighbors.length - size})
                </Button>
            )}
        </div>
    )
}
