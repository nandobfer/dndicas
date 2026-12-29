"use client"

import { lazy, Suspense } from "react"
import { useWindows } from "@/core/context/window-context"
import { focusDetached, windowsState } from "@/features/desktop/windows/coordinator"
import { CAMPAIGN_JOURNAL_DEFAULT_TAB, JOURNAL_ENTRY_KINDS } from "../journal/constants"
import { isJournalItemOpen, openJournalItem } from "../journal/item-windows"
import type { CampaignJournalTarget } from "../journal/links"

const Item = lazy(() => import("../components/search/JournalItemWindow"))

export type JournalWindowProps = { campaignId: string; id: string; target: CampaignJournalTarget; minimized?: boolean; /** Fora das janelas comuns do site, quem abre cuida do título e do fim. */ onTitle?: (title: string) => void; onRemoved?: () => void }

/** O item de uma janela destacada, a partir da chave salva. */
export function journalTargetOf(key: string): CampaignJournalTarget | null {
    const [, type, id, saved] = key.split(":")
    if (type === "state") return { tab: CAMPAIGN_JOURNAL_DEFAULT_TAB }
    if (type === "note") return id ? { noteId: id } : null
    const kind = JOURNAL_ENTRY_KINDS.find((known) => known === saved)
    return type === "entry" && id && kind ? { entryId: id, kind } : null
}

export function JournalWindowContent(props: JournalWindowProps) {
    return <Suspense fallback={props.minimized ? null : "Carregando…"}><Item {...props} /></Suspense>
}

export function useJournalWindows(campaignId: string) {
    const { addWindow, windows, bringToFront } = useWindows()
    /** `true` quando o item está numa janela que pode ser destacada. */
    return (target: CampaignJournalTarget): boolean => {
        const item = "entryId" in target ? `entry:${target.entryId}` : "noteId" in target ? `note:${target.noteId}` : "state"
        const id = `journal:${campaignId}:${item}`
        const key = `journal-item:${"entryId" in target ? `${item}:${target.kind}` : item}`
        if (focusDetached(key)) return true
        const existing = windows.find((w) => w.id === id)
        if (isJournalItemOpen(id) || (!existing && windowsState().context)) {
            openJournalItem({ id, campaignId, key, target })
            return true
        }
        if (existing && !existing.isMinimized) {
            bringToFront(id)
            return false
        }
        addWindow({
            id, title: "Diário da campanha", privateContent: true,
            content: <JournalWindowContent campaignId={campaignId} id={id} target={target} />,
        })
        return false
    }
}
