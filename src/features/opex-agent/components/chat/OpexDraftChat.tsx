"use client"

import { useEffect, useRef } from "react"
import type { OpexComposeRequest } from "../../compose"
import { useOpexView } from "../../hooks/useOpexSettings"
import { useCreateOpexSession } from "../../hooks/useOpexSessions"
import { useOpexUploads } from "../../hooks/useOpexUploads"
import { DEFAULT_OPEX_AGENT_SETTINGS } from "../../schemas"
import { OpexComposer, type OpexComposerHandle } from "./OpexComposer"
import { OpexDropZone } from "./OpexDropZone"
import { OpexEmptyChat } from "./OpexEmptyChat"
import { OpexUnavailable } from "./OpexChat"

/**
 * Nova sessão ainda não criada: a primeira mensagem cria a sessão e abre a aba dela. Anexar um
 * arquivo também cria a sessão na hora (o envio precisa dela); o texto digitado vai junto para a aba.
 */
export function OpexDraftChat({ onCreated, request, onRequestTaken }: { onCreated: (sessionId: string, draftText?: string) => void; request?: OpexComposeRequest | null; onRequestTaken?: () => void }) {
    const view = useOpexView()
    const create = useCreateOpexSession()
    const uploads = useOpexUploads(null)
    const composerRef = useRef<OpexComposerHandle>(null)
    const availability = view.data?.availability
    const disabledReason = availability && !availability.available ? (availability.reason ?? "O Agente Opex não está disponível") : null
    const limits = view.data?.files ?? DEFAULT_OPEX_AGENT_SETTINGS.files

    /** Devolve ao campo sem apagar o que a pessoa já tinha escrito. */
    const restore = (text: string) => composerRef.current?.setText([composerRef.current.getText().trim(), text].filter(Boolean).join("\n\n"))
    const start = (text: string, focus?: OpexComposeRequest["focus"]) =>
        create.mutate(
            { text, focus },
            {
                // Num pedido vindo de outra parte da tela, o que estava no campo segue para a conversa nova.
                onSuccess: ({ session }) => onCreated(session.id, composerRef.current?.getText() || undefined),
                onError: () => restore(text),
            },
        )
    const taken = useRef<OpexComposeRequest | null>(null)
    useEffect(() => {
        if (!request || !view.data || taken.current === request) return
        taken.current = request
        onRequestTaken?.()
        if (disabledReason || create.isPending) restore(request.text)
        else start(request.text, request.focus)
    })
    const attach = (files: File[]) => {
        if (create.isPending) return
        const draftText = composerRef.current?.getText() ?? ""
        create.mutate({}, {
            onSuccess: ({ session }) => {
                uploads.enqueue(session.id, files, limits)
                onCreated(session.id, draftText)
            },
        })
    }

    return (
        <OpexDropZone onFiles={attach} disabled={Boolean(disabledReason)}>
            {disabledReason && <OpexUnavailable reason={disabledReason} />}
            <OpexEmptyChat onPick={(text) => start(text)} disabled={Boolean(disabledReason) || create.isPending} />
            <OpexComposer
                ref={composerRef}
                onSend={(text) => start(text)}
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
