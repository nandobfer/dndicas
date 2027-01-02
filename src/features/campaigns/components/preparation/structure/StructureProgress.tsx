"use client"

import { AlertTriangle, Check, Loader2, RotateCcw, Square } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import type { StructureActions } from "../../../hooks/useCampaignStructure"
import { STRUCTURE_STAGE_LABELS, STRUCTURE_STAGES, type StructureStage } from "../../../structure/constants"
import type { StructureRunDto } from "../../../structure/dto"
import { costText, ProgressBar } from "../materials/materials-ui"

/** O gasto de agora separado do que a campanha já tinha gasto em rodadas anteriores. */
const spent = ({ cost, round }: StructureRunDto) => (cost.calls ? `Gasto nesta rodada: ${costText(round.usd)}.${cost.calls > round.calls ? ` Na campanha toda: ${costText(cost.usd)}.` : ""}` : null)

/** Quanto custou cada etapa da rodada. O que foi reaproveitado não é cobrado e não aparece. */
export function StageCosts({ run }: { run: StructureRunDto }) {
    const paid = STRUCTURE_STAGES.flatMap((stage) => (run.round.stages[stage] ? [{ stage, usd: run.round.stages[stage].usd }] : []))
    if (!paid.length) return null
    return (
        <ul aria-label="Gasto por etapa nesta rodada" className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-white/60">
            {paid.map(({ stage, usd }) => (
                <li key={stage}>
                    {STRUCTURE_STAGE_LABELS[stage]}: {costText(usd)}
                </li>
            ))}
        </ul>
    )
}

/** Etapas que só existem quando os materiais não cabem num pedido, ou quando falta alguém na proposta. */
const SPLIT_STAGES: ReadonlySet<StructureStage> = new Set(["survey", "unify", "cover"])

/** O que a IA está fazendo agora. Dá para sair e voltar. */
export function StructureProgress({ run, title, editable, actions }: { run: StructureRunDto; title: string | null; editable: boolean; actions: StructureActions }) {
    const { stage, done, total } = run.progress
    // Um item refeito sozinho não passa pelas outras etapas.
    const stages = run.redoing || !run.config.materials.length ? [] : STRUCTURE_STAGES.filter((step) => !SPLIT_STAGES.has(step) || step === stage || run.round.stages[step])
    const label = run.redoing ? `Refazendo ${title ? `“${title}”` : "o item"}` : STRUCTURE_STAGE_LABELS[stage]
    return (
        <section aria-label="Andamento da estruturação" className="space-y-3 rounded-2xl border border-primary/40 bg-primary/10 p-4" data-testid="structure-progress">
            <div className="flex flex-wrap items-center gap-3">
                <Loader2 className="size-5 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
                <div className="min-w-0 flex-1 basis-56">
                    <p role="status" className="font-medium text-white">
                        {label}
                        {total > 1 && <span className="font-normal text-white/65"> · {Math.min(done + 1, total)} de {total}</span>}
                    </p>
                    <p className="text-xs text-white/60">{["Você pode sair desta tela: o trabalho continua.", spent(run)].filter(Boolean).join(" ")}</p>
                </div>
                {editable && (
                    <Button size="sm" variant="outline" disabled={actions.busy} onClick={() => void actions.cancel()}>
                        <Square aria-hidden /> Parar
                    </Button>
                )}
            </div>
            {total > 1 && <ProgressBar value={Math.round((done / total) * 100)} label={label} />}
            {stages.length > 0 && <StructureSteps stage={stage} stages={stages} />}
            <StageCosts run={run} />
        </section>
    )
}

type Step = (typeof STRUCTURE_STAGES)[number]
export function StructureSteps({ stage, stages }: { stage: Step; stages: readonly Step[] }) {
    const at = STRUCTURE_STAGES.indexOf(stage)
    return (
                <ol className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    {stages.map((step) => (
                        <li key={step} aria-current={step === stage ? "step" : undefined} className={cn("flex items-center gap-1", STRUCTURE_STAGES.indexOf(step) < at ? "text-emerald-200" : step === stage ? "font-medium text-white" : "text-white/45")}>
                            {STRUCTURE_STAGES.indexOf(step) < at && <Check className="size-3" aria-hidden />} {STRUCTURE_STAGE_LABELS[step]}
                        </li>
                    ))}
                </ol>
    )
}

/** Parou no meio: o que ficou pronto está guardado e não é pago de novo. */
export function StructureStopped({ run, available, editable, actions }: { run: StructureRunDto; available: boolean; editable: boolean; actions: StructureActions }) {
    return (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-400/25 bg-amber-500/10 p-4 text-sm text-amber-100">
            <AlertTriangle className="size-5 shrink-0" aria-hidden />
            <p className="min-w-0 flex-1 basis-56">
                {run.state === "canceled" ? "Você parou a estruturação. O que já ficou pronto está guardado." : run.failure} {spent(run)}
            </p>
            {editable && (
                <Button size="sm" disabled={actions.busy || !available} onClick={() => void actions.retry()}>
                    <RotateCcw aria-hidden /> {run.state === "canceled" ? "Continuar" : "Tentar de novo"}
                </Button>
            )}
            <div className="basis-full empty:hidden">
                <StageCosts run={run} />
            </div>
        </div>
    )
}
