"use client"

import { useState } from "react"
import { CheckCircle2, CircleDashed, Loader2, TriangleAlert } from "lucide-react"
import { GlassCard } from "@/components/ui/glass-card"
import { Button } from "@/components/ui/opex/button"
import { ACTIVE_ANALYSIS, analysisFailures, analysisLabels, stageKindOf, stageLabels, type AnalysisStatus } from "../../analysis/constants"
import type { AnalysisStage, SessionAnalysis } from "../../analysis/types"
import type { useAnalysisCommand } from "../../hooks/useSessionAnalysis"
import { WindowBox } from "../recordings/History"

export const analysisHeadline = (a: Pick<SessionAnalysis, "status" | "published">) =>
    a.status === "none" ? "Análise não iniciada" : a.status === "published" ? `Publicada · versão ${a.published}` : analysisLabels[a.status]

function stageName(stage: AnalysisStage, all: AnalysisStage[]) {
    const kind = stageKindOf(stage.key)
    const same = all.filter((s) => stageKindOf(s.key) === kind)
    return same.length > 1 ? `${stageLabels[kind]} (${same.indexOf(stage) + 1} de ${same.length})` : stageLabels[kind]
}

function StageIcon({ stage, active }: { stage: AnalysisStage; active: boolean }) {
    if (stage.state === "done") return <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" aria-hidden />
    if (stage.state === "failed" && !stage.retrying) return <TriangleAlert className="h-4 w-4 shrink-0 text-amber-400" aria-hidden />
    return active ? <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" aria-hidden /> : <CircleDashed className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
}
export const stateText = (stage: AnalysisStage) => {
    if (stage.state === "done") return "Concluída"
    if (stage.state === "pending") return stage.code === "quota" ? `${analysisFailures.quota}${stage.next ? ` · tenta de novo em ${new Date(stage.next).toLocaleString("pt-BR")}` : ""}` : "Aguardando"
    const reason = stage.code ? analysisFailures[stage.code] : analysisFailures.internal
    return stage.retrying ? `${reason} · nova tentativa automática` : reason
}

/** Andamento por etapa, consumo e comandos do mestre. O jogador nunca vê este painel. */
export function AnalysisProgress({ analysis: a, editable, command }: { analysis: SessionAnalysis; editable: boolean; command: ReturnType<typeof useAnalysisCommand> }) {
    const [confirm, setConfirm] = useState(false)
    const stages = a.stages ?? [],
        revision = a.revision ?? 0,
        active = ACTIVE_ANALYSIS.includes(a.status as AnalysisStatus)
    // Ilustração tem comando próprio, na Galeria.
    const retryable = (s: AnalysisStage) => s.state === "failed" && !s.retrying && stageKindOf(s.key) !== "image"
    const failed = stages.filter(retryable)
    const costs = stages.flatMap((s) => (s.usage?.cost != null ? [s.usage.cost] : []))
    const idle = editable && !active
    return (
        <GlassCard className="space-y-4 p-5">
            <header className="space-y-1">
                <h2 className="font-semibold">Processamento</h2>
                <p role="status">{analysisHeadline(a)}</p>
                {a.stale && <p className="text-sm text-amber-300">As gravações ou as fontes mudaram depois desta análise. Reprocesse para atualizar.</p>}
                {a.incomplete && <p className="text-sm text-amber-300">A transcrição está incompleta ou indisponível: a análise pode não cobrir a sessão inteira.</p>}
                {a.agent && !a.agent.available && a.agent.reason && <p className="text-xs text-muted-foreground">{a.agent.reason}</p>}
            </header>
            {stages.length > 0 && (
                <ul className="space-y-2 text-sm" aria-label="Etapas da análise">
                    {stages.map((stage) => (
                        <li key={stage.key} className="flex flex-wrap items-center gap-2" data-testid={`analysis-stage-${stage.key}`} data-state={stage.state}>
                            <StageIcon stage={stage} active={active} />
                            <span>{stageName(stage, stages)}</span>
                            <span className="text-xs text-muted-foreground">{stateText(stage)}</span>
                            {stage.usage && (
                                <span className="text-xs text-muted-foreground">
                                    {stage.model} · {(stage.usage.input + stage.usage.output).toLocaleString("pt-BR")} tokens
                                </span>
                            )}
                            {idle && retryable(stage) && (
                                <Button size="sm" variant="ghost" disabled={command.pending} aria-label={`Tentar de novo: ${stageName(stage, stages)}`} onClick={() => command.send("retry", revision, { stage: stage.key })}>
                                    Tentar de novo
                                </Button>
                            )}
                        </li>
                    ))}
                </ul>
            )}
            {costs.length > 0 && <p className="text-xs text-muted-foreground">Custo registrado: US$ {costs.reduce((sum, cost) => sum + cost, 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}</p>}
            {idle && (
                <div className="flex flex-wrap gap-2">
                    {(a.status === "none" || a.status === "disabled") && (
                        <Button disabled={command.pending} onClick={() => command.send("start", revision)}>
                            Analisar sessão
                        </Button>
                    )}
                    {failed.length > 1 && (
                        <Button variant="outline" disabled={command.pending} onClick={() => command.send("retry", revision)}>
                            Tentar de novo o que falhou
                        </Button>
                    )}
                    {!["none", "disabled"].includes(a.status) && (
                        <Button variant="outline" disabled={command.pending} onClick={() => setConfirm(true)}>
                            Reprocessar
                        </Button>
                    )}
                </div>
            )}
            {confirm && (
                <WindowBox title="Reprocessar a análise desta sessão?" close={() => setConfirm(false)}>
                    <p>As etapas afetadas pelo que mudou serão refeitas, com novo consumo de IA. Suas edições, aprovações e rejeições são preservadas, e a versão publicada continua no ar.</p>
                    <Button variant="ghost" onClick={() => setConfirm(false)}>
                        Cancelar
                    </Button>
                    <Button disabled={command.pending} onClick={() => command.send("reprocess", revision, {}, () => setConfirm(false))}>
                        Confirmar reprocessamento
                    </Button>
                </WindowBox>
            )}
        </GlassCard>
    )
}
