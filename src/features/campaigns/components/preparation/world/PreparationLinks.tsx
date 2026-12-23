"use client"

import { useMemo, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { journalHref, type CampaignJournalTarget } from "../../../journal/links"
import { requestOpenCampaignJournal } from "../../../journal/open-journal"
import { isWorldKind } from "../../../world/constants"
import { requestOpenPreparation } from "../../../world/open-preparation"
import { CampaignJournalNavigationProvider, useLocalCampaignJournalNavigation, type CampaignJournalNavigation } from "../../journal/journal-navigation"
import { usePreparationNavigation } from "../preparation-navigation"

/**
 * Dentro da central, os links do diário (relações, citações no texto, missões ativas) abrem o registro na própria central;
 * o que só existe no diário (capítulos, notas, galeria) abre na janela dele, sem tirar o mestre da mesa. Fora da central, como
 * no Escudo do Mestre, o registro é pedido à janela da preparação.
 */
export function PreparationLinks({ campaignId, children }: { campaignId: string; children: ReactNode }) {
    const router = useRouter()
    const journal = useLocalCampaignJournalNavigation()
    const preparation = usePreparationNavigation()
    const value = useMemo<CampaignJournalNavigation>(
        () => ({
            ...journal,
            go: (target: CampaignJournalTarget) => {
                const record = "entryId" in target && isWorldKind(target.kind) ? target.entryId : null
                if (record && preparation) preparation.go({ area: "mundo", record })
                else if (record && requestOpenPreparation({ campaignId, recordId: record })) return
                else if (!requestOpenCampaignJournal({ campaignId, target })) router.push(journalHref(campaignId, target))
            },
        }),
        [campaignId, journal, preparation, router],
    )
    return <CampaignJournalNavigationProvider value={value}>{children}</CampaignJournalNavigationProvider>
}
