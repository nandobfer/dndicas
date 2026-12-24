"use client"

import { useState } from "react"
import { Clock3, EyeOff } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { Skeleton } from "@/core/ui/skeleton"
import { useEntryMoments, useHideMoments } from "../../hooks/useCampaignJournal"
import type { JournalEntryDto } from "../../journal/types"
import { playOf, type PlayWhen } from "../../play/when"

export const NOW = "now"
const day = (at: number) => new Date(at).toLocaleDateString("pt-BR")
const sessionOf = ({ startedAt, when }: { startedAt: number; when?: PlayWhen }) => playOf("sessão", startedAt, when, day)

/** Lê as épocas só depois que alguém pede. `shown` é a entrada como estava; `empty`: ela não existia para quem lê. */
export function usePastEntry(campaignId: string, entry: JournalEntryDto) {
    const [session, select] = useState<string | null>(null)
    const query = useEntryMoments(campaignId, session === null ? null : entry.id)
    const chosen = query.data?.sessions.find((row) => row.id === session)
    const moment = query.data?.moments.find((row) => row.session === chosen?.moment)
    return { session, select, query, chosen, moment, shown: chosen ? (moment?.entry ?? null) : entry }
}

/** "Na sessão de… × Hoje" (DND-132). */
export function EntryMoments({ campaignId, entry, past }: { campaignId: string; entry: JournalEntryDto; past: ReturnType<typeof usePastEntry> }) {
    const { session, select, query, chosen, moment } = past
    const hide = useHideMoments(campaignId)
    const [asking, ask] = useState(false)
    if (session === null)
        return (
            <Button size="sm" variant="ghost" className="-ml-2 self-start" onClick={() => select(NOW)}>
                <Clock3 aria-hidden /> Ver como era em outra sessão
            </Button>
        )
    return (
        <div className="space-y-2 rounded-lg border border-white/10 bg-black/20 p-2 text-xs text-white/70">
            {query.isError ? (
                <p role="alert" className="flex flex-wrap items-center gap-2">
                    <span className="mr-auto">Não foi possível carregar as sessões.</span>
                    <Button size="sm" variant="ghost" onClick={() => void query.refetch()}>
                        Tentar de novo
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => select(null)}>
                        Fechar
                    </Button>
                </p>
            ) : !query.data ? (
                <Skeleton className="h-9 bg-white/[0.07]" aria-label="Carregando sessões" />
            ) : (
                <Select value={chosen ? chosen.id : NOW} onValueChange={(next) => select(next)}>
                    <SelectTrigger aria-label="Ver esta entrada em">
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        <SelectItem value={NOW}>Hoje</SelectItem>
                        {query.data.sessions.map((row) => (
                            <SelectItem key={row.id} value={row.id}>{`Na ${sessionOf(row)}`}</SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            )}
            {chosen && (
                <p role="status">
                    {!moment
                        ? "Nada estava registrado até esta sessão."
                        : moment.session === chosen.id
                          ? `Como estava ao fim da ${sessionOf(chosen)}.`
                          : `Nada mudou aqui nesta sessão: vale o que se sabia desde ${moment.when ? `a ${sessionOf(moment)}` : day(moment.startedAt)}.`}
                </p>
            )}
            {query.data?.open && (
                <Button size="sm" variant="ghost" disabled={hide.isPending} onClick={() => ask(true)}>
                    <EyeOff aria-hidden /> Ocultar épocas anteriores dos jogadores
                </Button>
            )}
            <ConfirmDialog
                open={asking}
                onOpenChange={ask}
                title="Ocultar as épocas anteriores?"
                description={`Os jogadores passam a ver “${entry.title}” só como está hoje. Você continua vendo as épocas. Não dá para desfazer.`}
                confirmLabel="Ocultar"
                variant="destructive"
                pending={hide.isPending}
                onConfirm={() => hide.mutate(entry.id, { onSettled: () => ask(false) })}
            />
        </div>
    )
}
