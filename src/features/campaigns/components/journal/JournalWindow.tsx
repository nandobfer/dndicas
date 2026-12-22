"use client"

import { useEffect, useState } from "react"
import { BookOpen } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { JournalWindowFrame, JournalWindowShell } from "@/features/campaign-shared/journal/JournalWindowShell"
import type { CampaignJournalTarget } from "../../journal/links"
import { onOpenCampaignJournal } from "../../journal/open-journal"
import { onTokenPlacing } from "../../tokens/place-token"
import { onOpenPreparation } from "../../world/open-preparation"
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
    const [target, setTarget] = useState<CampaignJournalTarget | null>(null)
    useEffect(
        () =>
            onOpenCampaignJournal((request, handled) => {
                if (handled || request.campaignId !== campaignId) return false
                setTarget(request.target)
                setOpen(true)
                return true
            }),
        [campaignId],
    )
    // O registro abre na preparação: a janela do diário sai da frente.
    useEffect(
        () =>
            onOpenPreparation((request) => {
                if (request.campaignId === campaignId) setOpen(false)
            }),
        [campaignId],
    )
    useEffect(() => onTokenPlacing(campaignId, () => setOpen(false)), [campaignId])
    const openAtStart = () => {
        setTarget(null)
        setOpen(true)
    }
    return (
        <>
            <Button size={size} variant="outline" onClick={openAtStart} aria-haspopup="dialog" data-testid={testId}>
                <BookOpen aria-hidden /> Diário
            </Button>
            <CampaignJournalWindow campaignId={campaignId} open={open} onOpenChange={setOpen} target={target} />
        </>
    )
}

/** Janela do diário: só carrega aberta; ao fechar, a próxima abertura volta à aba padrão e sem busca. */
export function CampaignJournalWindow({ campaignId, open, onOpenChange, start = null, target = null }: { campaignId: string; open: boolean; onOpenChange: (open: boolean) => void; start?: JournalEntryEditorStart | null; target?: CampaignJournalTarget | null }) {
    return (
        <JournalWindowShell open={open} onOpenChange={onOpenChange}>
            <JournalWindowBody campaignId={campaignId} start={start} target={target} />
        </JournalWindowShell>
    )
}

function JournalWindowBody({ campaignId, start, target }: { campaignId: string; start: JournalEntryEditorStart | null; target: CampaignJournalTarget | null }) {
    const summary = useCampaignJournalSummary(campaignId)
    const navigation = useLocalCampaignJournalNavigation(target)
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
