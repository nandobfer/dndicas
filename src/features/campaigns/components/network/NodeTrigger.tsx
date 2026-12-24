"use client"

import type { ReactElement } from "react"
import { CalendarClock, Crosshair, Expand, Link2, Pencil, Route, SquareArrowOutUpRight } from "lucide-react"
import { GlassDropdownMenuItem } from "@/components/ui/glass-dropdown-menu"
import { EntityPopover, EntityPopoverActions } from "@/features/rules/components/entity-popover"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../journal/constants"
import type { NetworkNodeDto } from "../../network/types"
import { JournalEntityPreview } from "../journal/entity/JournalEntityPreview"
import { EntryStatusChip } from "../journal/journal-ui"
import { useNetwork } from "./network-context"
import { NodePortrait } from "./network-ui"

const ICON = "mr-2 size-4"

/** As mesmas ações no mapa, na lista e no tooltip. */
function NodeMenu({ node }: { node: NetworkNodeDto }) {
    const { focus, go, more, expand, canEdit, ask, openEntry, editEntry, onTimeline, spot } = useNetwork()
    const left = more(node.id)
    const central = node.id === focus
    return (
        <>
            {!central && (
                <GlassDropdownMenuItem onSelect={() => go({ focus: node.id, pair: null, to: null })}>
                    <Crosshair className={ICON} aria-hidden /> Colocar no centro
                </GlassDropdownMenuItem>
            )}
            {left > 0 && (
                <GlassDropdownMenuItem onSelect={() => expand(node.id)}>
                    <Expand className={ICON} aria-hidden /> Mostrar mais ligações ({left})
                </GlassDropdownMenuItem>
            )}
            {!central && spot.to !== node.id && (
                <GlassDropdownMenuItem onSelect={() => go({ to: node.id })}>
                    <Route className={ICON} aria-hidden /> Mostrar o caminho até aqui
                </GlassDropdownMenuItem>
            )}
            {canEdit && (
                <GlassDropdownMenuItem onSelect={() => ask({ type: "create", from: node.id, to: null })}>
                    <Link2 className={ICON} aria-hidden /> Novo vínculo
                </GlassDropdownMenuItem>
            )}
            {openEntry && (
                <GlassDropdownMenuItem onSelect={() => openEntry(node.id, node.kind)}>
                    <SquareArrowOutUpRight className={ICON} aria-hidden /> Abrir no diário
                </GlassDropdownMenuItem>
            )}
            {editEntry && canEdit && (
                <GlassDropdownMenuItem onSelect={() => editEntry(node.id)}>
                    <Pencil className={ICON} aria-hidden /> Editar registro
                </GlassDropdownMenuItem>
            )}
            {onTimeline && (
                <GlassDropdownMenuItem onSelect={() => onTimeline(node.id)}>
                    <CalendarClock className={ICON} aria-hidden /> Ver na linha do tempo
                </GlassDropdownMenuItem>
            )}
        </>
    )
}

/** Só com o que a rede já recebeu: a prévia do diário mostraria o que o mestre vê, ou a situação de hoje numa sessão passada. */
function LocalPreview({ node, close }: { node: NetworkNodeDto; close: () => void }) {
    return (
        <div className="text-sm">
            <div className="flex gap-3">
                <NodePortrait node={node} className="size-16" />
                <div className="min-w-0 space-y-1">
                    <p className="break-words font-semibold text-white">{node.title}</p>
                    <p className="flex flex-wrap items-center gap-1.5 text-xs text-white/60">
                        {JOURNAL_ENTRY_KIND_LABELS[node.kind]} <EntryStatusChip status={node.status} />
                    </p>
                    {node.aliases.length > 0 && <p className="text-xs text-white/60">Também conhecido como {node.aliases.join(", ")}</p>}
                </div>
            </div>
            <EntityPopoverActions menu={<NodeMenu node={node} />} close={close} />
        </div>
    )
}

/** Entidade da rede: o clique a coloca no centro (e, se já está, abre o registro); o cursor, a seta para baixo e o toque mostram o resumo. */
export function NodeTrigger({ node, children }: { node: NetworkNodeDto; children: ReactElement }) {
    const { campaignId, focus, go, openEntry, spot } = useNetwork()
    const entry = openEntry && (() => openEntry(node.id, node.kind))
    const menu = <NodeMenu node={node} />
    return (
        <EntityPopover
            entityKey={`Diario:${node.id}`}
            onOpen={node.id === focus ? entry : () => go({ focus: node.id, pair: null, to: null })}
            menu={menu}
            className="sm:w-96"
            content={({ close }) => (entry && !spot.at ? <JournalEntityPreview campaignId={campaignId} id={node.id} kind={node.kind} onOpen={entry} close={close} menu={menu} /> : <LocalPreview node={node} close={close} />)}
        >
            {children}
        </EntityPopover>
    )
}
