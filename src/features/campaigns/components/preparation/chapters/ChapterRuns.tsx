"use client"

import { AlertTriangle, Check, Loader2, RotateCcw, Sparkles, Square } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { CHAPTER_STAGE_LABELS, CHAPTER_STAGES } from "../../../chapters/constants"
import type { ChapterRunDto } from "../../../chapters/dto"
import { runNotice } from "../../../chapters/view"
import type { ChapterActions } from "../../../hooks/useCampaignChapters"
import type { PlanNode } from "../../../plan/types"
import { costText, ProgressBar } from "../materials/materials-ui"
import { useTimeline, useTimelineChapters } from "../timeline/timeline-context"

const BADGE = "inline-flex shrink-0 items-center gap-[0.35em] rounded-full border px-[0.6em] py-[0.1em] text-[0.85em] font-medium"

/** O que a preparação diz de um capítulo, no cartão dele. */
export function ChapterBadge({ node, className }: { node: PlanNode; className?: string }) {
    const chapters = useTimelineChapters()
    if (node.kind !== "chapter") return null
    const run = chapters?.runs.get(node.id)
    const notice = run && runNotice(run)
    if (notice === "running")
        return (
            <span className={cn(BADGE, "border-primary/60 bg-primary/20 text-white", className)}>
                <Loader2 className="size-[1em] animate-spin motion-reduce:animate-none" aria-hidden /> {run!.waiting.length ? "Esperando a vez" : CHAPTER_STAGE_LABELS[run!.progress.stage]}
            </span>
        )
    if (notice === "stopped") return <span className={cn(BADGE, "border-amber-400/40 bg-amber-500/15 text-amber-100", className)}>Preparação parada</span>
    if (notice === "ready") return <span className={cn(BADGE, "border-primary/60 bg-primary/20 text-white", className)}>Pronto para revisar</span>
    return node.brief.length ? (
        <span className={cn(BADGE, "border-violet-400/45 bg-violet-500/15 text-violet-100", className)}>
            <Sparkles className="size-[1em]" aria-hidden /> Aprofundado
        </span>
    ) : null
}

/** Gasto por etapa da rodada. O que foi reaproveitado não é cobrado e não aparece. */
export function ChapterCosts({ run: { round, cost } }: { run: ChapterRunDto }) {
    if (!cost.calls) return null
    const paid = CHAPTER_STAGES.flatMap((stage) => (round.stages[stage] ? [{ stage, usd: round.stages[stage].usd }] : []))
    const total = [`Gasto neste capítulo: ${costText(cost.usd)}`, round.calls > 0 && cost.calls > round.calls && `última rodada: ${costText(round.usd)}`].filter(Boolean).join(" · ")
    if (!paid.length) return <p className="text-xs text-white/60">{total}</p>
    return (
        <details className="text-xs text-white/60">
            <summary className="cursor-pointer rounded outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60">{total}</summary>
            <ul aria-label="Gasto por etapa nesta rodada" className="flex flex-wrap gap-x-4 gap-y-1 pt-1">
                {paid.map(({ stage, usd }) => (
                    <li key={stage}>
                        {CHAPTER_STAGE_LABELS[stage]}: {costText(usd)}
                    </li>
                ))}
            </ul>
        </details>
    )
}

export interface ChapterRunProps {
    run: ChapterRunDto
    title: string
    /** Parte que está sendo refeita, quando é só ela. */
    redoing?: string | null
    editable: boolean
    available: boolean
    actions: ChapterActions
    /** Abre a revisão; sem isso, já se está nela. */
    onReview?: () => void
}

/** Uma preparação: a etapa de agora, o que deu errado ou que está pronta, com o que fazer em cada caso. */
export function ChapterRun({ run, title, redoing, editable, available, actions, onReview }: ChapterRunProps) {
    const { tree } = useTimeline()
    const notice = runNotice(run)
    if (!notice) return null
    const named = (ids: readonly string[]) => ids.map((id) => `“${tree.byId.get(id)?.title ?? "capítulo removido"}”`).join(", ")
    const { stage, done, total } = run.progress
    const at = CHAPTER_STAGES.indexOf(stage)
    const label = run.waiting.length ? `Esperando ${named(run.waiting)}` : redoing ? `Refazendo “${redoing}”` : CHAPTER_STAGE_LABELS[stage]
    const alone = run.alone.length > 0 && <p className="text-xs text-amber-100">Seguiu sem o que {named(run.alone)} traria: a preparação de lá parou ou falhou.</p>
    const review = onReview && (
        <Button size="sm" variant={notice === "ready" ? "default" : "ghost"} onClick={onReview}>
            {notice === "ready" ? "Revisar" : "Abrir"}
        </Button>
    )
    if (notice === "stopped")
        return (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-amber-100">
                <AlertTriangle className="size-5 shrink-0" aria-hidden />
                <div className="min-w-0 flex-1 basis-56">
                    <p className="font-medium text-white">{title}</p>
                    <p>{run.state === "canceled" ? "Você parou a preparação. O que já ficou pronto está guardado." : run.failure}</p>
                </div>
                {review}
                {editable && (
                    <Button size="sm" disabled={actions.busy || !available} aria-label={`${run.state === "canceled" ? "Continuar" : "Tentar de novo"}: ${title}`} onClick={() => void actions.retry(run.chapterId, run.revision)}>
                        <RotateCcw aria-hidden /> {run.state === "canceled" ? "Continuar" : "Tentar de novo"}
                    </Button>
                )}
            </div>
        )
    if (notice === "ready")
        return onReview ? (
            <div className="flex flex-wrap items-center gap-3 text-sm">
                <Check className="size-5 shrink-0 text-emerald-300" aria-hidden />
                <div className="min-w-0 flex-1 basis-56">
                    <p className="font-medium text-white">{title}</p>
                    <p className="text-xs text-white/65">A proposta está pronta. Nada muda no plano até você aplicar.</p>
                    {alone}
                </div>
                {review}
            </div>
        ) : (
            alone || null
        )
    return (
        <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-3">
                <Loader2 className="size-5 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden />
                <div className="min-w-0 flex-1 basis-56">
                    <p className="text-sm font-medium text-white">{title}</p>
                    <p role="status" className="text-xs text-white/70">
                        {label}
                        {!run.waiting.length && total > 1 && ` · ${Math.min(done + 1, total)} de ${total}`}
                    </p>
                    {alone}
                </div>
                {review}
                {editable && (
                    <Button size="sm" variant="outline" disabled={actions.busy} aria-label={`Parar: ${title}`} onClick={() => void actions.cancel(run.chapterId)}>
                        <Square aria-hidden /> Parar
                    </Button>
                )}
            </div>
            {/* Cada etapa vale um pedaço igual: a barra mostra o capítulo inteiro, não só a etapa. */}
            {!redoing && <ProgressBar value={Math.round(((at + (total ? done / total : 0)) / CHAPTER_STAGES.length) * 100)} label={`Preparo de ${title}`} />}
        </div>
    )
}

/** Tudo o que está em preparo, parado ou pronto para revisar. Cada capítulo anda, para e recomeça sozinho. */
export function ChapterRuns({ available, editable, actions, onReview }: { available: boolean; editable: boolean; actions: ChapterActions; onReview: (id: string) => void }) {
    const { tree } = useTimeline()
    const chapters = useTimelineChapters()
    const shown = tree.childrenOf(null).flatMap((node) => {
        const run = chapters?.runs.get(node.id)
        return run && runNotice(run) ? [{ node, run }] : []
    })
    if (!shown.length) return null
    const running = shown.some(({ run }) => run.state === "running")
    return (
        <section aria-label="Preparação dos capítulos" data-testid="chapter-runs" className={cn("rounded-2xl border p-3", running ? "border-primary/40 bg-primary/10" : "border-white/10 bg-white/[0.03]")}>
            <ul className="max-h-80 divide-y divide-white/10 overflow-y-auto">
                {shown.map(({ node, run }) => (
                    <li key={node.id} className="py-3 first:pt-0 last:pb-0">
                        <ChapterRun run={run} title={node.title} redoing={run.redoing && "uma parte"} editable={editable} available={available} actions={actions} onReview={() => onReview(node.id)} />
                    </li>
                ))}
            </ul>
            {running && <p className="pt-2 text-xs text-white/60">Você pode sair desta tela: o trabalho continua.</p>}
        </section>
    )
}
