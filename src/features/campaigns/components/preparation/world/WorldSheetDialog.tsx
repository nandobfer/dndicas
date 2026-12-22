"use client"

import { ErrorState } from "@/components/feedback/ErrorState"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalTitle } from "@/components/ui/glass-modal"
import { NpcPreview } from "@/features/monsters/components/npc-preview"
import { useWorldNpcSheet } from "../../../hooks/useCampaignWorld"
import type { Campaign } from "../../../types"
import { CampaignSheetEditor } from "../CampaignSheetEditor"
import { WorldRecordSkeleton } from "./WorldSkeletons"

export interface ViewedSheet {
    kind: "character" | "npc"
    id: string
    name: string
    revision: number
    /** O que a lista diz desta ficha, para conferir que é a mesma. */
    details: string
}

/** A ficha inteira, só para consulta: o mestre confere qual é antes de ligá-la ao mundo. */
export function WorldSheetDialog({ campaign, sheet, onClose }: { campaign: Campaign; sheet: ViewedSheet; onClose: () => void }) {
    if (sheet.kind === "character") return <CampaignSheetEditor campaign={campaign} card={{ _id: sheet.id, name: sheet.name, revision: sheet.revision }} close={onClose} readOnly />
    return (
        <GlassModal open onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="full" bodyClassName="space-y-4" data-testid="world-sheet">
                <GlassModalTitle>{sheet.name}</GlassModalTitle>
                <GlassModalDescription>{sheet.details}</GlassModalDescription>
                <NpcSheet campaignId={campaign.id} id={sheet.id} />
            </GlassModalContent>
        </GlassModal>
    )
}

function NpcSheet({ campaignId, id }: { campaignId: string; id: string }) {
    const query = useWorldNpcSheet(campaignId, id)
    if (query.isError) return <ErrorState title="Não foi possível abrir a ficha" onRetry={() => void query.refetch()} />
    if (!query.data) return <WorldRecordSkeleton />
    return <NpcPreview monster={query.data.source} entityType={query.data.sourceKind === "userNpc" ? "NPC" : "Monstro"} instance hideActionIcons />
}
