"use client"

import { useId, type ReactNode } from "react"
import { Equal, FastForward, FoldVertical, Plus, UnfoldVertical, type LucideIcon } from "lucide-react"
import { GlassSelector } from "@/components/ui/glass-selector"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { cn } from "@/lib/utils"
import { timeText } from "../../../session-prep/timing"
import { ROUTE_KEYS, ROUTE_LABELS, ROUTE_LIMITS, ROUTE_MODE_LABELS, type RouteKey, type RouteMode } from "../../../session-routes/constants"
import type { RouteSceneView } from "../../../session-routes/types"

/** O que se repete onde um caminho de duração aparece (DND-175): roteiro, linha do tempo e Escudo. */
export const ROUTE_MODE_ICONS: Record<RouteMode, LucideIcon> = { keep: Equal, condense: FoldVertical, expand: UnfoldVertical, skip: FastForward, new: Plus }
export const ROUTE_MODE_TONES: Record<RouteMode, string> = {
    keep: "border-white/15 text-white/60",
    condense: "border-sky-300/50 bg-sky-500/15 text-sky-100",
    expand: "border-violet-300/50 bg-violet-500/15 text-violet-100",
    skip: "border-dashed border-amber-300/60 bg-amber-500/10 text-amber-100",
    new: "border-emerald-300/60 bg-emerald-500/20 text-emerald-100",
}

/** O tamanho segue o texto em volta: no mapa ele acompanha o zoom. */
export function RouteModeBadge({ mode, className }: { mode: RouteMode; className?: string }) {
    const Icon = ROUTE_MODE_ICONS[mode]
    return (
        <span className={cn("inline-flex shrink-0 items-center gap-[0.35em] rounded-full border px-[0.6em] py-[0.1em] text-[0.85em] font-medium normal-case tracking-normal", ROUTE_MODE_TONES[mode], className)}>
            <Icon className="size-[1.1em]" aria-hidden /> {ROUTE_MODE_LABELS[mode]}
        </span>
    )
}

/** Quanto a cena leva, e de quanto partiu. */
export function minutesText({ before, minutes, out, mode }: Pick<RouteSceneView, "before" | "minutes" | "out" | "mode">): string {
    if (out) return before === null ? "não acontece" : `${timeText(before)} a menos`
    if (minutes === null) return "sem duração"
    return before === null || before === minutes || mode === "new" ? timeText(minutes) : `${timeText(before)} → ${timeText(minutes)}`
}

/** Os três caminhos, com o tempo de cada um e o que está em uso. */
export function RouteSelector({ value, chosen, timeOf, onChange, disabled }: { value: RouteKey; chosen: RouteKey; timeOf: (key: RouteKey) => string | null; onChange: (key: RouteKey) => void; disabled?: boolean }) {
    const id = useId()
    return (
        <div role="group" aria-label="Caminho de duração" className="w-full max-w-xl">
            <GlassSelector
                fullWidth
                size="sm"
                value={value}
                disabled={disabled}
                layoutId={`route-${id}`}
                options={ROUTE_KEYS.map((key) => ({
                    value: key,
                    label: (
                        <span className="flex min-w-0 flex-col items-center gap-0.5 py-1 text-sm leading-tight pointer-coarse:min-h-10">
                            <span>{ROUTE_LABELS[key]}</span>
                            <span className="text-[11px] font-normal opacity-80">{[timeOf(key), key === chosen && "Escolhido"].filter(Boolean).join(" · ") || "Não montado"}</span>
                        </span>
                    ),
                }))}
                onChange={(next) => onChange(next as RouteKey)}
            />
        </div>
    )
}

/** Vazio é "sem duração". */
export function MinutesField({ label, value, disabled, onChange, onCommit }: { label: string; value: number | null; disabled?: boolean; onChange: (minutes: number | null) => void; onCommit?: () => void }) {
    const id = useId()
    return (
        <Field id={id} label={label}>
            <Input
                id={id}
                type="number"
                inputMode="numeric"
                min={1}
                max={ROUTE_LIMITS.minutes}
                className="w-32"
                disabled={disabled}
                value={value ?? ""}
                onChange={(event) => {
                    const minutes = Math.round(event.target.valueAsNumber)
                    onChange(Number.isFinite(minutes) && minutes > 0 ? Math.min(ROUTE_LIMITS.minutes, minutes) : null)
                }}
                onBlur={onCommit}
                onKeyDown={(event) => {
                    if (event.key !== "Enter" || !onCommit) return
                    event.preventDefault()
                    onCommit()
                }}
            />
        </Field>
    )
}

export const Note = ({ children, tone = "text-white/60" }: { children: ReactNode; tone?: string }) => <p className={cn("break-words text-xs", tone)}>{children}</p>
