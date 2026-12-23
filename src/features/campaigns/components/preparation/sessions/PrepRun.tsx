"use client"

import { AlertTriangle, Check, Loader2, RotateCcw, Square } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import type { SessionPrepActions } from "../../../hooks/useCampaignSessionPrep"
import { PREP_STAGE_LABELS, PREP_STAGES } from "../../../session-prep/constants"
import type { PrepRunDto } from "../../../session-prep/dto"
import { prepNotice } from "../../../session-prep/view"
import { costText, ProgressBar } from "../materials/materials-ui"

/** Gasto por etapa da rodada. O que foi reaproveitado não é cobrado e não aparece. */
export function PrepCosts({ run: { round, cost } }: { run: PrepRunDto }) {
    if (!cost.calls) return null
    const paid = PREP_STAGES.flatMap((stage) => (round.stages[stage] ? [{ stage, usd: round.stages[stage].usd }] : []))
    const total = [`Gasto nesta sessão: ${costText(cost.usd)}`, round.calls > 0 && cost.calls > round.calls && `última rodada: ${costText(round.usd)}`].filter(Boolean).join(" · ")
    if (!paid.length) return <p className="text-xs text-white/60">{total}</p>
    return (
        <details className="text-xs text-white/60">
            <summary className="cursor-pointer rounded outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60">{total}</summary>
            <ul aria-label="Gasto por etapa nesta rodada" className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                {paid.map(({ stage, usd }) => (
                    <li key={stage}>
                        {PREP_STAGE_LABELS[stage]}: {costText(usd)}
                    </li>
                ))}
            </ul>
        </details>
    )
}

interface Props {
    run: PrepRunDto
    title: string
    /** Nome das outras sessões do lote. */
    nameOf: (id: string) => string | undefined
    editable: boolean
    available: boolean
    actions: SessionPrepActions
}

/** O andamento de uma preparação ou o que deu errado, com o que fazer em cada caso. Cada sessão anda, para e recomeça sozinha. */
export function PrepRun({ run, title, nameOf, editable, available, actions }: Props) {
    const notice = prepNotice(run)
    if (!notice) return null
    const named = (ids: readonly string[]) => ids.map((id) => `“${nameOf(id) ?? "sessão removida"}”`).join(", ")
    const alone = run.alone.length > 0 && <p className="text-xs text-amber-100">Seguiu sem o que {named(run.alone)} traria: a preparação de lá parou ou falhou.</p>
    if (notice === "ready") return alone || null
    if (notice === "stopped") {
        const canceled = run.state === "canceled"
        const again = canceled ? "Continuar" : "Tentar de novo"
        return (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-amber-100">
                <AlertTriangle className="size-5 shrink-0" aria-hidden />
                <p className="min-w-0 flex-1 basis-56">{canceled ? "Você parou a preparação. O que a IA já respondeu está guardado." : run.failure}</p>
                {editable && (
                    <Button size="sm" disabled={actions.busy || !available} aria-label={`${again}: ${title}`} onClick={() => void actions.retry(run.sessionId, run.revision)}>
                        <RotateCcw aria-hidden /> {again}
                    </Button>
                )}
            </div>
        )
    }
    const { stage, done, total } = run.progress
    const rewriting = run.rewriting && (run.rewriting.type === "scene" ? "Refazendo uma cena" : "Reescrevendo um trecho")
    const step = stage === "scene" && total > 1 ? `Cena ${Math.min(done + 1, total)} de ${total}` : [PREP_STAGE_LABELS[stage], total > 1 && `${Math.min(done + 1, total)} de ${total}`].filter(Boolean).join(" · ")
    return (
        <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
                <Loader2 className="size-5 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
                <div className="min-w-0 flex-1 basis-56">
                    <p role="status" className="text-sm text-white/80">
                        {run.waiting.length ? `Esperando ${named(run.waiting)}` : (rewriting ?? step)}
                    </p>
                    {alone}
                </div>
                {editable && (
                    <Button size="sm" variant="outline" disabled={actions.busy} aria-label={`Parar: ${title}`} onClick={() => void actions.cancel(run.sessionId, run.revision)}>
                        <Square aria-hidden /> Parar
                    </Button>
                )}
            </div>
            {/* Cada etapa vale um pedaço igual: a barra mostra a sessão inteira, não só a etapa. */}
            {!rewriting && <ProgressBar value={Math.round(((PREP_STAGES.indexOf(stage) + (total ? done / total : 0)) / PREP_STAGES.length) * 100)} label={`Preparo de ${title}`} />}
        </div>
    )
}

export function PreparedMark() {
    return (
        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-medium text-emerald-100">
            <Check className="size-3" aria-hidden /> Roteiro pronto
        </span>
    )
}
