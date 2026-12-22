"use client"

import { createContext, useContext } from "react"
import Link from "next/link"
import { CalendarClock, EyeOff, History, Link2, Mic, Pencil, Send, SquareArrowOutUpRight, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { StaticMemberAvatar } from "@/features/campaign-shared/components/visuals"
import { JournalItemCard, JournalText } from "@/features/campaign-shared/journal/JournalLists"
import { JOURNAL_ENTRY_KIND_LABELS, type JournalEntryKind } from "../../journal/constants"
import { journalAnchor } from "../../journal/links"
import type { JournalEntryDto } from "../../journal/types"
import { isWorldKind } from "../../world/constants"
import { preparationHref } from "../../world/links"
import { requestOpenPreparation } from "../../world/open-preparation"
import { usePreparationNavigation } from "../preparation/preparation-navigation"
import { CampaignJournalTargetLink } from "./journal-navigation"
import { EntryKindChip, EntryStatusChip, MasterBadges, TagList } from "./journal-ui"

/** Ações do mestre sobre as entradas (abre o editor, publica, versões); `null` para jogadores. */
export interface JournalMasterActions {
    create: (kind: JournalEntryKind) => void
    edit: (entry: JournalEntryDto) => void
    publish: (entry: JournalEntryDto) => void
    unpublish: (entry: JournalEntryDto) => void
    versions: (entry: JournalEntryDto) => void
    remove: (entry: JournalEntryDto) => void
    busy: boolean
}

export const JournalMasterContext = createContext<JournalMasterActions | null>(null)
export const useJournalMaster = () => useContext(JournalMasterContext)

/** `at` é o instante (ms) do trecho na gravação, o mesmo do `?at=` da página da sessão. */
export const formatSourceAt = (at: number) => new Date(at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "medium" })

/** Card de uma entrada do diário: assunto, situação, corpo, relações, anexos, fontes e, para o mestre, as ações. */
export function JournalEntryCard({ entry, campaignId, color, highlighted, showKind = false }: { entry: JournalEntryDto; campaignId: string; color: string; highlighted: boolean; showKind?: boolean }) {
    const master = useJournalMaster()
    const anchor = journalAnchor.entry(entry.id)
    // Dentro da própria central o registro já está aberto.
    const inPreparation = usePreparationNavigation() !== null
    const openInPreparation = !inPreparation && entry.master && isWorldKind(entry.kind)
    return (
        <JournalItemCard anchor={anchor} highlighted={highlighted} color={color} dimmed={Boolean(entry.master && !entry.master.published)} testId={`journal-entry-${entry.id}`}>
            <header className="flex flex-wrap items-start gap-2">
                {(entry.subject || entry.portraitUrl) && <StaticMemberAvatar name={entry.subject?.name ?? entry.title} imageUrl={entry.portraitUrl} color={color} className="size-10 shrink-0" />}
                <div className="min-w-0 flex-1 space-y-1">
                    <h3 className="flex flex-wrap items-center gap-2 break-words text-sm font-semibold text-white">
                        {entry.title}
                        {showKind && <EntryKindChip entry={entry} color={color} />}
                        <EntryStatusChip status={entry.status} />
                    </h3>
                    {entry.timeline?.label && (
                        <p className="flex items-center gap-1 text-[11px] text-white/50">
                            <CalendarClock className="h-3 w-3" aria-hidden /> {entry.timeline.label}
                        </p>
                    )}
                    {entry.aliases.length > 0 && <p className="text-xs text-white/60">Também conhecido como {entry.aliases.join(", ")}</p>}
                    {entry.master && entry.master.secretAliases.length > 0 && <p className="text-xs text-amber-300">Apelidos secretos: {entry.master.secretAliases.join(", ")}</p>}
                    <MasterBadges entry={entry} />
                </div>
            </header>
            <JournalText>{entry.body}</JournalText>
            {entry.relations.length > 0 && (
                <ul className="flex flex-wrap gap-1.5 text-xs" aria-label="Relações">
                    {entry.relations.map((relation) => (
                        <li key={relation.entryId}>
                            <CampaignJournalTargetLink campaignId={campaignId} target={{ entryId: relation.entryId, kind: relation.kind }} className="inline-flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 text-white/80 hover:border-primary/50 hover:text-white">
                                <Link2 className="h-3 w-3" aria-hidden />
                                {relation.label ? `${relation.label}: ` : ""}
                                {relation.title}
                                <span className="text-white/40">({JOURNAL_ENTRY_KIND_LABELS[relation.kind]})</span>
                            </CampaignJournalTargetLink>
                        </li>
                    ))}
                </ul>
            )}
            {entry.attachments.length > 0 && (
                <ul className="grid grid-cols-3 gap-2" aria-label="Anexos">
                    {entry.attachments.map((file) => (
                        <li key={file.id}>
                            <a href={file.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-white/10">
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={file.thumbnailUrl ?? file.url} alt={file.name} loading="lazy" className="aspect-square w-full object-cover" />
                            </a>
                        </li>
                    ))}
                </ul>
            )}
            {entry.sources.length > 0 && (
                <ul className="flex flex-wrap gap-1.5 text-xs" aria-label="Fontes">
                    {entry.sources.map((source) => (
                        <li key={`${source.recordingId}:${source.at ?? ""}:${source.lineId ?? ""}`}>
                            <Link href={source.link} className="inline-flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 text-white/70 hover:text-white">
                                <Mic className="h-3 w-3" aria-hidden /> Sessão gravada{source.at !== null ? ` · ${formatSourceAt(source.at)}` : ""}
                            </Link>
                        </li>
                    ))}
                </ul>
            )}
            <TagList tags={entry.tags} />
            {entry.master && (master || openInPreparation) && (
                <footer className="flex flex-wrap gap-1 border-t border-white/10 pt-2">
                    {openInPreparation && (
                        <Button size="sm" variant="ghost" asChild>
                            <Link
                                href={preparationHref(campaignId, { area: "mundo", record: entry.id })}
                                onClick={(event) => {
                                    if (event.metaKey || event.ctrlKey || event.shiftKey) return
                                    if (requestOpenPreparation({ campaignId, recordId: entry.id })) event.preventDefault()
                                }}
                            >
                                <SquareArrowOutUpRight aria-hidden /> Abrir na preparação
                            </Link>
                        </Button>
                    )}
                    {master && <EntryMasterActions entry={entry} master={master} />}
                </footer>
            )}
        </JournalItemCard>
    )
}

function EntryMasterActions({ entry, master }: { entry: JournalEntryDto; master: JournalMasterActions }) {
    if (!entry.master) return null
    return (
        <>
            <Button size="sm" variant="ghost" onClick={() => master.edit(entry)} disabled={master.busy}>
                <Pencil aria-hidden /> Editar
            </Button>
            {(!entry.master.published || entry.master.dirty) && (
                <Button size="sm" variant="ghost" onClick={() => master.publish(entry)} disabled={master.busy}>
                    <Send aria-hidden /> {entry.master.published ? "Publicar correção" : "Publicar"}
                </Button>
            )}
            {entry.master.published && (
                <Button size="sm" variant="ghost" onClick={() => master.unpublish(entry)} disabled={master.busy}>
                    <EyeOff aria-hidden /> Despublicar
                </Button>
            )}
            {entry.master.version > 0 && (
                <Button size="sm" variant="ghost" onClick={() => master.versions(entry)} disabled={master.busy}>
                    <History aria-hidden /> Versões
                </Button>
            )}
            <Button size="sm" variant="ghost" className="text-destructive" onClick={() => master.remove(entry)} disabled={master.busy}>
                <Trash2 aria-hidden /> Excluir
            </Button>
        </>
    )
}
