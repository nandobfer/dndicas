"use client"

import { Loader2, SearchX } from "lucide-react"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalTitle } from "@/components/ui/glass-modal"
import { Skeleton } from "@/core/ui/skeleton"
import { useProvideOpexFocus } from "@/features/opex-agent/hooks/useOpexFocus"
import { EntityPreviewPanel } from "@/features/rules/components/entity-preview-tooltip"
import { apiErrorMessage } from "@/lib/api"
import { JOURNAL_ENTRY_KIND_LABELS, type JournalEntryKind } from "../../../journal/constants"
import { useCampaign } from "../../../hooks/useCampaigns"
import { lostAccess } from "../../../hooks/useCampaignWorld"
import { useCampaignJournalEntry } from "../../../hooks/useJournalMentions"
import { WorldSheetDialog } from "../../preparation/world/WorldSheetDialog"
import { JournalEntryCard } from "../JournalEntryCard"
import { StackedDetails, type CatalogEntity, type EntitySheet } from "./entity-context"

/** Janelas de detalhes abertas por cima da tela (DND-125): cada uma é um diálogo próprio, e Escape fecha só a de cima. */

function EntryWindow({ campaignId, id, kind, color, onClose }: { campaignId: string; id: string; kind: JournalEntryKind; color: string; onClose: () => void }) {
    const query = useCampaignJournalEntry(campaignId, id)
    const lost = query.isError && lostAccess(query.error)
    const entry = lost ? undefined : query.data
    useProvideOpexFocus(campaignId, entry ? [{ kind: "entry", id: entry.id, label: entry.title }] : [])
    return (
        <GlassModal open onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="xl" className="max-h-[90dvh]" bodyClassName="space-y-4" data-testid={`journal-entry-window-${id}`}>
                <GlassModalTitle className="pr-8">{entry?.title ?? "Detalhes"}</GlassModalTitle>
                <GlassModalDescription>{JOURNAL_ENTRY_KIND_LABELS[entry?.kind ?? kind]}</GlassModalDescription>
                {entry ? (
                    <StackedDetails>
                        <JournalEntryCard entry={entry} campaignId={campaignId} color={color} highlighted={false} />
                    </StackedDetails>
                ) : lost ? (
                    <EmptyState icon={SearchX} title="Esta entrada não está mais disponível" description="Ela foi excluída ou deixou de ser compartilhada com você." />
                ) : query.isError ? (
                    <ErrorState title="Não foi possível abrir os detalhes" onRetry={() => void query.refetch()} />
                ) : (
                    <div className="space-y-3 rounded-xl border border-white/10 p-4 motion-reduce:[&_*]:animate-none" role="status">
                        <span className="sr-only">Carregando detalhes…</span>
                        <div className="flex gap-3">
                            <Skeleton className="size-10 shrink-0 rounded-full" />
                            <Skeleton className="h-5 w-48 max-w-full" />
                        </div>
                        <Skeleton className="h-3 w-full" />
                        <Skeleton className="h-3 w-11/12" />
                        <Skeleton className="h-3 w-2/3" />
                    </div>
                )}
            </GlassModalContent>
        </GlassModal>
    )
}

function CatalogWindow({ entity, onClose }: { entity: CatalogEntity; onClose: () => void }) {
    return (
        <GlassModal open onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="full" className="max-h-[90dvh]" bodyClassName="space-y-4" data-testid={`journal-catalog-window-${entity.id}`}>
                <GlassModalTitle className="pr-8">{entity.label}</GlassModalTitle>
                <GlassModalDescription>{entity.type} do catálogo</GlassModalDescription>
                <StackedDetails>
                    <EntityPreviewPanel entityId={entity.id} entityType={entity.type} />
                </StackedDetails>
            </GlassModalContent>
        </GlassModal>
    )
}

function SheetWindow({ campaignId, sheet, onClose }: { campaignId: string; sheet: EntitySheet; onClose: () => void }) {
    const campaign = useCampaign(campaignId)
    if (campaign.data) return <WorldSheetDialog campaign={campaign.data} sheet={{ ...sheet, details: sheet.detail || "Ficha da campanha" }} onClose={onClose} />
    return (
        <GlassModal open onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="lg" bodyClassName="space-y-4">
                <GlassModalTitle>{sheet.name}</GlassModalTitle>
                <GlassModalDescription>{campaign.isError ? apiErrorMessage(campaign.error, "Não foi possível abrir a ficha.") : "Carregando a ficha…"}</GlassModalDescription>
                {campaign.isError ? <ErrorState title="Não foi possível abrir a ficha" onRetry={() => void campaign.refetch()} /> : <Loader2 className="mx-auto size-5 animate-spin motion-reduce:animate-none" aria-hidden />}
            </GlassModalContent>
        </GlassModal>
    )
}

export type EntityWindow = { type: "entry"; id: string; kind: JournalEntryKind } | { type: "catalog"; entity: CatalogEntity } | { type: "sheet"; sheet: EntitySheet }

export function EntityWindowView({ campaignId, window, color, onClose }: { campaignId: string; window: EntityWindow; color: string; onClose: () => void }) {
    if (window.type === "entry") return <EntryWindow campaignId={campaignId} id={window.id} kind={window.kind} color={color} onClose={onClose} />
    if (window.type === "catalog") return <CatalogWindow entity={window.entity} onClose={onClose} />
    return <SheetWindow campaignId={campaignId} sheet={window.sheet} onClose={onClose} />
}
