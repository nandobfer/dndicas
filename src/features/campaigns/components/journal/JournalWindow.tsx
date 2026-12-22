"use client"

import { useState } from "react"
import { BookOpen } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { JournalWindowFrame, JournalWindowShell } from "@/features/campaign-shared/journal/JournalWindowShell"
import { useCampaignJournalSummary } from "../../hooks/useCampaignJournal"
import { CampaignJournalNavigationProvider, useLocalCampaignJournalNavigation } from "./journal-navigation"
import type { JournalEntryEditorStart } from "./JournalEntryEditor"
import { JournalView } from "./JournalView"

export const JOURNAL_DESCRIPTION = "Capítulos, cronologia, galeria, personagens, NPCs, locais, facções, missões, itens e anotações — o que o mestre publicou para você."

/**
 * Botão "Diário" do lobby e da mesa (DND-102): abre o diário numa janela de vidro, sem sair da página. A página
 * `/campanhas/[id]/diario` continua existindo (links compartilháveis, citações do agente fora da janela).
 */
export function CampaignJournalButton({ campaignId, "data-testid": testId = "campaign-journal-button", size = "sm" }: { campaignId: string; "data-testid"?: string; size?: "sm" | "default" }) {
    const [open, setOpen] = useState(false)
    return (
        <>
            <Button size={size} variant="outline" onClick={() => setOpen(true)} aria-haspopup="dialog" data-testid={testId}>
                <BookOpen aria-hidden /> Diário
            </Button>
            <CampaignJournalWindow campaignId={campaignId} open={open} onOpenChange={setOpen} />
        </>
    )
}

/** Janela do diário: só carrega aberta; ao fechar, a próxima abertura volta à aba padrão e sem busca. */
export function CampaignJournalWindow({ campaignId, open, onOpenChange, start = null }: { campaignId: string; open: boolean; onOpenChange: (open: boolean) => void; start?: JournalEntryEditorStart | null }) {
    return (
        <JournalWindowShell open={open} onOpenChange={onOpenChange}>
            <JournalWindowBody campaignId={campaignId} start={start} />
        </JournalWindowShell>
    )
}

function JournalWindowBody({ campaignId, start }: { campaignId: string; start: JournalEntryEditorStart | null }) {
    const summary = useCampaignJournalSummary(campaignId)
    const navigation = useLocalCampaignJournalNavigation()
    const data = summary.data
    return (
        <JournalWindowFrame
            color={data?.color}
            title={data ? `Diário — ${data.name}` : "Diário da campanha"}
            chips={data ? <>{data.canEdit ? <RarityChip color={data.color}>Mestre</RarityChip> : null}{data.status === "archived" ? <RarityChip color="#9CA3AF">Arquivada</RarityChip> : null}</> : null}
            description={JOURNAL_DESCRIPTION}
            loading={summary.isLoading}
            error={summary.isError ? (summary.error ?? true) : null}
            onRetry={() => void summary.refetch()}
        >
            {data ? (
                <CampaignJournalNavigationProvider value={navigation}>
                    <JournalView summary={data} color={data.color} start={data.canEdit ? start : null} />
                </CampaignJournalNavigationProvider>
            ) : null}
        </JournalWindowFrame>
    )
}
