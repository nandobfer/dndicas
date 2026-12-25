"use client"

import { useCallback, useMemo, useState } from "react"
import { Eye } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { useCampaignJournalSummary } from "../../hooks/useCampaignJournal"
import { usePreparationView } from "../../hooks/usePreparationTelemetry"
import type { NetworkSpot } from "../../network/links"
import type { JournalMemberOption } from "../../journal/types"
import type { Campaign } from "../../types"
import { useEntityDetails } from "../journal/entity/entity-context"
import { JournalMasterProvider } from "../journal/JournalMasterProvider"
import { PreparationState } from "../preparation/PreparationState"
import type { PreparationNavigation } from "../preparation/preparation-navigation"
import type { NetworkSurface } from "./network-context"
import { NetworkSkeleton } from "./NetworkSkeleton"
import { NetworkView } from "./NetworkView"

const MASTER = "mestre"
const NO_MEMBERS: readonly JournalMemberOption[] = []

/** Área "Rede" da preparação: o mestre liga os registros, confere a história de cada vínculo e o que cada jogador recebe. */
export function NetworkPreparation({ campaign, navigation, active }: { campaign: Campaign; navigation: PreparationNavigation; active: boolean }) {
    const summary = useCampaignJournalSummary(campaign.id)
    usePreparationView("network", { active: active && !summary.data, ready: false, elements: 0, error: summary.error })
    if (!summary.data)
        return (
            <PreparationState
                status={summary.isError ? "error" : "loading"}
                loading={<NetworkSkeleton />}
                error={{ title: "Não foi possível carregar a rede.", description: "Verifique a conexão e tente de novo.", onRetry: () => void summary.refetch(), retrying: summary.isFetching }}
            />
        )
    return (
        <JournalMasterProvider summary={summary.data} preparing>
            <div inert={!active}>
                <MasterNetwork campaignId={campaign.id} members={summary.data.members ?? NO_MEMBERS} navigation={navigation} active={active} />
            </div>
        </JournalMasterProvider>
    )
}

function MasterNetwork({ campaignId, members, navigation, active }: { campaignId: string; members: readonly JournalMemberOption[]; navigation: PreparationNavigation; active: boolean }) {
    const { location, go, windowed } = navigation
    const { network } = location
    const details = useEntityDetails()
    const [as, setAs] = useState<string | null>(null)
    const viewed = members.find((member) => member.memberId === as)
    const player = Boolean(viewed)
    const surface = useMemo<NetworkSurface>(
        () => ({
            campaignId,
            place: "preparacao",
            windowed,
            members,
            // As janelas do diário e a linha do tempo mostram o que o mestre vê.
            ...(player ? {} : { openEntry: details?.openEntry, editEntry: details?.edit ?? undefined, onTimeline: (id: string) => go({ area: "linha-do-tempo", entity: id, item: null, fromNetwork: true }) }),
        }),
        [campaignId, windowed, members, player, details, go],
    )
    const move = useCallback((next: Partial<NetworkSpot>) => go({ network: { ...network, ...next } }), [go, network])
    return (
        <div className="space-y-3">
            {viewed && (
                <p role="status" className="flex items-center gap-2 rounded-xl border border-sky-400/25 bg-sky-500/10 px-3 py-2 text-sm text-sky-100">
                    <Eye className="size-4 shrink-0" aria-hidden /> Você vê exatamente o que {viewed.name} recebe. A edição fica desligada.
                </p>
            )}
            <NetworkView
                key={viewed?.memberId ?? MASTER}
                surface={surface}
                as={viewed?.memberId ?? null}
                spot={network}
                go={move}
                active={active}
                actions={
                    members.length > 0 && (
                        <Select
                            value={viewed ? viewed.memberId : MASTER}
                            onValueChange={(value) => {
                                setAs(value === MASTER ? null : value)
                                // Cada leitor conhece as sessões por ids próprios.
                                if (network.at) move({ at: null })
                            }}
                        >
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
                    )
                }
            />
        </div>
    )
}
