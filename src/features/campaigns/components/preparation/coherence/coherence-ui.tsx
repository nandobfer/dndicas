"use client"

import { AlertOctagon, CircleHelp, Info, Loader2, Sparkles, TriangleAlert, type LucideIcon } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { cn } from "@/lib/utils"
import { COHERENCE_FAILURES, COHERENCE_STAGE_LABELS, NATURE_HINTS, NATURE_LABELS, SEVERITY_LABELS, type Nature, type Severity } from "../../../coherence/constants"
import type { CoherenceRunDto } from "../../../coherence/dto"
import { placeKey, type PlaceLocation } from "../../../coherence/places"
import type { Place } from "../../../coherence/types"
import type { CoherenceActions } from "../../../hooks/useCoherence"
import { costText } from "../materials/materials-ui"
import { usePreparationNavigation } from "../preparation-navigation"

export const when = (at: number) => new Date(at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })
const plural = (value: number, one: string, many: string) => (value ? `${value} ${value === 1 ? one : many}` : null)
export const countText = ({ blocks, attention, detail, missing }: Record<Severity | "missing", number>) =>
    [plural(blocks, "impede a sessão", "impedem a sessão"), plural(attention, "pede atenção", "pedem atenção"), plural(detail, "detalhe", "detalhes"), plural(missing, "sem dados para conferir", "sem dados para conferir")].filter(Boolean).join(" · ") || "Nada para corrigir"

const SEVERITY_LOOKS: Record<Severity, { icon: LucideIcon; tone: string }> = {
    blocks: { icon: AlertOctagon, tone: "border-red-400/40 bg-red-500/10 text-red-100" },
    attention: { icon: TriangleAlert, tone: "border-amber-400/40 bg-amber-500/10 text-amber-100" },
    detail: { icon: Info, tone: "border-white/15 bg-white/[0.04] text-white/80" },
}
export const PILL = "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs"
/** O que falta conferir não tem gravidade: não é um erro. */
export function FindingBadges({ severity, nature }: { severity: Severity; nature: Nature }) {
    const missing = nature === "missing"
    const { icon: Icon, tone } = missing ? { icon: CircleHelp, tone: SEVERITY_LOOKS.detail.tone } : SEVERITY_LOOKS[severity]
    return (
        <>
            {!missing && (
                <span className={cn(PILL, tone)}>
                    <Icon className="size-3" aria-hidden /> {SEVERITY_LABELS[severity]}
                </span>
            )}
            <span className={cn(PILL, "border-white/15 text-white/80")} title={NATURE_HINTS[nature]}>
                {missing && <Icon className="size-3" aria-hidden />} {NATURE_LABELS[nature]}
            </span>
        </>
    )
}

/** Abre o trecho onde ele é lido e corrigido. */
export function PlaceButton({ place, places, label, name }: { place: Place; places: Record<string, PlaceLocation>; label: string; /** Nome acessível. */ name: string }) {
    const navigation = usePreparationNavigation()
    const at = places[placeKey(place)]
    if (!at || !navigation) return null
    return (
        <button type="button" aria-label={name} onClick={() => navigation.go(at)} className="rounded text-xs font-medium text-primary underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary pointer-coarse:py-2">
            {label}
        </button>
    )
}

/** A leitura por IA é opcional e paga: diz antes quantos pedidos serão feitos. */
export function ReadingBar({ run, simulation, editable, actions, label, hint, disabled }: { run: CoherenceRunDto; simulation: boolean; editable: boolean; actions: CoherenceActions; label: string; hint: string; disabled?: boolean }) {
    const running = run.state === "running"
    const mine = run.simulation === simulation
    const progress = running && mine ? run.progress : null
    return (
        <section aria-label="Leitura por IA" className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-sm text-white/80">
            {running && mine ? <Loader2 className="size-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden /> : <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />}
            <div className="mr-auto min-w-0 flex-1 basis-56">
                <p role="status">{progress ? `${COHERENCE_STAGE_LABELS[progress.stage]}${progress.total > 1 ? ` · ${progress.done} de ${progress.total}` : ""}` : running ? "A IA está em outra leitura." : hint}</p>
                {!running && mine && run.failure && <p className="text-amber-100">{COHERENCE_FAILURES[run.failure]}</p>}
                {!run.available && <p className="text-white/60">A IA está desligada. As conferências das regras continuam valendo.</p>}
                {run.cost.calls > 0 && <p className="text-xs text-white/50">Gasto até aqui: {costText(run.cost.usd)}</p>}
            </div>
            {editable &&
                (running && mine ? (
                    <Button size="sm" variant="ghost" disabled={actions.pending} onClick={() => void actions.run({ method: "post", path: "stop" })}>
                        Parar
                    </Button>
                ) : (
                    <Button size="sm" variant="outline" disabled={disabled || running || !run.available || actions.pending} onClick={() => void actions.run({ method: "post", path: simulation ? "simulation/analyze" : "analyze", revision: run.revision })}>
                        {label}
                    </Button>
                ))}
        </section>
    )
}
