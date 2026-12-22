"use client"

import { useMemo, type MouseEvent, type ReactNode } from "react"
import Link from "next/link"
import { MarkdownLinkContext, type MarkdownLinkResolver } from "@/components/ui/opex/markdown-links"
import { announceJournalHash } from "@/features/campaign-shared/journal/use-journal-hash-target"
import { journalHref, parseJournalLink, type CampaignJournalTarget } from "../../journal/links"
import { requestOpenCampaignJournal } from "../../journal/open-journal"

/**
 * Links do diário nas respostas do Agente Opex: no lobby e na mesa abrem a janela do diário no item; nas demais telas
 * levam à página do diário. Sem a campanha da resposta, viram texto.
 */
export function ChatJournalLinks({ campaignId, children }: { campaignId: string | null; children: ReactNode }) {
    const resolver = useMemo<MarkdownLinkResolver>(
        () => ({
            render: (href, label) => {
                const link = parseJournalLink(href)
                if (!link) return null
                if (!campaignId) return <>{label}</>
                const target: CampaignJournalTarget = "noteId" in link ? link : { entryId: link.entryId, kind: link.kind ?? "reference" }
                const open = (event: MouseEvent<HTMLAnchorElement>) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return
                    if (requestOpenCampaignJournal({ campaignId, target })) event.preventDefault()
                    else announceJournalHash()
                }
                return (
                    <Link href={journalHref(campaignId, target)} onClick={open} className="text-primary underline underline-offset-2 hover:text-primary/80" data-testid="chat-journal-link">
                        {label}
                    </Link>
                )
            },
        }),
        [campaignId],
    )
    return <MarkdownLinkContext.Provider value={resolver}>{children}</MarkdownLinkContext.Provider>
}
