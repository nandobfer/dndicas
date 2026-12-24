"use client"

import Link from "next/link"
import { CalendarClock, History, Link2, Mic, NotebookPen, Pencil, SquareArrowOutUpRight, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { StaticMemberAvatar } from "@/features/campaign-shared/components/visuals"
import { JournalItemCard } from "@/features/campaign-shared/journal/JournalLists"
import { cn } from "@/lib/utils"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../journal/constants"
import { journalAnchor } from "../../journal/links"
import { sourceKey } from "../../journal/sources"
import { relationText } from "../../journal/relations"
import type { JournalEntryDto, JournalRelationDto } from "../../journal/types"
import { isWorldKind } from "../../world/constants"
import { preparationHref } from "../../world/links"
import { requestOpenPreparation } from "../../world/open-preparation"
import { usePreparationNavigation } from "../preparation/preparation-navigation"
import { EntryDetails } from "./EntryDetails"
import { EntryMoments, usePastEntry } from "./EntryMoments"
import { JournalBody } from "./JournalBody"
import { KnowledgeList } from "./knowledge/KnowledgeList"
import { MasterKnowledge } from "./knowledge/MasterKnowledge"
import { JournalMasterContext, useJournalMaster, type JournalMasterActions } from "./journal-master"
import { CampaignJournalTargetLink } from "./journal-navigation"
import { EntryKindChip, EntryStatusChip, MasterBadges, TagList } from "./journal-ui"

export { JournalMasterContext, useJournalMaster, type JournalMasterActions }

/** `at` é o instante (ms) do trecho na gravação, o mesmo do `?at=` da página da sessão. */
export const formatSourceAt = (at: number) => new Date(at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "medium" })

const marks = (relation: JournalRelationDto) => [relation.doubtful && "não confirmada", relation.ended && "encerrada", relation.hidden && "só mestre"].filter(Boolean).join(", ")

/** Card de uma entrada do diário: assunto, situação, corpo, relações, anexos, fontes e, para o mestre, as ações. */
export function JournalEntryCard({ entry, campaignId, color, highlighted, showKind = false }: { entry: JournalEntryDto; campaignId: string; color: string; highlighted: boolean; showKind?: boolean }) {
    const master = useJournalMaster()
    const past = usePastEntry(campaignId, entry)
    const { shown } = past
    const anchor = journalAnchor.entry(entry.id)
    // Dentro da própria central o registro já está aberto.
    const inPreparation = usePreparationNavigation() !== null
    const openInPreparation = !inPreparation && entry.master && isWorldKind(entry.kind)
    return (
        <JournalItemCard anchor={anchor} highlighted={highlighted} color={color} testId={`journal-entry-${entry.id}`}>
            <header className="flex flex-wrap items-start gap-2">
                {(entry.subject || entry.portraitUrl) && <StaticMemberAvatar name={entry.subject?.name ?? entry.title} imageUrl={entry.portraitUrl} color={color} className="size-10 shrink-0" />}
                <div className="min-w-0 flex-1 space-y-1">
                    <h3 className="flex flex-wrap items-center gap-2 break-words text-sm font-semibold text-white">
                        {(shown ?? entry).title}
                        {showKind && <EntryKindChip entry={shown ?? entry} color={color} />}
                        {shown && <EntryStatusChip status={shown.status} />}
                    </h3>
                    {shown?.timeline?.label && (
                        <p className="flex items-center gap-1 text-[11px] text-white/50">
                            <CalendarClock className="h-3 w-3" aria-hidden /> {shown.timeline.label}
                        </p>
                    )}
                    {shown && shown.aliases.length > 0 && <p className="text-xs text-white/60">Também conhecido como {shown.aliases.join(", ")}</p>}
                    {entry.master && entry.master.secretAliases.length > 0 && <p className="text-xs text-amber-300">Apelidos secretos: {entry.master.secretAliases.join(", ")}</p>}
                    <MasterBadges entry={entry} />
                </div>
            </header>
            {(entry.moments || past.session !== null) && <EntryMoments campaignId={campaignId} entry={entry} past={past} />}
            {shown && (
                <>
                    <JournalBody campaignId={campaignId} mentions={shown.mentions} images={shown.images} catalogImages={shown.catalogImages} entry={shown}>
                        {shown.body}
                    </JournalBody>
                    {/* Numa época, o que se sabia até ela; as mudanças do mestre valem para hoje. */}
                    {entry.master && master && past.session === null ? <MasterKnowledge campaignId={campaignId} entryId={entry.id} count={entry.knowledge?.length ?? 0} /> : <KnowledgeList campaignId={campaignId} items={shown.knowledge} title={entry.master ? "O que se sabe" : undefined} />}
                    <EntryDetails campaignId={campaignId} details={shown.details} catalogImages={shown.catalogImages} />
                    {shown.relations.length > 0 && (
                        <ul className="flex flex-wrap gap-1.5 text-xs" aria-label="Relações">
                            {shown.relations.map((relation) => (
                                <li key={relation.id ?? relation.entryId} className={cn(relation.ended && "opacity-60")}>
                                    <CampaignJournalTargetLink campaignId={campaignId} target={{ entryId: relation.entryId, kind: relation.kind }} className="inline-flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 text-white/80 hover:border-primary/50 hover:text-white">
                                        <Link2 className="h-3 w-3" aria-hidden />
                                        {relationText(relation) ? `${relationText(relation)}: ` : ""}
                                        {relation.title}
                                        <span className="text-white/40">({JOURNAL_ENTRY_KIND_LABELS[relation.kind]})</span>
                                        {marks(relation) && <span className="text-amber-200/80">{marks(relation)}</span>}
                                    </CampaignJournalTargetLink>
                                </li>
                            ))}
                        </ul>
                    )}
                    {shown.attachments.length > 0 && (
                        <ul className="grid grid-cols-3 gap-2" aria-label="Anexos">
                            {shown.attachments.map((file) => (
                                <li key={file.id}>
                                    <a href={file.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-white/10">
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img src={file.thumbnailUrl ?? file.url} alt={file.name} loading="lazy" className="aspect-square w-full object-cover" />
                                    </a>
                                </li>
                            ))}
                        </ul>
                    )}
                    {shown.sources.length > 0 && (
                        <ul className="flex flex-wrap gap-1.5 text-xs" aria-label="Fontes">
                            {shown.sources.map((source) => (
                                <li key={sourceKey(source)}>
                                    <Link href={source.link} className="inline-flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 text-white/70 hover:text-white">
                                        {source.kind === "play" ? <NotebookPen className="h-3 w-3" aria-hidden /> : <Mic className="h-3 w-3" aria-hidden />} {source.kind === "play" ? "Sessão registrada" : "Sessão gravada"}
                                        {source.at !== null ? ` · ${formatSourceAt(source.at)}` : ""}
                                    </Link>
                                </li>
                            ))}
                        </ul>
                    )}
                    <TagList tags={shown.tags} />
                </>
            )}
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
            <Button size="sm" variant="ghost" onClick={() => master.versions(entry)} disabled={master.busy}>
                <History aria-hidden /> Versões
            </Button>
            <Button size="sm" variant="ghost" className="text-destructive" onClick={() => master.remove(entry)} disabled={master.busy}>
                <Trash2 aria-hidden /> Excluir
            </Button>
        </>
    )
}
