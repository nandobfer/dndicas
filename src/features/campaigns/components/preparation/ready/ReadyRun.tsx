"use client"

import { Square } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { ReadyActions } from "../../../hooks/useCampaignReady"
import { READY_LEVEL_LABELS, STEP_RESULT_LABELS, STEP_RESULTS, STEP_STATE_LABELS, type RunState, type StepResult } from "../../../ready/constants"
import type { ReadyRunDto } from "../../../ready/dto"
import { costText, plural, ProgressBar } from "../materials/materials-ui"

const TITLES: Record<RunState, string> = { running: "Preparando a sessão", waiting: "Parte da preparação espera você", done: "A preparação terminou", canceled: "Você parou a preparação" }

const COUNTS: Record<StepResult, [string, string]> = { made: ["feito", "feitos"], reused: ["reutilizado", "reutilizados"], none: ["sem resultado", "sem resultado"], skipped: ["ficou de fora", "ficaram de fora"], failed: ["falha", "falhas"] }
/** "17 reutilizados · 9 sem resultado": o que a rodada deixou, e não só que ela acabou. */
const outcome = (run: ReadyRunDto) =>
    STEP_RESULTS.flatMap((result) => {
        const count = run.steps.filter((step) => step.result === result).length
        return count ? [plural(count, COUNTS[result])] : []
    }).join(" · ")

/** O andamento da rodada, etapa por etapa. Fechar a tela não a interrompe. */
export function ReadyRun({ run, editable, actions }: { run: ReadyRunDto; editable: boolean; actions: ReadyActions }) {
    const settled = run.steps.filter((step) => step.state !== "pending" && step.state !== "sent").length
    const failed = run.steps.filter((step) => step.state === "failed").length
    const results = outcome(run)
    const live = run.state === "running" || run.state === "waiting"
    return (
        <section aria-label="Andamento da preparação" className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
                <p role="status" className="mr-auto font-semibold text-white">
                    {TITLES[run.state]}
                    {results && <span className="block text-xs font-normal text-white/70">{results}</span>}
                </p>
                <span className="text-xs text-white/60">
                    {READY_LEVEL_LABELS[run.level]}
                    {" · "}
                    {run.usd === null ? "custo sem estimativa" : `previsto ${costText(run.usd)}`}
                    {run.limitUsd !== null && ` · teto ${costText(run.limitUsd)}`}
                </span>
                {live && editable && (
                    <Button size="sm" variant="outline" disabled={actions.busy} onClick={() => void actions.cancel(run.id)}>
                        <Square aria-hidden /> Parar
                    </Button>
                )}
            </div>
            {live && run.steps.length > 0 && <ProgressBar value={Math.round((settled / run.steps.length) * 100)} label="Etapas encerradas" />}
            {run.steps.length > 0 && (
                <details open={live || failed > 0 || undefined}>
                    <summary className="cursor-pointer rounded text-xs text-white/70 outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60">
                        {live ? `${settled} de ${plural(run.steps.length, ["etapa encerrada", "etapas encerradas"])}` : `Ver ${plural(run.steps.length, ["etapa", "etapas"])}`}
                    </summary>
                    <ul aria-label="Etapas" className="space-y-1 pt-2">
                        {run.steps.map((step) => (
                            <li key={step.key} className="flex flex-wrap gap-x-2">
                                <span className="min-w-0 break-words text-white/80">{step.name}</span>
                                <span className={step.state === "failed" ? "text-red-300" : step.state === "waiting" || step.result === "none" ? "text-amber-200" : "text-white/50"}>{step.result ? STEP_RESULT_LABELS[step.result] : STEP_STATE_LABELS[step.state]}</span>
                                {step.note && <span className="w-full text-xs text-white/60">{step.note}</span>}
                            </li>
                        ))}
                    </ul>
                </details>
            )}
            {run.state === "canceled" && <p className="text-xs text-white/60">O que já estava em andamento termina na fila de cada recurso. O que ficou pronto continua pronto.</p>}
        </section>
    )
}
