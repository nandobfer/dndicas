"use client"

import { Image as ImageIcon } from "lucide-react"
import { GalleryGrid, GalleryItem } from "@/features/campaign-shared/journal/GalleryGrid"
import { JournalListState } from "@/features/campaign-shared/journal/JournalLists"
import { useScrollToAnchor } from "@/features/campaign-shared/journal/use-journal-hash-target"
import { apiErrorMessage } from "@/lib/api"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../journal/constants"
import { journalAnchor } from "../../journal/links"
import { useCampaignJournalGallery } from "../../hooks/useCampaignJournal"
import { CampaignJournalTargetLink, useCampaignJournalAnchor } from "./journal-navigation"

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
