"use client"
import Link from "next/link"
import { useSearchParams } from "next/navigation"
import { useContext, useState } from "react"
import { GlassCard } from "@/components/ui/glass-card"
import { Button } from "@/components/ui/opex/button"
import { CampaignQuery } from "../call/CampaignCallProvider"
import type { Campaign } from "../../types"
import { campaignRoutes } from "../../routes"
import { clock, labels, media, type Detail } from "../../recordings/types"
import { useRecordings, useCommand } from "../../hooks/useRecordings"
import { WindowBox } from "./History"
import { RecordingPanel } from "./RecordingPanel"
import { Player, type PlayRequest } from "./Player"
import { Transcript } from "./Transcript"
import { SessionAnalysisCard } from "../analysis/AnalysisPage"
import { CampaignJournalWindow } from "../journal/JournalWindow"
import type { JournalEntryEditorStart } from "../journal/JournalEntryEditor"

/** Mestre: abre o diário com um acontecimento novo citando esta sessão no instante atual do player (DND-102). */
function DocumentInJournal({ campaignId, recordingId, at }: { campaignId: string; recordingId: string; at: number }) {
    const [start, setStart] = useState<JournalEntryEditorStart | null>(null)
    return (
        <>
            <Button variant="outline" onClick={() => setStart({ kind: "event", prefill: { sources: [{ kind: "recording", recordingId, at: at > 0 ? Math.round(at) : null, lineId: null }] } })}>
                Documentar no diário
            </Button>
            <CampaignJournalWindow campaignId={campaignId} open={Boolean(start)} onOpenChange={(open) => !open && setStart(null)} start={start} />
        </>
    )
}
export function SessionPage({ rid }: { rid: string }) {
    const q = useContext(CampaignQuery)
    if (!q?.data || q.isError) return <p>{q?.isLoading ? "Carregando…" : "Campanha indisponível."}</p>
    return <Session c={q.data} rid={rid} key={rid + q.data.me.id} />
}
function Session({ c, rid }: { c: Campaign; rid: string }) {
    // `?at=` (ms): trecho citado no diário da campanha (DND-102); posiciona o player nesse horário.
    const initialAt = Number(useSearchParams()?.get("at"))
    const q = useRecordings<Detail>(c, "/" + encodeURIComponent(rid)),
        r = q.data?.value,
        { pending, send } = useCommand(c),
        [confirm, set] = useState(false),
        [request, ask] = useState<PlayRequest | undefined>(() => (Number.isFinite(initialAt) && initialAt > 0 ? { at: initialAt, nonce: 0 } : undefined)),
        [time, tick] = useState(0)
    const back = (
        <Link className="text-primary" href={campaignRoutes.detail(c.id)}>
            ← Voltar à campanha
        </Link>
    )
    if (!r || q.isError)
        return (
            <>
                {back}
                <p>{q.isLoading ? "Carregando sessão…" : "Sessão indisponível. Confira seu acesso."}</p>
            </>
        )
    const shared = r.visibility === "campaign",
        available = r.audioStatus === "available"
    return (
        <main className="space-y-5">
            {back} <RecordingPanel compact />
            <GlassCard className="space-y-3 p-5">
                <h1 className="text-xl font-bold">Sessão de {new Date(r.startedAt).toLocaleString("pt-BR")}</h1>
                <p>
                    Até {new Date(r.endedAt).toLocaleTimeString("pt-BR")} · {clock(r.duration)} gravados · {r.count} participantes ·{" "}
                    {labels[r.status]}
                </p>
                {r.owner && (
                    <div className="flex flex-wrap items-center gap-3">
                        {shared ? "Compartilhada" : "Privada"}
                        {(shared || c.status === "active") && (
                            <Button
                                disabled={pending}
                                variant="outline"
                                onClick={() =>
                                    send("/" + rid + "/visibility", r.revision, {
                                        visibility: shared ? "owner" : "campaign",
                                    })
                                }
                            >
                                {shared ? "Tornar privada" : "Compartilhar com a campanha"}
                            </Button>
                        )}
                        {c.status === "active" && c.me.role === "owner" && <DocumentInJournal campaignId={c.id} recordingId={rid} at={time} />}
                    </div>
                )}
            </GlassCard>
            <GlassCard className="space-y-4 p-5">
                <h2 className="font-semibold">{media[r.audioStatus]}</h2>
                {r.uncertainGap && <p>Lacuna indeterminada: não foi possível confirmar se um trecho de áudio pertence a esta sessão.</p>}
                {r.audioStatus === "pending" && <p>A recuperação é automática. Você já pode iniciar outra gravação.</p>}
                <Player r={r} campaign={c.id} request={request} onTime={tick} />
                {available && <p>Disponível até {new Date(r.expiresAt).toLocaleString("pt-BR")}</p>}
                {r.owner && (available || r.audioStatus === "pending") && (
                    <Button variant="outline" onClick={() => set(true)}>
                        Excluir áudio
                    </Button>
                )}
                {confirm && (
                    <WindowBox title="Excluir o áudio desta sessão?" close={() => set(false)}>
                        <p>Esta ação é permanente. A sessão, os participantes, os marcadores e a documentação serão preservados.</p>
                        <Button variant="ghost" onClick={() => set(false)}>
                            Cancelar
                        </Button>
                        <Button disabled={pending} onClick={() => send("/" + rid + "/audio", r.revision, {}, () => set(false))}>
                            Confirmar exclusão
                        </Button>
                    </WindowBox>
                )}
            </GlassCard>
            <SessionAnalysisCard c={c} rid={rid} />
            <Transcript c={c} r={r} time={time} onPlay={ask} />
        </main>
    )
}
