"use client"

import { CalendarClock, Image as ImageIcon } from "lucide-react"
import { GalleryGrid, GalleryItem } from "@/features/campaign-shared/journal/GalleryGrid"
import { JournalListState } from "@/features/campaign-shared/journal/JournalLists"
import { useScrollToAnchor } from "@/features/campaign-shared/journal/use-journal-hash-target"
import { apiErrorMessage } from "@/lib/api"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../journal/constants"
import { journalAnchor } from "../../journal/links"
import { useCampaignJournalGallery, useCampaignJournalTimeline } from "../../hooks/useCampaignJournal"
import { CampaignJournalTargetLink, useCampaignJournalAnchor } from "./journal-navigation"

/** Cronologia: as entradas que o leitor vê com marco na linha do tempo, na ordem definida pelo mestre. */
export function JournalTimeline({ campaignId, color }: { campaignId: string; color: string }) {
    const timeline = useCampaignJournalTimeline(campaignId)
    const items = timeline.data ?? []
    if (timeline.isLoading || timeline.isError || items.length === 0) {
        return (
            <JournalListState
                loading={timeline.isLoading}
                error={timeline.isError}
                errorText={timeline.isError ? apiErrorMessage(timeline.error, "Não foi possível carregar a cronologia.") : undefined}
                empty={items.length === 0}
                emptyText="Nada na cronologia ainda: o mestre marca os acontecimentos na linha do tempo ao documentá-los."
                icon={CalendarClock}
                onRetry={() => void timeline.refetch()}
            />
        )
    }
    return (
        <ol className="relative space-y-3 border-l pl-5" style={{ borderColor: `${color}55` }} aria-label="Cronologia" data-testid="journal-timeline">
            {items.map((item) => (
                <li key={item.id} className="relative">
                    <span className="absolute -left-[1.6rem] top-1.5 size-2.5 rounded-full" style={{ backgroundColor: color }} aria-hidden />
                    <p className="text-xs font-semibold" style={{ color }}>
                        {item.label || "Sem data"}
                    </p>
                    <CampaignJournalTargetLink campaignId={campaignId} target={{ entryId: item.id, kind: item.kind }} className="text-sm font-medium text-white hover:underline">
                        {item.title}
                    </CampaignJournalTargetLink>
                    <span className="ml-2 text-[11px] text-white/50">{JOURNAL_ENTRY_KIND_LABELS[item.kind]}</span>
                    {item.excerpt && <p className="text-xs text-white/70">{item.excerpt}</p>}
                </li>
            ))}
        </ol>
    )
}

/** Galeria: imagens anexadas às entradas que o leitor vê, com link para a entrada. */
export function JournalGallery({ campaignId, color }: { campaignId: string; color: string }) {
    const gallery = useCampaignJournalGallery(campaignId)
    const items = gallery.data ?? []
    const target = useCampaignJournalAnchor("galeria")
    const found = items.some((item) => journalAnchor.image(item.id) === target)
    useScrollToAnchor(target, found)
    if (gallery.isLoading || gallery.isError || items.length === 0) {
        return (
            <JournalListState
                loading={gallery.isLoading}
                error={gallery.isError}
                errorText={gallery.isError ? apiErrorMessage(gallery.error, "Não foi possível carregar a galeria.") : undefined}
                empty={items.length === 0}
                emptyText="Nenhuma imagem ainda: as imagens aparecem aqui quando o mestre as anexa às entradas que você vê."
                icon={ImageIcon}
                onRetry={() => void gallery.refetch()}
            />
        )
    }
    return (
        <GalleryGrid label="Galeria do diário">
            {items.map((item) => (
                <GalleryItem key={`${item.entryId}:${item.id}`} anchor={journalAnchor.image(item.id)} testId={`journal-image-${item.id}`} highlighted={target === journalAnchor.image(item.id)} color={color} when={JOURNAL_ENTRY_KIND_LABELS[item.entryKind]} origin={item.name}>
                    <a href={item.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg border border-white/10">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={item.thumbnailUrl ?? item.url} alt={item.name} loading="lazy" className="aspect-video w-full object-cover" />
                    </a>
                    <CampaignJournalTargetLink campaignId={campaignId} target={{ entryId: item.entryId, kind: item.entryKind }} className="text-xs text-primary hover:underline">
                        {item.entryTitle}
                    </CampaignJournalTargetLink>
                </GalleryItem>
            ))}
        </GalleryGrid>
    )
}
