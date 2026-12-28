"use client"

import { lazy, Suspense } from "react"
import { useWindows } from "@/core/context/window-context"
import type { CampaignJournalTarget } from "../journal/links"

const Item = lazy(() => import("../components/search/JournalItemWindow"))

export type JournalWindowProps = { campaignId: string; id: string; target: CampaignJournalTarget; minimized?: boolean }

export function JournalWindowContent(props: JournalWindowProps) {
    return <Suspense fallback={props.minimized ? null : "Carregando…"}><Item {...props} /></Suspense>
}

export function useJournalWindows(campaignId: string) {
    const { addWindow, windows, bringToFront } = useWindows()
    return (target: CampaignJournalTarget) => {
        const item = "entryId" in target ? `entry:${target.entryId}` : "noteId" in target ? `note:${target.noteId}` : "state"
        const id = `journal:${campaignId}:${item}`
        const existing = windows.find((w) => w.id === id)
        if (existing && !existing.isMinimized) return bringToFront(id)
        addWindow({
            id, title: "Diário da campanha", privateContent: true,
            content: <JournalWindowContent campaignId={campaignId} id={id} target={target} />,
        })
    }
}
