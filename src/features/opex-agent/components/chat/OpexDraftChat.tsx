"use client"

import { useEffect, useRef } from "react"
import type { OpexComposeRequest, OpexDraftText } from "../../compose"
import type { OpexFocusItem } from "../../focus"
import type { TimeRequest } from "@/features/campaigns/improvisation/time"
import { useOpexView } from "../../hooks/useOpexSettings"
import { useCreateOpexSession } from "../../hooks/useOpexSessions"
import { useOpexUploads } from "../../hooks/useOpexUploads"
import { DEFAULT_OPEX_AGENT_SETTINGS } from "../../schemas"
import { useOpexScope } from "../OpexScopeProvider"
import { OpexComposer, type OpexComposerHandle } from "./OpexComposer"
import { OpexDropZone } from "./OpexDropZone"
import { OpexEmptyChat } from "./OpexEmptyChat"
import { OpexUnavailable } from "./OpexChat"

/**
 * Nova sessão ainda não criada: a primeira mensagem cria a sessão e abre a aba dela. Anexar um
 * arquivo também cria a sessão na hora (o envio precisa dela); o texto digitado vai junto para a aba.
 */
export function OpexDraftChat({ onCreated, request, onRequestTaken }: { onCreated: (sessionId: string, draft?: OpexDraftText) => void; request?: OpexComposeRequest | null; onRequestTaken?: () => void }) {
    const { campaignId } = useOpexScope()
    const view = useOpexView()
    const create = useCreateOpexSession()
    const uploads = useOpexUploads(null)
    const composerRef = useRef<OpexComposerHandle>(null)
    const availability = view.data?.availability
    const disabledReason = availability && !availability.available ? (availability.reason ?? "O Agente Opex não está disponível") : null
    const limits = view.data?.files ?? DEFAULT_OPEX_AGENT_SETTINGS.files

    /** O que está no campo, se houver algo. */
    const written = () => {
        const draft = composerRef.current?.getDraft()
        return draft && Object.values(draft).some((entry) => entry.text) ? draft : undefined
    }
    const start = (text: string, focus: readonly OpexFocusItem[] = [], time?: TimeRequest) =>
        create.mutate(
            { text, focus, time },
            {
                // Num pedido vindo de outra parte da tela, o que estava no campo segue para a conversa nova.
                onSuccess: ({ session }) => onCreated(session.id, written()),
                onError: () => composerRef.current?.restore(text, campaignId ? { campaignId, focus, time } : null),
            },
        )
    const taken = useRef<OpexComposeRequest | null>(null)
    useEffect(() => {
        if (!request || !view.data || taken.current === request) return
        taken.current = request
        onRequestTaken?.()
        // Se a pessoa já trocou de campanha, o pedido espera no campo até ela voltar.
        if (disabledReason || create.isPending || request.campaignId !== campaignId) composerRef.current?.restore(request.text, request)
        else start(request.text, request.focus, request.time)
    })
    const attach = (files: File[]) => {
        if (create.isPending) return
        const draft = written()
        create.mutate({}, {
            onSuccess: ({ session }) => {
                uploads.enqueue(session.id, files, limits)
                onCreated(session.id, draft)
            },
        })
    }

    return (
        <OpexDropZone onFiles={attach} disabled={Boolean(disabledReason)}>
            {disabledReason && <OpexUnavailable reason={disabledReason} />}
            <OpexEmptyChat onPick={(text) => start(text)} disabled={Boolean(disabledReason) || create.isPending} />
            <OpexComposer
                ref={composerRef}
                onSend={start}
                attachments={{ items: [], onFiles: attach, onRetry: () => undefined, onRemove: () => undefined }}
                onStop={() => undefined}
                running={false}
                sending={create.isPending}
                stopping={false}
                disabledReason={disabledReason}
            />
        </OpexDropZone>
    )
}
