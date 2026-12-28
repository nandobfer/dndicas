import type { ReactNode } from "react"
import { ChecksContext, useCampaignChecks } from "../../hooks/useCampaignChecks"
import { CheckQueueContext, useCheckQueue } from "../../hooks/useCheckQueue"
import { useRoom } from "../../table/realtime/session"
import type { Campaign } from "../../types"

export function CheckProvider({ campaign, children }: { campaign: Campaign; children: ReactNode }) {
    const checks = useCampaignChecks(campaign, useRoom())
    const queue = useCheckQueue(campaign, checks)
    return (
        <ChecksContext.Provider value={checks}>
            <CheckQueueContext.Provider value={queue}>{children}</CheckQueueContext.Provider>
        </ChecksContext.Provider>
    )
}
