"use client"

import { useId, useState, type ReactNode } from "react"
import Link from "next/link"
import { AnimatePresence, motion, useReducedMotion } from "framer-motion"
import { CalendarClock, ChevronDown, Eye, List, Loader2, ScrollText } from "lucide-react"
import { DURATION, fadeUp } from "@/components/motion/presets"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { JournalListState } from "@/features/campaign-shared/journal/JournalLists"
import { apiErrorMessage } from "@/lib/api"
import { rarityColors } from "@/lib/config/colors"
import { cn } from "@/lib/utils"
import { useCampaignChronology } from "../../../hooks/useCampaignJournal"
import { useMarkHappened } from "../../../hooks/useCampaignPlan"
import { useViewAs } from "../../../hooks/useViewAs"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../../journal/constants"
import type { ChronologyEntityDto, ChronologyGroupDto, ChronologySessionDto } from "../../../journal/types"
import { playOf } from "../../../play/when"
import { JournalMentionBadge } from "../entity/JournalMentionBadge"
import { useJournalMaster } from "../journal-master"
import { CampaignJournalTargetLink } from "../journal-navigation"
import { KnowledgeItem } from "../knowledge/KnowledgeList"

type Mode = "line" | "list"
const exact = (at: number) => new Date(at).toLocaleDateString("pt-BR", { dateStyle: "long" })
const plural = (count: number, one: string, many: string) => (count ? [`${count} ${count === 1 ? one : many}`] : [])
/** O que há dentro da sessão, contando só o que o leitor recebeu. */
const contents = ({ events, discoveries, entities }: ChronologyGroupDto) => [...plural(events.length, "acontecimento", "acontecimentos"), ...plural(discoveries.length, "descoberta", "descobertas"), ...plural(entities.length, "entrada", "entradas")].join(" · ")

/** A história sessão por sessão, da mais recente para a mais antiga, só com o que o leitor vê (DND-142). */
export function JournalChronology({ campaignId, color }: { campaignId: string; color: string }) {
    const query = useCampaignChronology(campaignId)
    const [mode, setMode] = useState<Mode>("line")
    const pages = query.data?.pages ?? []
    const sessions = pages.flatMap((page) => page.sessions)
    const others = pages[0]?.others ?? null
    if (query.isLoading) return <ChronologySkeleton />
    if (!pages.length || (!sessions.length && !others)) {
        return (
            <JournalListState
                loading={false}
                error={query.isError}
                errorText={query.isError ? apiErrorMessage(query.error, "Não foi possível carregar a cronologia.") : undefined}
                empty
                emptyText="Nada na cronologia ainda: as sessões e o que vocês descobrirem aparecem aqui."
                icon={CalendarClock}
                onRetry={() => void query.refetch()}
            />
        )
    }
    return (
        <div className="space-y-4" data-testid="journal-timeline">
            <GlassSelector
                options={[
                    { value: "line", label: <span className="inline-flex items-center gap-1.5"><CalendarClock className="size-3.5" aria-hidden /> Linha do tempo</span> },
                    { value: "list", label: <span className="inline-flex items-center gap-1.5"><List className="size-3.5" aria-hidden /> Lista compacta</span> },
                ]}
                value={mode}
                onChange={(next) => setMode(next as Mode)}
                size="sm"
                layoutId="journal-chronology-mode"
            />
            {mode === "line" ? (
                <ol className="relative space-y-4 border-l pl-5" style={{ borderColor: `${color}55` }} aria-label="Cronologia">
                    {sessions.map((session, index) => (
                        <Stop key={session.session.id} color={color}>
                            <SessionCard campaignId={campaignId} color={color} group={session} heading={<SessionTitle session={session} />} startOpen={index === 0} />
                        </Stop>
                    ))}
                    {others && (
                        <Stop color={color}>
                            <SessionCard campaignId={campaignId} color={color} group={others} heading={<span className="block text-sm font-semibold text-white">Outros acontecimentos</span>} startOpen={!sessions.length} />
                        </Stop>
                    )}
                </ol>
            ) : (
                <ol className="divide-y divide-white/10 rounded-xl border border-white/10 bg-white/[0.03]" aria-label="Cronologia">
                    {sessions.map((session) => (
                        <CompactRow key={session.session.id} campaignId={campaignId} group={session} title={titleOf(session)} />
                    ))}
                    {others && <CompactRow campaignId={campaignId} group={others} title="Outros acontecimentos" />}
                </ol>
            )}
            {query.isFetchNextPageError && (
                <p role="alert" className="text-sm text-destructive">
                    {apiErrorMessage(query.error, "Não foi possível carregar as sessões anteriores.")}
                </p>
            )}
            {query.hasNextPage && (
                <Button variant="outline" size="sm" disabled={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
                    {query.isFetchingNextPage && <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden />} Ver sessões anteriores
                </Button>
            )}
        </div>
    )
}

const titleOf = ({ title, session }: ChronologySessionDto) => title || playOf("Sessão", session.startedAt, session.when, exact)

function SessionTitle({ session }: { session: ChronologySessionDto }) {
    const { title, session: at } = session
    return (
        <>
            <span className="block break-words text-sm font-semibold text-white">{titleOf(session)}</span>
            {title && <span className="block text-xs font-normal text-white/60">{playOf("Sessão", at.startedAt, at.when, exact)}</span>}
        </>
    )
}

function Stop({ color, children }: { color: string; children: ReactNode }) {
    const reduced = useReducedMotion()
    return (
        <motion.li className="relative" variants={fadeUp} initial={reduced ? false : "hidden"} whileInView="visible" viewport={{ once: true, margin: "80px" }}>
            <span className="absolute -left-[1.6rem] top-4 size-2.5 rounded-full ring-4 ring-black/40" style={{ backgroundColor: color }} aria-hidden />
            {children}
        </motion.li>
    )
}

function SessionCard({ campaignId, color, group, heading, startOpen }: { campaignId: string; color: string; group: ChronologyGroupDto & Partial<Pick<ChronologySessionDto, "summary" | "link">>; heading: ReactNode; startOpen: boolean }) {
    const id = useId()
    const reduced = useReducedMotion()
    const viewing = useViewAs() !== null
    const [open, setOpen] = useState(startOpen)
    const inside = contents(group)
    return (
        <article className="rounded-xl border border-white/10 bg-white/5 backdrop-blur-sm">
            <h3>
            <button type="button" aria-expanded={open} aria-controls={id} disabled={!inside && !group.summary} onClick={() => setOpen(!open)} className="flex min-h-12 w-full items-center gap-3 rounded-xl p-3 text-left hover:bg-white/[0.04] disabled:cursor-default">
                <span className="min-w-0 flex-1 space-y-1">
                    {heading}
                    {inside && <span className="block text-xs font-normal text-white/60">{inside}</span>}
                </span>
                {(inside || group.summary) && <ChevronDown className={cn("size-4 shrink-0 text-white/60 transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden />}
            </button>
            </h3>
            <AnimatePresence initial={false}>
                {open && (
                    <motion.div id={id} className="overflow-hidden" initial={reduced ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={reduced ? undefined : { height: 0, opacity: 0 }} transition={{ duration: reduced ? 0 : DURATION.base }}>
                        <div className="space-y-4 border-t border-white/10 p-3">
                            {group.summary && <p className="whitespace-pre-wrap break-words text-sm text-white/80">{group.summary}</p>}
                            {group.link && !viewing && (
                                <Link href={group.link} className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline">
                                    <ScrollText className="size-3.5" aria-hidden /> Abrir a sessão
                                </Link>
                            )}
                            {group.events.length > 0 && (
                                <Part label="O que aconteceu">
                                    {group.events.map((event) => (
                                        <li key={event.id} className="space-y-1">
                                            {event.label && (
                                                <p className="text-xs font-semibold" style={{ color }}>
                                                    {event.label}
                                                </p>
                                            )}
                                            <p className="flex flex-wrap items-center gap-x-2">
                                                <CampaignJournalTargetLink campaignId={campaignId} target={{ entryId: event.id, kind: event.kind }} className="break-words text-sm font-medium text-white hover:underline">
                                                    {event.title}
                                                </CampaignJournalTargetLink>
                                                <span className="text-xs text-white/50">{JOURNAL_ENTRY_KIND_LABELS[event.kind]}</span>
                                                <Today entity={event} />
                                            </p>
                                            {event.excerpt && <p className="break-words text-xs text-white/70">{event.excerpt}</p>}
                                            <LeftOut campaignId={campaignId} entity={event} />
                                        </li>
                                    ))}
                                </Part>
                            )}
                            {group.discoveries.length > 0 && (
                                <Part label="Descobertas">
                                    {group.discoveries.map(({ entry, knowledge }) => (
                                        <li key={knowledge.id} className="space-y-1.5 rounded-lg border border-primary/20 bg-primary/5 p-3">
                                            <JournalMentionBadge campaignId={campaignId} id={entry.id} kind={entry.kind} label={entry.title} />
                                            <KnowledgeItem campaignId={campaignId} item={knowledge} />
                                            {knowledge.master && <p className="text-xs text-amber-200">Só você vê quem recebeu: {knowledge.master.to.join(", ")}</p>}
                                        </li>
                                    ))}
                                </Part>
                            )}
                            {group.entities.length > 0 && (
                                <Part label="Quem e o que apareceu" className="flex flex-wrap gap-2">
                                    {group.entities.map((entity) => (
                                        <li key={entity.id} className="inline-flex flex-wrap items-center gap-1.5">
                                            <JournalMentionBadge campaignId={campaignId} id={entity.id} kind={entity.kind} label={entity.title} />
                                            <Today entity={entity} />
                                            {entity.master?.left && <RarityChip color={rarityColors.common}>Só você vê</RarityChip>}
                                        </li>
                                    ))}
                                </Part>
                            )}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </article>
    )
}

function Part({ label, className = "space-y-3", children }: { label: string; className?: string; children: ReactNode }) {
    return (
        <section aria-label={label} className="space-y-2">
            <h4 className="text-xs font-semibold text-white/60">{label}</h4>
            <ul className={className}>{children}</ul>
        </section>
    )
}

/** Sem retrato guardado daquela sessão, o item aparece como está agora, e a tela diz isso. */
const Today = ({ entity }: { entity: ChronologyEntityDto }) => (entity.shown === "today" ? <span className="text-xs text-white/50">Como está hoje</span> : null)

/** Só para o mestre: por que os jogadores não veem este acontecimento. */
function LeftOut({ campaignId, entity }: { campaignId: string; entity: ChronologyEntityDto }) {
    const editable = useJournalMaster() !== null
    const mark = useMarkHappened(campaignId)
    const left = entity.master?.left
    if (!left) return null
    return (
        <p className="flex flex-wrap items-center gap-2 text-xs text-amber-200">
            <Eye className="size-3.5" aria-hidden />
            {left === "private" ? "Só você vê: a entrada está como “Só mestre”." : "Fora da linha do tempo dos jogadores: ainda não aconteceu."}
            {left === "future" && editable && (
                <Button size="sm" variant="outline" disabled={mark.isPending} onClick={() => mark.mutate(entity.id)}>
                    Marcar como aconteceu
                </Button>
            )}
        </p>
    )
}

function CompactRow({ campaignId, group, title }: { campaignId: string; group: ChronologyGroupDto; title: string }) {
    const rows = [
        ...group.events.map((event) => ({ key: event.id, entry: event as ChronologyEntityDto, what: event.label })),
        ...group.discoveries.map(({ entry, knowledge }) => ({ key: knowledge.id, entry, what: knowledge.identity?.name ?? "Descoberta" })),
        ...group.entities.map((entity) => ({ key: entity.id, entry: entity, what: JOURNAL_ENTRY_KIND_LABELS[entity.kind] })),
    ]
    return (
        <li className="space-y-1 p-3 text-sm">
            <p className="break-words font-semibold text-white">{title}</p>
            {rows.length > 0 && (
                <ul className="space-y-0.5">
                    {rows.map(({ key, entry, what }) => (
                        <li key={key} className="flex flex-wrap gap-x-2">
                            <CampaignJournalTargetLink campaignId={campaignId} target={{ entryId: entry.id, kind: entry.kind }} className="break-words text-white/85 hover:underline">
                                {entry.title}
                            </CampaignJournalTargetLink>
                            {what && <span className="text-white/50">{what}</span>}
                        </li>
                    ))}
                </ul>
            )}
        </li>
    )
}

function ChronologySkeleton() {
    return (
        <div role="status" className="space-y-4">
            <span className="sr-only">Carregando cronologia</span>
            <Skeleton className="h-9 w-64 rounded-xl" />
            <div className="space-y-4 border-l border-white/10 pl-5">
                <Skeleton className="h-48 rounded-xl" />
                <Skeleton className="h-14 rounded-xl" />
                <Skeleton className="h-14 rounded-xl" />
            </div>
        </div>
    )
}
