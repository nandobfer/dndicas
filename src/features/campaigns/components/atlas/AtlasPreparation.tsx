"use client"

import { useCallback, useState } from "react"
import { Eye, MapPinned } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { useCampaignJournalSummary } from "../../hooks/useCampaignJournal"
import { useAtlasAssembly } from "../../hooks/useAtlasAssembly"
import { formatPlace } from "../../materials/references"
import type { Campaign } from "../../types"
import { JournalMasterProvider } from "../journal/JournalMasterProvider"
import { PreparationState } from "../preparation/PreparationState"
import { PreparationToolbar } from "../preparation/PreparationToolbar"
import type { PreparationNavigation } from "../preparation/preparation-navigation"
import { AssembleButton, AssemblyDialog, AssemblyStatus } from "./AtlasAssembly"
import { AtlasSkeleton } from "./AtlasSkeleton"
import { AtlasView, type AtlasSpot } from "./AtlasView"

const MASTER = "mestre"

/** Área "Atlas" da preparação: o mestre organiza os lugares, desenha, liga cenas e confere o que cada jogador recebe. */
export function AtlasPreparation({ campaign, navigation, active }: { campaign: Campaign; navigation: PreparationNavigation; active: boolean }) {
    const summary = useCampaignJournalSummary(campaign.id)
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
    const viewed = members.find((member) => member.memberId === as)
    return (
        <JournalMasterProvider summary={summary.data} preparing>
            <div className="space-y-3" inert={!active}>
                <PreparationToolbar
                    icon={MapPinned}
                    title="Atlas da campanha"
                    actions={
                        <>
                            {!viewed && <AssembleButton assembly={assembly} onStart={() => assemble(true)} />}
                            {members.length > 0 && (
                                <Select value={viewed ? viewed.memberId : MASTER} onValueChange={(value) => setAs(value === MASTER ? null : value)}>
                                    <SelectTrigger className="h-9 w-52" aria-label="Ver como">
                                        <SelectValue />
                                    </SelectTrigger>
                                    <SelectContent>
                                        <SelectItem value={MASTER}>Ver como mestre</SelectItem>
                                        {members.map((member) => (
                                            <SelectItem key={member.memberId} value={member.memberId}>
                                                Ver como {member.name}
                                            </SelectItem>
                                        ))}
                                    </SelectContent>
                                </Select>
                            )}
                        </>
                    }
                />
                {viewed && (
                    <p role="status" className="flex items-center gap-2 rounded-xl border border-sky-400/25 bg-sky-500/10 px-3 py-2 text-sm text-sky-100">
                        <Eye className="size-4 shrink-0" aria-hidden /> Você vê exatamente o que {viewed.name} recebe. A edição fica desligada.
                    </p>
                )}
                {!viewed && <AssemblyStatus assembly={assembly} onStart={() => assemble(true)} />}
                <AtlasView key={viewed?.memberId ?? MASTER} campaignId={campaign.id} as={viewed?.memberId ?? null} location={location} onGo={move} editor={{ campaign, members, onMaps: () => go({ area: "mapas" }), assembly, onAssemble: () => assemble(true), onSource: ({ materialId, version, page }) => go({ area: "materiais", material: materialId, version, place: formatPlace({ part: page }), fromProposal: false }) }} />
                {assembling && <AssemblyDialog campaignId={campaign.id} assembly={assembly} onClose={() => assemble(false)} />}
            </div>
        </JournalMasterProvider>
    )
}
