"use client"

import { useId } from "react"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { Textarea } from "@/components/ui/opex/textarea"
import { TIME_ACTION_HINTS, TIME_LIMITS as L, TIME_PRESETS, type TimeAction } from "../../improvisation/time"
import { timeText } from "../../session-prep/timing"
import { Choice } from "./ImproviseChoice"

export type Duration = { type: "left" } | { type: "minutes"; minutes: number } | { type: "other"; text: string }
/** `undefined`: falta dizer uma duração válida. Nulo: o que resta na partida. */
export function minutesOf(duration: Duration): number | null | undefined {
    if (duration.type === "left") return null
    if (duration.type === "minutes") return duration.minutes
    const value = Number(duration.text)
    return duration.text && value >= L.minutes.min && value <= L.minutes.max ? value : undefined
}

/** Quanto tempo e o que aconteceu. `left`: o que o relógio da partida deixa para este pedido. */
export function ImproviseTime({ action, left, duration, onDuration, told, onTold }: { action: TimeAction; left: number | null; duration: Duration; onDuration: (next: Duration) => void; told: string; onTold: (text: string) => void }) {
    const id = useId()
    const minutes = minutesOf(duration)
    const wrong = duration.type === "other" && duration.text !== "" && minutes === undefined
    const more = left !== null && typeof minutes === "number" && minutes > left
    return (
        <>
            <p className="text-xs text-white/70">{TIME_ACTION_HINTS[action]}</p>
            <div className="space-y-1.5">
                <span id={`${id}-time`} className="block text-xs font-semibold text-white">
                    Quanto tempo você tem
                </span>
                <div role="group" aria-labelledby={`${id}-time`} className="flex flex-wrap items-center gap-1.5">
                    {left !== null && left >= L.minutes.min && (
                        <Choice on={duration.type === "left"} onClick={() => onDuration({ type: "left" })}>
                            O que resta ({timeText(left)})
                        </Choice>
                    )}
                    {TIME_PRESETS.map((value) => (
                        <Choice key={value} on={duration.type === "minutes" && duration.minutes === value} onClick={() => onDuration({ type: "minutes", minutes: value })}>
                            {timeText(value)}
                        </Choice>
                    ))}
                    <Choice on={duration.type === "other"} onClick={() => onDuration({ type: "other", text: "" })}>
                        Outro
                    </Choice>
                    {duration.type === "other" && (
                        <span className="flex items-center gap-1.5 text-xs text-white/60">
                            <Input autoFocus aria-label="Duração, em minutos" inputMode="numeric" className="h-8 w-20 tabular-nums pointer-coarse:h-11" aria-invalid={wrong} aria-describedby={wrong ? `${id}-wrong` : undefined} value={duration.text} onChange={(event) => onDuration({ type: "other", text: event.target.value.replace(/\D/g, "").slice(0, 3) })} />
                            min
                        </span>
                    )}
                </div>
                {wrong && (
                    <p id={`${id}-wrong`} role="alert" className="text-xs text-amber-200">
                        De {L.minutes.min} a {L.minutes.max} minutos.
                    </p>
                )}
                {more && <p className="text-xs text-amber-200">{left > 0 ? `Para isto restam ${timeText(left)} na partida.` : "O tempo combinado da partida já acabou."} Vale a duração que você escolheu.</p>}
            </div>
            <Field id={`${id}-told`} label="O que aconteceu (opcional)">
                <Textarea id={`${id}-told`} rows={2} maxLength={L.told} placeholder="Ex.: fizeram as pazes com o barão e querem ir embora" value={told} onChange={(event) => onTold(event.target.value)} />
            </Field>
        </>
    )
}
