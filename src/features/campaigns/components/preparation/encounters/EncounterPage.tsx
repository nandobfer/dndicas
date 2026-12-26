"use client"

import { useState } from "react"
import { ArrowLeft, DoorOpen, Gauge, Map as MapIcon, ScrollText, Swords } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { apiErrorMessage } from "@/lib/api"
import { OUTCOME_LABELS } from "../../../encounters/constants"
import { stageOf } from "../../../encounters/lineup"
import { startBlocker } from "../../../encounters/view"
import { useCampaignEncounter, useEncounterActions } from "../../../hooks/useCampaignEncounters"
import { useExitDrafts } from "../../../hooks/useExitDrafts"
import type { Campaign } from "../../../types"
import { StartEncounter } from "../../shield/StartEncounterDialog"
import { WindowTabs } from "../../window"
import type { PreparationNavigation } from "../preparation-navigation"
import { PreparationToolbar } from "../PreparationToolbar"
import { AlternativesPanel } from "./AlternativesPanel"
import { ConductPanel } from "./ConductPanel"
import { DifficultyPanel } from "./DifficultyPanel"
import { EncounterMap } from "./EncounterMap"
import { EncounterSkeleton } from "./EncounterSkeleton"

type Tab = "dificuldade" | "mapa" | "conducao" | "saidas"

/** Um encontro do roteiro pronto para jogar (DND-137): dificuldade, posições, condução, saídas e o início, com ou sem o Escudo aberto. */
export function EncounterPage({ campaign, navigation, sessionId, blockId }: { campaign: Campaign; navigation: PreparationNavigation; sessionId: string; blockId: string }) {
    const query = useCampaignEncounter(campaign.id, sessionId, blockId)
    const actions = useEncounterActions(campaign.id, sessionId, blockId)
    const [tab, select] = useState<Tab>("dificuldade")
    const { data: dto } = query
    // Aqui, e não na aba: trocar de aba não perde o que ficou sem gravar.
    const drafts = useExitDrafts(dto?.alternatives ?? [])
    const leave = () => navigation.go({ encounter: null })
    const back = (
        <Button size="sm" variant="ghost" onClick={leave}>
            <ArrowLeft aria-hidden /> {navigation.location.part ? "Voltar aos encontros" : "Voltar ao roteiro"}
        </Button>
    )
    if (query.isError && !dto)
        return (
            <div className="space-y-4">
                {back}
                <ErrorState card title="Não foi possível abrir o encontro." description={apiErrorMessage(query.error, "Tente de novo.")} onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
            </div>
        )
    if (!dto) return <EncounterSkeleton />
    const stage = stageOf(dto)
    const panel = { dto, actions, editable: dto.canEdit }
    return (
        <div className="space-y-4">
            {back}
            <PreparationToolbar
                icon={Swords}
                title={dto.script.title || "Encontro"}
                refreshing={query.isFetching || actions.busy}
                filters={
                    <>
                        {dto.place && <span className="text-xs text-white/60">Cena “{dto.place.title}”</span>}
                        {stage === "running" && <span className="rounded-full border border-primary/50 px-2.5 py-0.5 text-xs text-white">Em jogo</span>}
                        {stage === "resolved" && <span className="rounded-full border border-white/20 px-2.5 py-0.5 text-xs text-white/70">Resolvido: {OUTCOME_LABELS[dto.outcome!.kind]}</span>}
                    </>
                }
                actions={stage === "ready" && <StartEncounter dto={dto} actions={actions} />}
            />
            {stage === "ready" && <p className="text-sm text-white/60">{startBlocker(dto) ?? "Tudo pronto para iniciar aqui ou no Escudo. Reforços, ocultos e desfecho ficam no Escudo."}</p>}
            <WindowTabs<Tab>
                label="Partes do encontro"
                active={tab}
                onSelect={select}
                tabs={[
                    { id: "dificuldade", label: "Dificuldade", Icon: Gauge, content: <DifficultyPanel {...panel} openCast={() => navigation.go({ encounter: null, cast: true })} /> },
                    { id: "mapa", label: "Mapa", Icon: MapIcon, badge: dto.issues.length, content: <EncounterMap {...panel} running={stage === "running"} /> },
                    { id: "conducao", label: "Condução", Icon: ScrollText, content: <ConductPanel {...panel} openScript={leave} /> },
                    { id: "saidas", label: "Duração e saídas", Icon: DoorOpen, content: <AlternativesPanel {...panel} drafts={drafts} /> },
                ]}
            />
        </div>
    )
}
