"use client"

import { AlertTriangle, CheckCircle2, Clock } from "lucide-react"
import { cn } from "@/lib/utils"
import { estimateChange, type TimeFit } from "../../improvisation/time"
import type { ImprovisationDto } from "../../improvisation/types"
import { timeText } from "../../session-prep/timing"
import { JournalBody } from "../journal/JournalBody"
import type { Known } from "../preparation/sessions/BlockText"

const FITS = { fits: { Icon: CheckCircle2, tone: "border-emerald-400/30 bg-emerald-500/10 text-emerald-100" }, over: { Icon: AlertTriangle, tone: "border-amber-400/30 bg-amber-500/10 text-amber-100" }, none: { Icon: Clock, tone: "border-white/15 text-white/70" } } as const

/** Quanto a opção leva e se isso cabe. O texto diz tudo: a cor só reforça. */
export function TimeFitChip({ total, limit, fit }: { total: number; limit: number | null; fit: TimeFit }) {
    const { Icon, tone } = FITS[fit.type]
    return (
        <span className={cn("inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums", tone)}>
            <Icon className="size-3 shrink-0" aria-hidden />
            {timeText(total)} · {fit.type === "fits" ? `Cabe em ${timeText(limit!)}` : fit.type === "over" ? `Passa ${timeText(fit.by)}` : "Sem tempo combinado"}
        </span>
    )
}

const label = "text-xs font-semibold text-white/80"

/** O plano de uma opção de tempo, na ordem em que o mestre conduz. */
export function TimePlanView({ dto, known }: { dto: ImprovisationDto; known: Known }) {
    const plan = dto.content.time
    if (!plan) return null
    const titleOf = (id: string) => known.scenes.find((scene) => scene.id === id)?.title ?? "Cena removida"
    const body = (text: string) => (
        <div className="min-w-0 overflow-x-auto text-sm text-white/85">
            <JournalBody campaignId={known.campaignId} mentions={known.entries} images={known.images} catalogImages={known.catalogImages}>
                {text}
            </JournalBody>
        </div>
    )
    return (
        <section aria-label="Plano" className="min-w-0 space-y-3 rounded-xl border border-white/10 bg-zinc-950/60 p-3">
            {plan.transition && (
                <div className="space-y-1">
                    <h5 className={label}>Transição</h5>
                    {body(plan.transition)}
                </div>
            )}
            <div className="space-y-1.5">
                <h5 className={label}>Passos</h5>
                <ol aria-label="Passos" className="space-y-2">
                    {plan.steps.map((step) => (
                        <li key={step.id} className="flex items-start gap-2.5">
                            <span className="mt-0.5 w-14 shrink-0 text-right text-xs font-semibold tabular-nums text-white">{timeText(step.minutes)}</span>
                            <div className="min-w-0 flex-1 border-l border-white/15 pl-2.5">
                                {body(step.text)}
                                {step.sceneId && <p className="break-words text-xs text-white/60">Cena “{titleOf(step.sceneId)}”</p>}
                            </div>
                        </li>
                    ))}
                </ol>
            </div>
            {plan.consequences && (
                <div className="space-y-1">
                    <h5 className={label}>Consequências</h5>
                    {body(plan.consequences)}
                </div>
            )}
            {plan.scenes.length > 0 && (
                <div className="space-y-1">
                    <h5 className={label}>Muda no roteiro</h5>
                    <ul className="space-y-1 text-xs text-white/75">
                        {plan.scenes.map((scene) => (
                            <li key={scene.sceneId} className="break-words">
                                <span className="font-medium text-white">{titleOf(scene.sceneId)}</span>: {estimateChange(scene)}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
            {plan.facts.length > 0 && (
                <div className="space-y-1">
                    <h5 className={label}>Parte do que aconteceu</h5>
                    <ul className="list-disc space-y-1 pl-4 text-xs text-white/75">
                        {plan.facts.map((fact) => (
                            <li key={fact.key} className="break-words">
                                {fact.text}
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </section>
    )
}
