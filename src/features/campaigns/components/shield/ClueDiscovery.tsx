"use client"

import { useState } from "react"
import { GlassModal, GlassModalContent, GlassModalDescription, GlassModalTitle } from "@/components/ui/glass-modal"
import { PARTY } from "../../journal/knowledge"
import type { PrepBlockDto } from "../../session-prep/dto"
import { EntryPicker } from "../journal/EntryPicker"
import { KnowledgeDialog } from "../journal/knowledge/KnowledgeDialog"
import { useShield } from "./shield-context"

/**
 * Leva a pista descoberta ao diário (DND-142), com o texto, a cena e a sessão já preenchidos. A verdade da pista nunca é copiada, e nada
 * chega aos jogadores antes de o mestre conferir e confirmar.
 */
export function ClueDiscovery({ block, sceneId, onClose }: { block: PrepBlockDto; sceneId: string | null; onClose: () => void }) {
    const { campaign, script, play } = useShield()
    const { content } = block
    const linked = content.kind === "clue" && content.ref?.type === "entry" && script.entries.some((entry) => entry.id === (content.ref as { id: string }).id) ? content.ref.id : null
    const [entryId, setEntryId] = useState(linked)
    if (content.kind !== "clue" || !play) return null
    if (entryId) {
        const scene = script.scenes.find(({ id }) => id === sceneId)?.title
        return <KnowledgeDialog campaignId={campaign.id} entryId={entryId} clue={block.id} start={{ text: content.reveals, to: [PARTY], discovery: { how: scene ? `Na cena “${scene}”`.slice(0, 300) : "", session: play.play.id, by: [] } }} onClose={onClose} />
    }
    return (
        <GlassModal open onOpenChange={(open) => !open && onClose()}>
            <GlassModalContent size="md">
                <GlassModalTitle>Contar no diário</GlassModalTitle>
                <GlassModalDescription>Escolha sobre quem ou o que é esta pista. O texto e os destinatários vêm em seguida.</GlassModalDescription>
                <div className="mt-4 min-h-48">
                    <EntryPicker campaignId={campaign.id} value={null} onChange={(entry) => setEntryId(entry?.id ?? null)} />
                </div>
            </GlassModalContent>
        </GlassModal>
    )
}
