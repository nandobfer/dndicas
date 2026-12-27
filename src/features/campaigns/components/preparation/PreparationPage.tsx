"use client"

import { useContext, useEffect } from "react"
import Link from "next/link"
import { ArrowLeft, Compass, Swords } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { EmptyState } from "@/components/feedback/EmptyState"
import { ErrorState } from "@/components/feedback/ErrorState"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { rarityColors } from "@/lib/config/colors"
import { CAMPAIGN_FORMAT_LABELS } from "../../format/constants"
import { looksOneShot } from "../../oneshot/rules"
import { lostAccess } from "../../hooks/useCampaignWorld"
import { useCampaignPresence } from "../../hooks/useCampaignRealtime"
import { usePreparationStay } from "../../hooks/usePreparationTelemetry"
import { campaignRoutes } from "../../routes"
import type { Campaign } from "../../types"
import { onOpenPreparation } from "../../world/open-preparation"
import { CampaignQuery } from "../call/CampaignCallProvider"
import { CampaignJournalButton } from "../journal/JournalWindow"
import { CampaignPreparation } from "./CampaignPreparation"
import { PreparationSkeleton } from "./PreparationSkeletons"
import { useUrlPreparationNavigation } from "./preparation-navigation"

/** `/campanhas/[id]/preparacao` (DND-124): a central do mestre, com a posição na URL. A campanha vem do layout da rota. */
export function PreparationPage({ campaignId }: { campaignId: string }) {
    const query = useContext(CampaignQuery)
    if (!query) throw new Error("PreparationPage precisa do CampaignScope do layout da campanha")
    const campaign = query.data
    // Só o mestre prepara; até a campanha chegar, não se sabe quem é.
    usePreparationStay(!campaign || campaign.me.role === "owner", true)
    const back = (
        <Link href={campaignRoutes.detail(campaignId)} className="inline-flex items-center gap-1 text-sm text-white/60 hover:text-white">
            <ArrowLeft className="h-4 w-4" aria-hidden /> {campaign?.kind === "adventure" ? "Voltar à aventura" : "Voltar à campanha"}
        </Link>
    )
    if (query.isLoading) return <PreparationSkeleton />
    if (!campaign || lostAccess(query.error))
        return (
            <div className="space-y-6">
                {back}
                {lostAccess(query.error) ? (
                    <EmptyState icon={Compass} title="Campanha não encontrada" description="Ela não existe ou você não participa dela." />
                ) : (
                    <ErrorState title="Não foi possível abrir a preparação" onRetry={() => void query.refetch()} />
                )}
            </div>
        )
    if (campaign.me.role !== "owner")
        return (
            <div className="space-y-6">
                {back}
                <EmptyState icon={Compass} title="Só o mestre prepara a campanha" description="O que ele publicar para você aparece no diário e na mesa." />
            </div>
        )
    return <Central key={`${campaign.id}:${campaign.me.id}`} campaign={campaign} paused={query.isError} back={back} />
}

function Central({ campaign, paused, back }: { campaign: Campaign; paused: boolean; back: React.ReactNode }) {
    const navigation = useUrlPreparationNavigation()
    const presence = useCampaignPresence(campaign, false)
    const active = campaign.status === "active"
    const adventure = campaign.kind === "adventure"
    const { go } = navigation
    // "Abrir na preparação" na janela do diário aberta por cima desta página.
    useEffect(
        () =>
            onOpenPreparation((request, handled) => {
                if (handled || request.campaignId !== campaign.id) return false
                go({ area: "mundo", record: request.recordId })
                return true
            }),
        [campaign.id, go],
    )
    return (
        <div className="flex min-w-0 flex-col gap-6" data-testid="campaign-preparation-page">
            <header className="space-y-2">
                {back}
                <div className="flex flex-wrap items-center gap-2">
                    <Compass className="h-6 w-6 shrink-0" style={{ color: campaign.me.primaryColor }} aria-hidden />
                    <h1 className="min-w-0 break-words text-2xl font-semibold text-white">{campaign.name}</h1>
                    <span className="text-sm text-white/60">{adventure ? "Aventura" : "Preparação do mestre"}</span>
                    {adventure && looksOneShot(campaign) && <RarityChip color={rarityColors.artifact}>{CAMPAIGN_FORMAT_LABELS.one_shot}</RarityChip>}
                    {!active && <RarityChip color="#9CA3AF">Arquivada</RarityChip>}
                    <div className="flex flex-wrap gap-2 sm:ml-auto">
                        <CampaignJournalButton campaignId={campaign.id} />
                        {active && !adventure && (
                            <Button asChild size="sm">
                                <Link href={campaignRoutes.table(campaign.id)}>
                                    <Swords aria-hidden /> Entrar na mesa
                                </Link>
                            </Button>
                        )}
                    </div>
                </div>
            </header>
            {paused && (
                <p role="alert" className="text-sm text-amber-300">
                    Não foi possível atualizar a campanha. Salvamento pausado até a reconexão.
                </p>
            )}
            <CampaignPreparation key={campaign.status} campaign={campaign} paused={paused} presence={presence} navigation={navigation} />
        </div>
    )
}
