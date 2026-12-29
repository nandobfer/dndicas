"use client"

import { useId, useLayoutEffect } from "react"
import { ErrorState } from "@/components/feedback/ErrorState"
import { useWindows } from "@/core/context/window-context"
import { useCampaignJournalNote, useCampaignJournalSummary } from "../../hooks/useCampaignJournal"
import { lostAccess } from "../../hooks/useCampaignWorld"
import { useCampaignJournalEntry } from "../../hooks/useJournalMentions"
import { useJournalWindows, type JournalWindowProps } from "../../hooks/useJournalWindows"
import { JournalEntryCard } from "../journal/JournalEntryCard"
import { JournalMasterProvider } from "../journal/JournalMasterProvider"
import { JournalNoteCard } from "../journal/JournalNotes"
import { JournalStateAside } from "../journal/JournalStateAside"
import { CampaignJournalNavigationProvider, useLocalCampaignJournalNavigation } from "../journal/journal-navigation"

export default function JournalItemWindow({ id, campaignId, target, minimized, onTitle, onRemoved }: JournalWindowProps) {
    // Uma leitura nova por montagem, inclusive ao restaurar. O cache da página pode ter vários minutos.
    const opening = useId()
    const { renameWindow, removeWindow } = useWindows()
    const open = useJournalWindows(campaignId)
    const navigation = useLocalCampaignJournalNavigation(target)
    const summary = useCampaignJournalSummary(campaignId, true, opening)
    const entry = useCampaignJournalEntry(campaignId, "entryId" in target ? target.entryId : "", opening)
    const note = useCampaignJournalNote(campaignId, "noteId" in target ? target.noteId : null, opening)
    const item = "entryId" in target ? entry : "noteId" in target ? note : summary
    const failed = summary.isError || item.isError
    const lost = lostAccess(summary.error) || lostAccess(item.error)
    const ready = summary.data && item.data && !failed
    const title = failed ? "Conteúdo indisponível" : ready ? entry.data?.title ?? note.data?.title ?? "Situação atual" : "Diário da campanha"
    useLayoutEffect(() => (onTitle ? onTitle(title) : renameWindow(id, title)), [id, title, onTitle, renameWindow])
    if (minimized) return null
    if (lost) return <p role="alert">Este conteúdo não está mais disponível</p>
    if (failed) return <ErrorState title="Não foi possível abrir o Diário" onRetry={() => {
        void summary.refetch()
        if (item !== summary) void item.refetch()
    }} />
    if (!ready || !summary.data) return <p role="status">Carregando…</p>
    const color = summary.data.color
    return (
        <CampaignJournalNavigationProvider value={{ ...navigation, go: open }}>
            <JournalMasterProvider summary={summary.data} onRemoved={onRemoved ?? (() => removeWindow(id))}>
                {entry.data ? <JournalEntryCard entry={entry.data} campaignId={campaignId} color={color} highlighted={false} showKind />
                    : note.data ? <JournalNoteCard note={note.data} campaignId={campaignId} color={color} />
                    : <JournalStateAside summary={summary.data} color={color} preparing />}
            </JournalMasterProvider>
        </CampaignJournalNavigationProvider>
    )
}
