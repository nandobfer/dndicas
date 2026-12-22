"use client"

import { BookMarked, BookOpen, Gem, KeyRound, MapPin, Plus, ScrollText, Search, Shield, Swords, UserRound, Users, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { GlassSelector } from "@/components/ui/glass-selector"
import { JournalListState, LoadMore, SeekNotice } from "@/features/campaign-shared/journal/JournalLists"
import { useScrollToAnchor, useSeekAnchor } from "@/features/campaign-shared/journal/use-journal-hash-target"
import { apiErrorMessage } from "@/lib/api"
import { JOURNAL_ENTRY_KIND_LABELS, JOURNAL_STATUS_LABELS, statusesOf, type JournalEntryKind, type JournalEntryStatus } from "../../journal/constants"
import { journalAnchor } from "../../journal/links"
import { useCampaignJournalEntries } from "../../hooks/useCampaignJournal"
import { useCampaignJournalAnchor, type JournalStatusFilter } from "./journal-navigation"
import { JournalEntryCard, useJournalMaster } from "./JournalEntryCard"

export const KIND_ICONS: Record<JournalEntryKind, LucideIcon> = {
    chapter: BookMarked,
    event: BookOpen,
    character: Users,
    npc: UserRound,
    location: MapPin,
    faction: Shield,
    quest: ScrollText,
    item: Gem,
    relation: BookOpen,
    reference: BookOpen,
    clue: Search,
    secret: KeyRound,
    encounter: Swords,
}

const EMPTY_TEXTS: Record<JournalEntryKind, string> = {
    chapter: "Nenhum capítulo publicado ainda: o mestre registra aqui o resumo de cada sessão.",
    event: "Nenhum acontecimento anotado ainda.",
    character: "Nenhum personagem documentado ainda.",
    npc: "Nenhum NPC documentado ainda: os NPCs aparecem aqui conforme o grupo os conhece.",
    location: "Nenhum local documentado ainda.",
    faction: "Nenhuma facção documentada ainda.",
    quest: "Nenhuma missão ainda: as missões aparecem aqui quando o grupo as assume.",
    item: "Nenhum item documentado ainda.",
    relation: "Nenhuma relação anotada ainda.",
    reference: "Nenhuma referência anotada ainda.",
    clue: "Nenhuma pista revelada ainda.",
    secret: "Nenhum segredo revelado ainda.",
    encounter: "Nenhum encontro anotado ainda.",
}

export function StatusFilter({ kind, value, onChange }: { kind: JournalEntryKind; value: JournalStatusFilter; onChange: (value: JournalStatusFilter) => void }) {
    const statuses = statusesOf(kind)
    if (statuses.length === 0) return null
    const options = [{ value: "todas" as JournalStatusFilter, label: "Todas" }, ...statuses.map((status) => ({ value: status as JournalStatusFilter, label: JOURNAL_STATUS_LABELS[status] }))]
    return <GlassSelector options={options} value={value} onChange={(next) => onChange(next as JournalStatusFilter)} size="sm" layoutId={`journal-status-${kind}`} />
}

/** Entradas de um ou mais tipos (aba do diário), com "Nova entrada" para o mestre. */
export function JournalEntryList({ campaignId, color, kinds, status = null, createKind }: { campaignId: string; color: string; kinds: readonly JournalEntryKind[]; status?: JournalEntryStatus | null; createKind: JournalEntryKind }) {
    const master = useJournalMaster()
    const entries = useCampaignJournalEntries(campaignId, kinds, status)
    const items = entries.data?.pages.flatMap((page) => page.items) ?? []
    const target = useCampaignJournalAnchor(`${kinds.join(",")}:${status}`)
    const found = items.some((entry) => journalAnchor.entry(entry.id) === target)
    useScrollToAnchor(target, found)
    const seek = useSeekAnchor({ wanted: target.startsWith("entrada-"), found, hasNextPage: Boolean(entries.hasNextPage), isFetchingNextPage: entries.isFetchingNextPage, fetchNextPage: entries.fetchNextPage, pages: entries.data?.pages.length ?? 0, failed: entries.isError })
    const create = master && (
        <div className="flex justify-end">
            <Button size="sm" onClick={() => master.create(createKind)} disabled={master.busy} data-testid="journal-new-entry">
                <Plus aria-hidden /> Nova entrada ({JOURNAL_ENTRY_KIND_LABELS[createKind]})
            </Button>
        </div>
    )
    if (entries.isLoading || entries.isError || items.length === 0) {
        return (
            <div className="space-y-4">
                {create}
                <JournalListState
                    loading={entries.isLoading}
                    error={entries.isError}
                    errorText={entries.isError ? apiErrorMessage(entries.error, "Não foi possível carregar esta parte do diário.") : undefined}
                    empty={items.length === 0}
                    emptyText={status ? `Nenhuma entrada ${JOURNAL_STATUS_LABELS[status].toLowerCase()}.` : EMPTY_TEXTS[kinds[0] ?? createKind]}
                    icon={KIND_ICONS[kinds[0] ?? createKind]}
                    onRetry={() => void entries.refetch()}
                />
            </div>
        )
    }
    return (
        <div className="space-y-4">
            {create}
            <SeekNotice {...seek} />
            <div className="grid gap-3 md:grid-cols-2" aria-label={kinds.map((kind) => JOURNAL_ENTRY_KIND_LABELS[kind]).join(", ")}>
                {items.map((entry) => (
                    <JournalEntryCard key={entry.id} entry={entry} campaignId={campaignId} color={color} highlighted={target === journalAnchor.entry(entry.id)} showKind={kinds.length > 1} />
                ))}
            </div>
            <LoadMore hasMore={Boolean(entries.hasNextPage)} loading={entries.isFetchingNextPage} onLoad={() => void entries.fetchNextPage()} />
        </div>
    )
}
