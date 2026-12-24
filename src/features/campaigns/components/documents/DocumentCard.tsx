"use client"

import { useState } from "react"
import { Eye, EyeOff, MonitorUp, Pencil } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { apiErrorMessage } from "@/lib/api"
import { useDocumentActions, useDocumentReveal } from "../../hooks/useCampaignDocuments"
import { lostAccess } from "../../hooks/useCampaignWorld"
import { listNames } from "../../rewards/rules"
import type { Campaign } from "../../types"
import { useEntityDetails } from "../journal/entity/entity-context"
import { WindowSkeleton } from "../window"
import { playersOf, readersOf, RevealDialog, WithdrawDialog } from "./RevealDialog"

/** Um documento da sessão no Escudo: quem lê agora e o que fazer com ele. */
export function DocumentCard({ campaign, entryId, name, editable, paused }: { campaign: Campaign; entryId: string; name: string; editable: boolean; /** Sem a mesa, não há tela para abrir. */ paused: boolean }) {
    const query = useDocumentReveal(campaign.id, entryId)
    const actions = useDocumentActions(campaign.id, entryId)
    const details = useEntityDetails()
    const [dialog, open] = useState<"reveal" | "withdraw" | null>(null)
    const { data: dto } = query
    const edit = editable && details?.edit ? () => details.edit!(entryId) : null
    const body = () => {
        if (query.isError && lostAccess(query.error)) return <p className="text-xs text-amber-200">Este documento foi excluído do Diário. Ligue outro no roteiro.</p>
        if (!dto) return query.isError ? <ErrorState size="sm" title={apiErrorMessage(query.error, "Não foi possível abrir o documento.")} onRetry={() => void query.refetch()} /> : <WindowSkeleton rows={1} className="h-10" label="Carregando o documento" />
        const { mode } = dto.visibility
        const readers = readersOf(campaign, dto)
        const everyone = mode === "party" && readers.length === playersOf(campaign).length
        return (
            <>
                <p className="text-xs text-white/70">{everyone ? "Todos leem." : readers.length ? `${listNames(readers.map((player) => player.name))} ${readers.length === 1 ? "lê" : "leem"}.` : mode === "master" ? "Só você vê." : "Liberado, mas ninguém consegue ler agora."}</p>
                {dto.blocked && <p className="text-xs text-red-300">{dto.blocked}</p>}
                {dto.pending && mode !== "master" && <p className="text-xs text-amber-200">Há texto salvo que os jogadores ainda não leem.</p>}
                {editable && (
                    <div className="flex flex-wrap gap-1.5">
                        <Button size="sm" variant={mode === "master" ? "default" : "outline"} disabled={actions.busy} aria-label={`Revelar ${dto.title}`} onClick={() => open("reveal")}>
                            <Eye aria-hidden /> {mode === "master" ? "Revelar" : "Revelar a mais gente"}
                        </Button>
                        {mode !== "master" && (
                            <>
                                <Button size="sm" variant="outline" disabled={actions.busy || paused} aria-label={`Abrir ${dto.title} na tela dos jogadores`} onClick={() => void actions.present(dto.revision, "all")}>
                                    <MonitorUp aria-hidden /> Abrir na tela
                                </Button>
                                <Button size="sm" variant="ghost" disabled={actions.busy} aria-label={`Recolher ${dto.title}`} onClick={() => open("withdraw")}>
                                    <EyeOff aria-hidden /> Recolher
                                </Button>
                            </>
                        )}
                        {edit && (
                            <Button size="sm" variant="ghost" aria-label={`Editar ${dto.title}`} onClick={edit}>
                                <Pencil aria-hidden /> Editar
                            </Button>
                        )}
                    </div>
                )}
                {dialog === "reveal" && <RevealDialog campaign={campaign} dto={dto} actions={actions} onEdit={edit} onClose={() => open(null)} />}
                {dialog === "withdraw" && <WithdrawDialog campaign={campaign} dto={dto} actions={actions} onClose={() => open(null)} />}
            </>
        )
    }
    return (
        <article aria-label={dto?.title ?? name} data-testid="document-card" className="space-y-2 rounded-xl border border-white/10 bg-zinc-950/60 p-3 text-sm">
            <h4 className="break-words font-semibold text-white">{dto?.title ?? name}</h4>
            {body()}
        </article>
    )
}
