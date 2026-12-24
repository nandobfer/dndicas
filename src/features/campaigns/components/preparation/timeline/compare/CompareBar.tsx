"use client"

import { FilterX, GitPullRequestArrow, Loader2, Pause, Play, RotateCcw, SkipBack, SkipForward, Sparkles, Square } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/core/ui/skeleton"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { cn } from "@/lib/utils"
import { COMPARE_LAYER_HINTS, COMPARE_LAYER_LABELS, COMPARE_LAYERS, isFiltering, NO_FILTER, type CompareLayer, type DivergenceFilter } from "../../../../divergence/compare"
import { DIVERGENCE_FAILURES, DIVERGENCE_KINDS, DIVERGENCE_LABELS, DIVERGENCE_STAGE_LABELS, DIVERGENCE_STAGE_NAMES, DIVERGENCE_STAGES, IMPACT_LABELS, IMPACTS, RELEVANCE_LABELS, RELEVANCES, UNIT_STATE_LABELS, UNIT_STATES } from "../../../../divergence/constants"
import { summaryText } from "../../../../divergence/decisions"
import type { DivergenceRunDto, SpentDto } from "../../../../divergence/dto"
import { playDate } from "../../../../play/when"
import { CheckboxField } from "../../../CheckboxField"
import { costText, plural } from "../../materials/materials-ui"
import { LINE_STROKES } from "../line/line-strokes"
import { useComparison, type ComparisonView } from "./useTimelineComparison"
import { useTimeline } from "../timeline-context"

const ALL = "todos"
const day = (at: number) => new Date(at).toLocaleDateString("pt-BR")

const STROKES = { original: LINE_STROKES.original, lived: LINE_STROKES.lived, current: LINE_STROKES.prepared }

/** Traço de cada camada: o desenho diz qual é, sem depender da cor. */
export function LayerStroke({ layer }: { layer: CompareLayer }) {
    return (
        <svg aria-hidden width="30" height="8" strokeLinecap="round" className="shrink-0">
            <path d="M3 4H27" fill="none" {...STROKES[layer]} />
        </svg>
    )
}

/** Camadas, filtros, análise e reprodução da comparação (DND-133). */
export function CompareBar({ editable, onAdjust }: { editable: boolean; onAdjust: () => void }) {
    const view = useComparison()
    if (!view) return null
    return (
        <section aria-label="Comparação" data-testid="compare-bar" className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3 text-sm text-white">
            <div className="flex flex-wrap items-center gap-2">
                <Layers view={view} />
                <p role="status" className="ml-auto text-xs text-white/70">
                    {summaryText(view.data.summary)}
                </p>
                {view.data.canEdit && (
                    <Button size="sm" variant={view.data.summary.review > 0 ? "default" : "outline"} onClick={onAdjust}>
                        <GitPullRequestArrow aria-hidden /> Ajustar a preparação
                    </Button>
                )}
            </div>
            {!view.hasOriginal && <p className="text-xs text-white/60">Esta campanha ainda não tem um plano original. Defina um em Versões para comparar com o começo.</p>}
            {view.originalFailed && (
                <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-amber-100">
                    Não foi possível carregar o plano original.
                    <Button size="sm" variant="ghost" onClick={view.retryOriginal}>
                        Tentar de novo
                    </Button>
                </p>
            )}
            {editable && !view.layers.has("current") && <p className="text-xs text-white/60">Ligue a camada Atual para editar o plano.</p>}
            <Filters view={view} />
            <PlaybackControls view={view} />
            <RunStatus view={view} editable={editable} />
        </section>
    )
}

export function CompareSkeleton() {
    return (
        <div role="status" aria-label="Comparando a história com o plano" className="space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-3">
            <div className="flex flex-wrap gap-1.5" aria-hidden>
                {[0, 1, 2].map((item) => (
                    <Skeleton key={item} className="h-9 w-28 rounded-full bg-white/[0.07]" />
                ))}
            </div>
            <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10.5rem),1fr))] gap-2" aria-hidden>
                {[0, 1, 2, 3, 4].map((item) => (
                    <Skeleton key={item} className="h-9 bg-white/[0.07]" />
                ))}
            </div>
        </div>
    )
}

function Layers({ view }: { view: ComparisonView }) {
    return (
        <div role="group" aria-label="Camadas" className="flex flex-wrap gap-1.5">
            {COMPARE_LAYERS.map((layer) => {
                const on = view.layers.has(layer)
                return (
                    <button
                        key={layer}
                        type="button"
                        aria-pressed={on}
                        title={COMPARE_LAYER_HINTS[layer]}
                        disabled={layer === "original" && !view.hasOriginal}
                        onClick={() => view.toggleLayer(layer)}
                        className={cn("flex h-9 items-center gap-2 rounded-full border px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40", on ? "border-primary/60 bg-primary/15 text-white" : "border-white/10 text-white/50 hover:text-white")}
                    >
                        <LayerStroke layer={layer} /> {COMPARE_LAYER_LABELS[layer]}
                    </button>
                )
            })}
        </div>
    )
}

function Choice<T extends string>({ label, all, value, options, onChange }: { label: string; all: string; value: T | null; options: readonly { value: T; label: string }[]; onChange: (value: T | null) => void }) {
    return (
        <Select value={value ?? ALL} onValueChange={(next) => onChange(next === ALL ? null : (next as T))}>
            <SelectTrigger aria-label={label} className="h-9 w-full text-xs">
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                <SelectItem value={ALL}>{all}</SelectItem>
                {options.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                        {option.label}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}
const optionsOf = <T extends string>(values: readonly T[], labels: Record<T, string>) => values.map((value) => ({ value, label: labels[value] }))
const KINDS = optionsOf(DIVERGENCE_KINDS, DIVERGENCE_LABELS)
const WEIGHTS = optionsOf(RELEVANCES, RELEVANCE_LABELS)
const EFFECTS = optionsOf(IMPACTS, IMPACT_LABELS)
const STATES = optionsOf(UNIT_STATES, UNIT_STATE_LABELS)

function Filters({ view }: { view: ComparisonView }) {
    const { tree } = useTimeline()
    const { filter, setFilter } = view
    const set = (changes: Partial<DivergenceFilter>) => setFilter({ ...filter, ...changes })
    const chapters = tree.childrenOf(null).map((node) => ({ value: node.id, label: node.title }))
    return (
        <div role="group" aria-label="Filtros da comparação" className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,10.5rem),1fr))] items-center gap-2">
            <Choice label="Tipo de divergência" all="Todos os tipos" value={filter.kind} options={KINDS} onChange={(kind) => set({ kind })} />
            <Choice label="Relevância narrativa" all="Toda relevância" value={filter.relevance} options={WEIGHTS} onChange={(relevance) => set({ relevance })} />
            <Choice label="Impacto na preparação" all="Todo impacto" value={filter.impact} options={EFFECTS} onChange={(impact) => set({ impact })} />
            <Choice label="Capítulo" all="Todos os capítulos" value={filter.chapter} options={chapters} onChange={(chapter) => set({ chapter })} />
            <Choice label="Situação do item" all="Toda situação" value={filter.state} options={STATES} onChange={(state) => set({ state })} />
            <CheckboxField checked={view.dismissed} onChange={view.showDismissed} className="text-xs">
                Mostrar descartadas
            </CheckboxField>
            {isFiltering(filter) && (
                <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setFilter(NO_FILTER)}>
                    <FilterX aria-hidden /> Limpar filtros
                </Button>
            )}
        </div>
    )
}

function PlaybackControls({ view: { playback } }: { view: ComparisonView }) {
    const { frames, frame, index, playing } = playback
    if (!frames.length) return null
    if (!frame)
        return (
            <Button size="sm" variant="outline" onClick={playback.start}>
                <Play aria-hidden /> Reproduzir a história
            </Button>
        )
    const last = index === frames.length - 1
    return (
        <div role="group" aria-label="Reprodução" className="flex flex-wrap items-center gap-1.5">
            <Button size="icon" variant="ghost" aria-label="Sessão anterior" disabled={index === 0} onClick={() => playback.step(-1)}>
                <SkipBack aria-hidden />
            </Button>
            <Button size="icon" variant="outline" aria-label={playing ? "Pausar" : last ? "Reproduzir de novo" : "Continuar"} onClick={playback.toggle}>
                {playing ? <Pause aria-hidden /> : last ? <RotateCcw aria-hidden /> : <Play aria-hidden />}
            </Button>
            <Button size="icon" variant="ghost" aria-label="Próxima sessão" disabled={last} onClick={() => playback.step(1)}>
                <SkipForward aria-hidden />
            </Button>
            <Button size="icon" variant="ghost" aria-label="Encerrar a reprodução" onClick={playback.stop}>
                <Square aria-hidden />
            </Button>
            <p role="status" className="min-w-0 text-xs text-white/80">
                <span className="tabular-nums text-white/50">
                    {index + 1} de {frames.length}
                </span>{" "}
                · {frame.title}, {playDate(frame.startedAt, frame.when, day)}
            </p>
        </div>
    )
}

const stagesText = ({ stages }: SpentDto) =>
    DIVERGENCE_STAGES.flatMap((stage) => {
        const spent = stages[stage]
        return spent ? [`${DIVERGENCE_STAGE_NAMES[stage]}: ${costText(spent.usd)} em ${plural(spent.calls, ["chamada", "chamadas"])}`] : []
    }).join(" · ")

/** Quanto cada etapa consumiu, na análise atual e na campanha toda. */
function Spent({ run: { cost, round } }: { run: DivergenceRunDto }) {
    if (!cost.calls) return null
    return (
        <div role="group" aria-label="Consumo da análise" className="w-full space-y-0.5 text-white/50">
            {round.calls > 0 && <p>Nesta análise: {costText(round.usd)} ({stagesText(round)})</p>}
            {cost.calls > round.calls && <p>Na campanha toda: {costText(cost.usd)} ({stagesText(cost)})</p>}
        </div>
    )
}

/** Em que pé está a leitura da IA. As regras não dependem dela. */
function RunStatus({ view, editable }: { view: ComparisonView; editable: boolean }) {
    const { data, actions } = view
    const { run } = data
    const canEdit = editable && data.canEdit
    const busy = run.state === "running" || run.state === "waiting"
    const text = !run.available
        ? DIVERGENCE_FAILURES.unavailable
        : run.state === "waiting"
          ? "Os fatos acabaram de mudar. A IA lê quando eles pararem."
          : run.state === "running"
            ? run.progress
                ? `${DIVERGENCE_STAGE_LABELS[run.progress.stage]} (${run.progress.done} de ${run.progress.total})…`
                : "Analisando a história…"
            : run.state === "failed" && run.failure
              ? DIVERGENCE_FAILURES[run.failure]
              : run.pending
                ? "Há fatos que a IA ainda não leu."
                : run.planChanged
                  ? "O plano mudou desde a última leitura da IA."
                  : run.finishedAt
                    ? `Última leitura da IA em ${new Date(run.finishedAt).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}.`
                    : "A IA ainda não leu esta história. As divergências vêm das regras."
    return (
        <div className="flex flex-wrap items-center gap-3 border-t border-white/10 pt-3 text-xs text-white/70">
            <p role={run.state === "failed" ? "alert" : "status"} className="mr-auto flex min-w-0 items-center gap-1.5">
                {run.state === "running" && <Loader2 className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />}
                {text}
            </p>
            {canEdit && (
                <>
                    <CheckboxField checked={run.auto} disabled={actions.pending} onChange={(auto) => void actions.run({ path: "auto", revision: run.revision, body: { auto } })} className="text-xs">
                        Analisar sozinha depois de cada revisão
                    </CheckboxField>
                    {run.available && (
                        <Button size="sm" variant="outline" disabled={actions.pending || run.state === "running"} onClick={() => void actions.run({ path: "analyze", revision: run.revision })}>
                            <Sparkles aria-hidden /> {busy ? "Analisar agora" : run.finishedAt ? "Analisar de novo" : "Analisar com IA"}
                        </Button>
                    )}
                </>
            )}
            <Spent run={run} />
        </div>
    )
}
