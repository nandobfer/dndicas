"use client"

import Link from "next/link"
import { motion } from "framer-motion"
import { ArrowLeft, BookOpen } from "lucide-react"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { useAuth } from "@/core/hooks/useAuth"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { journalErrorStatus } from "@/features/campaign-shared/journal/JournalWindowShell"
import { campaignRoutes } from "../../routes"
import { useCampaignJournalSummary } from "../../hooks/useCampaignJournal"
import { useCampaignRealtime } from "../../hooks/useCampaignRealtime"
import { lostAccess } from "../../hooks/useCampaignWorld"
import type { JournalSummaryDto } from "../../journal/types"
import { CampaignJournalNavigationProvider, useUrlCampaignJournalNavigation } from "./journal-navigation"
import { JournalView } from "./JournalView"

/** `/campanhas/[id]/diario` (DND-102): o diário vivo da campanha, com aba e âncora na URL (links compartilháveis). */
export function CampaignJournalPage({ campaignId }: { campaignId: string }) {
    const { userId } = useAuth()
    const summary = useCampaignJournalSummary(campaignId)
    useCampaignRealtime(userId, campaignId)
    const back = (
        <Link href={campaignRoutes.detail(campaignId)} className="inline-flex items-center gap-1 text-sm text-white/60 hover:text-white">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Voltar à campanha
        </Link>
    )
    if (summary.isLoading) {
        return (
            <div className="space-y-6" aria-busy="true" aria-label="Carregando diário">
                <Skeleton className="h-16 w-full rounded-xl" />
                <Skeleton className="h-96 w-full rounded-xl" />
            </div>
        )
    }
    // Uma falha transitória ao atualizar a contagem de notas não pode desmontar o editor do mestre.
    if (!summary.data || (summary.isError && (!summary.data.canEdit || lostAccess(summary.error)))) {
        return (
            <div className="space-y-6">
                {back}
                {journalErrorStatus(summary.error) === 404 ? (
                    <EmptyState icon={BookOpen} title="Campanha não encontrada" description="Ela não existe ou você não participa dela." />
                ) : (
                    <ErrorState title="Não foi possível carregar o diário" onRetry={() => void summary.refetch()} />
                )}
            </div>
        )
    }
    return <Journal summary={summary.data} back={back} />
}

function Journal({ summary, back }: { summary: JournalSummaryDto; back: React.ReactNode }) {
    const navigation = useUrlCampaignJournalNavigation(summary.campaignId)
    return (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col gap-6" data-testid="campaign-journal-page">
            <header className="space-y-2">
                {back}
                <div className="flex flex-wrap items-center gap-2">
                    <BookOpen className="h-6 w-6" style={{ color: summary.color }} aria-hidden />
                    <h1 className="text-2xl font-semibold text-white">{summary.name}</h1>
                    <span className="text-sm text-white/60">Diário da campanha</span>
                    {summary.canEdit && <RarityChip color={summary.color}>Mestre</RarityChip>}
                    {summary.status === "archived" && <RarityChip color="#9CA3AF">Arquivada</RarityChip>}
                </div>
            </header>
            <CampaignJournalNavigationProvider value={navigation}>
                <JournalView summary={summary} color={summary.color} />
            </CampaignJournalNavigationProvider>
        </motion.div>
    )
}
