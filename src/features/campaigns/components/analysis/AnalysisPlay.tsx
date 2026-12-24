"use client"

import Link from "next/link"
import { useState } from "react"
import { Sparkles, SlidersHorizontal } from "lucide-react"
import { GlassCard } from "@/components/ui/glass-card"
import { Button } from "@/components/ui/opex/button"
import type { SessionAnalysis } from "../../analysis/types"
import { campaignRoutes } from "../../routes"
import { ClosingDialog } from "../closing/ClosingDialog"
import { dateOf } from "../closing/ClosingSources"
import { useClosingActions } from "../../hooks/useSessionClosing"
import { RegisterPlayButton } from "../closing/RegisterPlayButton"

function AnalyzeButton({ campaignId, playId }: { campaignId: string; playId: string }) {
    const actions = useClosingActions(campaignId)
    return (
        <Button size="sm" disabled={actions.isPending} onClick={() => actions.mutate({ type: "analyze", id: playId })}>
            <Sparkles aria-hidden /> Analisar esta sessão
        </Button>
    )
}

/** A partida que a análise descreve: plano usado, gravações e fontes (DND-132). Só para o mestre. */
export function AnalysisPlay({ campaignId, analysis: a, editable }: { campaignId: string; analysis: SessionAnalysis; editable: boolean }) {
    const [sources, open] = useState(false)
    const { play, recordings = [], others = [] } = a
    const last = recordings.at(-1)
    return (
        <GlassCard className="space-y-4 p-5">
            <header className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                    <h2 className="font-semibold">{play ? "Partida" : "Gravação sem partida"}</h2>
                    <p className="break-words text-sm text-muted-foreground">
                        {!play
                            ? "Registre a sessão para comparar com o roteiro e somar o que você escreveu."
                            : play.planned
                              ? [play.title, play.chapter].filter(Boolean).join(" · ")
                              : `${play.title} · não estava no plano`}
                    </p>
                    {play?.offered && <p className="text-sm text-muted-foreground">Reconstruída do histórico. A análise só começa quando você pedir.</p>}
                    {play?.open && <p className="text-sm text-amber-300">A partida ainda está em andamento. Encerre-a no Escudo para revisar a sessão inteira.</p>}
                </div>
                {play && !play.open && (
                    <div className="flex flex-wrap gap-2">
                        <Button variant="outline" size="sm" onClick={() => open(true)}>
                            <SlidersHorizontal aria-hidden /> Fontes
                        </Button>
                        {play.offered && editable && <AnalyzeButton campaignId={campaignId} playId={play.id} />}
                    </div>
                )}
                {!play && last && editable && <RegisterPlayButton campaignId={campaignId} label="Registrar como sessão" from={{ recordingId: last.id, startedAt: recordings[0]!.startedAt, endedAt: last.endedAt }} />}
            </header>
            <div className="space-y-1 text-sm">
                <h3 className="font-medium">Gravações</h3>
                {recordings.length ? (
                    <ul className="space-y-1">
                        {recordings.map((recording) => (
                            <li key={recording.id}>
                                <Link className="text-primary hover:underline" href={campaignRoutes.recording(campaignId, recording.id)}>
                                    Gravação de {dateOf(recording.startedAt)}
                                </Link>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <p className="text-muted-foreground">Nenhuma. A análise usa o que você escreveu e o que a mesa registrou.</p>
                )}
            </div>
            {others.length > 0 && (
                <div className="space-y-1 text-sm">
                    <h3 className="font-medium">Outras análises desta partida</h3>
                    <p className="text-xs text-muted-foreground">Feitas antes de as gravações serem reunidas. Revise só uma delas para não repetir acontecimentos.</p>
                    <ul className="space-y-1">
                        {others.map((other) => (
                            <li key={other.recordingId}>
                                <Link className="text-primary hover:underline" href={campaignRoutes.analysis(campaignId, other.recordingId)}>
                                    Análise de {dateOf(other.startedAt)}
                                </Link>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {sources && play && <ClosingDialog campaignId={campaignId} playId={play.id} onClose={() => open(false)} />}
        </GlassCard>
    )
}
