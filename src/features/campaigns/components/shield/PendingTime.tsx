"use client"

import { useCallback, useEffect, useState } from "react"
import { AlertTriangle, Loader2, MessageSquare, Pencil, RefreshCw, X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { OpexScopeProvider } from "@/features/opex-agent/components/OpexScopeProvider"
import { useOpexSessions } from "@/features/opex-agent/hooks/useOpexSessions"
import { useOpexView } from "@/features/opex-agent/hooks/useOpexSettings"
import { requestOpenOpexSession } from "@/features/opex-agent/open-session"
import { useRequestImprovisations, useSceneImprovisations } from "../../hooks/useImprovisations"
import { askTime } from "../../improvisation/ask"
import { clearTimeRequest, type PendingTimeRequest } from "../../improvisation/requests"
import { TIME_ACTION_LABELS } from "../../improvisation/time"
import { timeText } from "../../session-prep/timing"

/** Quanto esperar o chat receber o pedido antes de dizer que ele não saiu. */
const SENDING = 4_000
/** De quanto em quanto tempo conferir a resposta no servidor: o aviso de que ela terminou pode não chegar. */
const CHECKING = 5_000
/** Já parada, só para não ficar com uma situação antiga. */
const SETTLED = 30_000
const busy = (status: string | undefined) => status === "running" || status === "awaiting_confirmation"

interface Props {
    campaignId: string
    row: PendingTimeRequest
    onEdit: (row: PendingTimeRequest) => void
}
/** O pedido de tempo até as opções existirem. Se o agente falhar, cair ou estiver desligado, nada precisa ser escrito de novo. */
export function PendingTime(props: Props) {
    return (
        <OpexScopeProvider>
            <Pending key={props.row.request.requestId} {...props} />
        </OpexScopeProvider>
    )
}

function Pending({ campaignId, row, onEdit }: Props) {
    const { request, chat } = row
    const { requestId } = request
    const { data: view } = useOpexView()
    const sessions = useOpexSessions(true, (list) => (!chat ? false : busy(list?.find((item) => item.id === chat)?.status) ? CHECKING : SETTLED))
    const [late, setLate] = useState(false)
    useEffect(() => {
        if (chat || late) return
        const timer = setTimeout(() => setLate(true), SENDING)
        return () => clearTimeout(timer)
    }, [chat, late])

    const session = chat ? sessions.data?.find((item) => item.id === chat) : undefined
    // Sem conseguir conferir, não dá para dizer que ele ainda trabalha: a última situação conhecida pode ser antiga.
    const lost = Boolean(chat) && sessions.isError
    const working = Boolean(chat) && !lost && (sessions.isLoading || busy(session?.status))
    // Lido de novo a cada resposta que termina: o rascunho pode ter ficado pronto sem o aviso chegar.
    const found = useRequestImprovisations(campaignId, requestId, `${chat ?? "-"}:${session?.status ?? "-"}:${session?.lastMessageAt ?? "-"}`)
    const ready = Boolean(found.data?.items.length)
    // O aviso que atualiza a lista da cena também pode não ter chegado: o pedido só sai depois de ela ser lida com as opções.
    const list = useSceneImprovisations(campaignId, row.sceneId, request.place?.sessionId ?? null)
    const { refetch, isFetched } = list
    const reveal = useCallback(async () => {
        if (!(await refetch()).isError) clearTimeRequest(campaignId, requestId)
    }, [refetch, campaignId, requestId])
    useEffect(() => {
        // Uma primeira leitura ainda em curso pode ter saído antes das opções: só a seguinte vale.
        if (ready && isFetched) void reveal()
    }, [ready, isFetched, reveal])

    const off = view && !view.availability.available ? (view.availability.reason ?? "O Agente Opex não está disponível agora.") : null
    const waiting = chat ? working || (found.isFetching && !lost) : !late && !off
    const confirm = !lost && session?.status === "awaiting_confirmation"
    const name = TIME_ACTION_LABELS[request.action]
    const again = () => {
        setLate(false)
        askTime(campaignId, row)
    }
    const title = (
        <p className="text-sm font-semibold text-white">
            {name}
            <span className="font-normal text-white/60"> · {request.minutes === null ? "no que resta" : timeText(request.minutes)}</span>
        </p>
    )
    if (ready) {
        const failed = list.isError && !list.isFetching
        return (
            <div role="group" aria-label={`Pedido: ${name}`} className="space-y-2 rounded-2xl border border-white/10 bg-white/5 p-3">
                {title}
                <p role="status" className="flex items-start gap-1.5 text-xs text-white/75">
                    {failed ? <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-200" aria-hidden /> : <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />}
                    <span className="min-w-0 break-words">{failed ? "As opções estão prontas, mas não foi possível carregá-las." : "As opções estão prontas. Carregando."}</span>
                </p>
                {failed && (
                    <Button size="sm" className="pointer-coarse:min-h-11" onClick={() => void reveal()}>
                        <RefreshCw aria-hidden /> Mostrar opções
                    </Button>
                )}
            </div>
        )
    }
    return (
        <div role="group" aria-label={`Pedido: ${name}`} className="space-y-2 rounded-2xl border border-white/10 bg-white/5 p-3">
            {title}
            <p role="status" className="flex items-start gap-1.5 text-xs text-white/75">
                {waiting && !confirm ? <Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden /> : <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-amber-200" aria-hidden />}
                <span className="min-w-0 break-words">
                    {confirm ? "O Agente Opex espera a sua confirmação no chat." : waiting ? (chat ? "Preparando as opções. Você pode seguir com a cena." : "Enviando ao Agente Opex.") : `${off ?? (lost ? "Não foi possível conferir a resposta do Agente Opex." : chat ? "O Agente Opex parou sem guardar nenhuma opção." : "O Agente Opex ainda não recebeu este pedido.")} Nada mudou na partida, e o pedido continua aqui.`}
                </span>
            </p>
            {(chat || !waiting) && (
                <div className="flex flex-wrap gap-1.5">
                    {!confirm && !waiting && (
                        <>
                            <Button size="sm" className="pointer-coarse:min-h-11" onClick={again}>
                                <RefreshCw aria-hidden /> Pedir de novo
                            </Button>
                            <Button size="sm" variant="outline" className="pointer-coarse:min-h-11" onClick={() => onEdit(row)}>
                                <Pencil aria-hidden /> Editar pedido
                            </Button>
                        </>
                    )}
                    {chat && session && (
                        <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" onClick={() => requestOpenOpexSession(chat)}>
                            <MessageSquare aria-hidden /> Abrir conversa
                        </Button>
                    )}
                    <Button size="sm" variant="ghost" className="pointer-coarse:min-h-11" onClick={() => clearTimeRequest(campaignId, requestId)}>
                        <X aria-hidden /> Desistir
                    </Button>
                </div>
            )}
        </div>
    )
}
