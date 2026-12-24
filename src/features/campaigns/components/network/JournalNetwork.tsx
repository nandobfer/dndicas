"use client"

import { useMemo } from "react"
import type { JournalMemberOption } from "../../journal/types"
import { useEntityDetails } from "../journal/entity/entity-context"
import { useCampaignJournalNavigation } from "../journal/journal-navigation"
import type { NetworkSurface } from "./network-context"
import { NetworkView } from "./NetworkView"

/** Aba "Rede" do diário: cada pessoa explora o que o servidor liberou para ela; o dono também edita. */
export function JournalNetwork({ campaignId, members }: { campaignId: string; members: readonly JournalMemberOption[] }) {
    const navigation = useCampaignJournalNavigation()
    const details = useEntityDetails()
    const windowed = navigation?.local ?? true
    const surface = useMemo<NetworkSurface>(() => ({ campaignId, place: "diario", windowed, members, openEntry: details?.openEntry, editEntry: details?.edit ?? undefined }), [campaignId, windowed, members, details])
    if (!navigation) return null
    return <NetworkView surface={surface} spot={navigation.network} go={navigation.goNetwork} />
}
