"use client"

import { useCallback, useState } from "react"
import { MapPinned } from "lucide-react"
import { useCampaignJournalSummary } from "../../hooks/useCampaignJournal"
import { useAtlasAssembly } from "../../hooks/useAtlasAssembly"
import { usePreparationView } from "../../hooks/usePreparationTelemetry"
import { ViewAsContext } from "../../hooks/useViewAs"
import { formatPlace } from "../../materials/references"
import type { Campaign } from "../../types"
import { JournalMasterProvider } from "../journal/JournalMasterProvider"
import { ViewAsNotice, ViewAsSelect } from "../journal/ViewAsBar"
import { PreparationState } from "../preparation/PreparationState"
import { PreparationToolbar } from "../preparation/PreparationToolbar"
import type { PreparationNavigation } from "../preparation/preparation-navigation"
import { AssembleButton, AssemblyDialog, AssemblyStatus } from "./AtlasAssembly"
import { AtlasSkeleton } from "./AtlasSkeleton"
import { AtlasView, type AtlasSpot } from "./AtlasView"

/** Área "Atlas" da preparação: o mestre organiza os lugares, desenha, liga cenas e confere o que cada jogador recebe. */
export function AtlasPreparation({ campaign, navigation, active }: { campaign: Campaign; navigation: PreparationNavigation; active: boolean }) {
    const summary = useCampaignJournalSummary(campaign.id)
    usePreparationView("atlas", { active: active && !summary.data, ready: false, elements: 0, error: summary.error })
    const assembly = useAtlasAssembly(campaign.id)
    const [assembling, assemble] = useState(false)
    const { location, go } = navigation
    const [as, setAs] = useState<string | null>(null)
    const move = useCallback((next: Partial<AtlasSpot>) => go(next), [go])
    if (!summary.data)
        return (
            <PreparationState
                status={summary.isError ? "error" : "loading"}
                loading={<AtlasSkeleton />}
                error={{ title: "Não foi possível carregar o atlas.", description: "Verifique a conexão e tente de novo.", onRetry: () => void summary.refetch(), retrying: summary.isFetching }}
            />
        )
    const members = summary.data.members ?? []
    const viewable = members.filter((member) => !member.blocked)
    const viewed = viewable.find((member) => member.memberId === as)
    return (
        // Os tooltips e as janelas abertas a partir do atlas também são os do jogador.
        <ViewAsContext.Provider value={viewed?.memberId ?? null}>
        <JournalMasterProvider summary={viewed ? { ...summary.data, canEdit: false } : summary.data} preparing>
            <div className="space-y-3" inert={!active}>
                <PreparationToolbar
                    icon={MapPinned}
                    title="Atlas da campanha"
                    actions={
                        <>
                            {!viewed && <AssembleButton assembly={assembly} onStart={() => assemble(true)} />}
                            <ViewAsSelect members={viewable} value={viewed?.memberId ?? null} onChange={setAs} />
                        </>
                    }
                />
                {viewed && <ViewAsNotice name={viewed.name} />}
                {!viewed && <AssemblyStatus assembly={assembly} onStart={() => assemble(true)} />}
                <AtlasView key={viewed?.memberId ?? "master"} campaignId={campaign.id} as={viewed?.memberId ?? null} location={location} onGo={move} journey={location.mark?.startsWith("journey:") ? location.mark.slice(8) : null} editor={{ campaign, members, active, onMaps: () => go({ area: "mapas" }), assembly, onAssemble: () => assemble(true), onSource: ({ materialId, version, page }) => go({ area: "materiais", material: materialId, version, place: formatPlace({ part: page }), fromProposal: false }) }} />
                {assembling && <AssemblyDialog campaignId={campaign.id} assembly={assembly} onClose={() => assemble(false)} />}
            </div>
        </JournalMasterProvider>
        </ViewAsContext.Provider>
    )
}
