"use client"

import { useEffect, useRef, useState } from "react"
import { toast } from "sonner"
import { useSharedDocument } from "../../hooks/useCampaignDocuments"
import { lostAccess } from "../../hooks/useCampaignWorld"
import type { DocumentPresentation } from "../../media/schema"
import type { TableSession } from "../../table/realtime/session"
import type { Campaign } from "../../types"
import { JournalEntryCard } from "../journal/JournalEntryCard"
import { PreparationLinks } from "../preparation/world/PreparationLinks"
import { PreparationWindow } from "../table/PreparationWindow"
import { WindowError, WindowSkeleton } from "../window"

/** Na mesa do jogador, abre o documento que o mestre acabou de mostrar. O aviso traz só identificadores: o texto vem do Diário. */
export function DocumentPresenter({ campaign, room }: { campaign: Campaign; room?: TableSession | null }) {
    const [shown, show] = useState<DocumentPresentation | null>(null)
    const seen = useRef(new Set<string>())
    useEffect(() => {
        if (!room) return
        room.document = (event) => {
            if (seen.current.has(event.presentationId)) return
            seen.current.add(event.presentationId)
            show(event)
        }
        return () => {
            room.document = undefined
        }
    }, [room])
    if (!shown || room?.observing) return null
    return <DocumentWindow key={shown.presentationId} campaign={campaign} entryId={shown.entryId} close={() => show(null)} />
}

function DocumentWindow({ campaign, entryId, close }: { campaign: Campaign; entryId: string; close: () => void }) {
    const query = useSharedDocument(campaign.id, entryId)
    const lost = query.isError && lostAccess(query.error)
    const closing = useRef(close)
    useEffect(() => {
        closing.current = close
    })
    useEffect(() => {
        if (!lost) return
        closing.current()
        toast.info("O mestre recolheu o documento.")
    }, [lost])
    if (lost) return null
    return (
        <PreparationWindow title={query.data?.title ?? "Documento"} close={close}>
            {query.data ? (
                <PreparationLinks campaignId={campaign.id}>
                    <JournalEntryCard entry={query.data} campaignId={campaign.id} color={campaign.me.primaryColor} highlighted={false} />
                </PreparationLinks>
            ) : query.isError ? (
                <WindowError retry={() => void query.refetch()} busy={query.isFetching}>
                    Não foi possível abrir o documento.
                </WindowError>
            ) : (
                <WindowSkeleton label="Abrindo o documento" rows={2} className="h-24" />
            )}
        </PreparationWindow>
    )
}
