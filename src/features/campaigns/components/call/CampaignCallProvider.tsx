"use client"
import { createContext, useContext, useState, type ReactNode } from "react"
import { isAxiosError } from "axios"
import { useCampaign } from "../../hooks/useCampaigns"
import { useCampaignCall } from "../../hooks/useCampaignCall"
import { useTelemetry } from "@nandobfer/integracoes/telemetria/react"
import type { TelemetryOperation } from "@/features/telemetry/catalog"
import { PreparationVisitContext } from "../../hooks/usePreparationTelemetry"
import { TableOpening, TableOpeningContext } from "../../hooks/useTableTelemetry"
import { PreparationVisit } from "../../preparation/telemetry"
import { usePreferences } from "../../call/preferences"
import type { Campaign, CampaignMember } from "../../types"
import type { Peer } from "@/features/livekit/client/session"
import { CallAudio } from "./CallAudio"
import { RecordingProvider } from '../recordings/RecordingPanel'

export const CampaignQuery = createContext<ReturnType<typeof useCampaign> | null>(null)
export function CampaignScope({ id, children }: { id: string; children: ReactNode }) {
    const query = useCampaign(id),
        c = query.data
    const [opening] = useState(() => new TableOpening())
    const telemetry = useTelemetry<TelemetryOperation>()
    const [visit] = useState(() => new PreparationVisit(telemetry))
    const denied = isAxiosError(query.error) && [401, 403, 404].includes(query.error.response?.status ?? 0)
    return (
        <CampaignQuery.Provider value={query}>
            <TableOpeningContext.Provider value={opening}>
                <PreparationVisitContext.Provider value={visit}>
                    {c?.status === "active" && c.kind !== "adventure" && !denied ? (
                        <CampaignCallProvider campaign={c} key={`${c.id}:${c.me.userId}:${c.me.id}`}>
                            <RecordingProvider campaign={c}>{children}</RecordingProvider>
                        </CampaignCallProvider>
                    ) : (
                        children
                    )}
                </PreparationVisitContext.Provider>
            </TableOpeningContext.Provider>
        </CampaignQuery.Provider>
    )
}
export type Person = { peer: Peer; member: CampaignMember }
type State = ReturnType<typeof useCampaignCall> & ReturnType<typeof usePreferences> & { campaign: Campaign; people: Person[] }
export const CallContext = createContext<State | null>(null)
export function useCall() {
    const state = useContext(CallContext)
    if (!state) throw Error("Chamada fora da campanha")
    return state
}
export function CampaignCallProvider({ campaign, children }: { campaign: Campaign; children: ReactNode }) {
    const call = useCampaignCall(campaign)
    const prefs = usePreferences(`call:${campaign.id}:${campaign.me.userId}:${campaign.me.id}`)
    const people: Person[] = []
    for (const peer of call.snapshot?.peers ?? []) {
        const member = peer.local ? campaign.me : campaign.members.find((m) => m.id === call.names.get(peer.identity))
        if (member && (peer.local || member.id !== campaign.me.id) && !people.some((p) => p.member.id === member.id))
            people.push({ peer, member })
    }
    return (
        <CallContext.Provider value={{ ...call, ...prefs, campaign, people }}>
            <CallAudio people={people} prefs={prefs.prefs} silent={call.silent} />
            {children}
        </CallContext.Provider>
    )
}
