"use client"

import { useMemo } from "react"
import { useViewAs } from "../../hooks/useViewAs"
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
    const as = useViewAs()
    // As janelas do diário mostram o que o mestre vê.
    const surface = useMemo<NetworkSurface>(() => ({ campaignId, place: "diario", windowed, members, ...(as ? {} : { openEntry: details?.openEntry, editEntry: details?.edit ?? undefined }) }), [campaignId, windowed, members, as, details])
    if (!navigation) return null
    return <NetworkView surface={surface} as={as} spot={navigation.network} go={navigation.goNetwork} />
}
