"use client"

import { useId, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { CHAPTER_LIMITS, CHAPTER_PACE_LABELS, CHAPTER_PACES } from "../../../chapters/constants"
import type { ChaptersDto } from "../../../chapters/dto"
import type { PlanPacing } from "../../../chapters/types"
import { durationText, parseDuration } from "../../../chapters/view"

const USUAL = [180, 240, 300]
const [OTHER, UNKNOWN] = ["outra", "nao-sei"]
const choiceOf = (minutes: number | null) => (minutes === null ? UNKNOWN : USUAL.includes(minutes) ? String(minutes) : OTHER)

/** Quanto o grupo joga e em que ritmo. Um valor que ainda não é uma duração não sai daqui. */
export function PacingFields({ value, recent, disabled = false, onChange }: { value: PlanPacing; recent: ChaptersDto["recent"]; disabled?: boolean; onChange: (value: PlanPacing) => void }) {
    const id = useId()
    const [typing, setTyping] = useState<string | null>(null)
    const choice = typing !== null ? OTHER : choiceOf(value.minutes)
    const text = typing ?? (value.minutes ? durationText(value.minutes) : "")
    const wrong = typing !== null && typing.trim() !== "" && parseDuration(typing) === null
    const set = (minutes: number | null) => {
        setTyping(null)
        if (minutes !== value.minutes) onChange({ ...value, minutes })
    }
    const commit = () => {
        const minutes = typing === null ? null : parseDuration(typing)
        if (minutes !== null) set(minutes)
    }
    return (
        <div className="flex flex-wrap gap-x-6 gap-y-4">
            <div className="min-w-0 space-y-1.5">
                <span id={`${id}-minutes`} className="block text-sm font-medium text-white">
                    Quanto dura uma sessão
                </span>
                <div className="flex flex-wrap items-center gap-2">
                    <OptionTabs
                        aria-labelledby={`${id}-minutes`}
                        disabled={disabled}
                        value={choice}
                        options={[...USUAL.map((minutes) => ({ value: String(minutes), label: durationText(minutes) })), { value: OTHER, label: "Outra" }, { value: UNKNOWN, label: "Não sei" }]}
                        onChange={(next) => (next === OTHER ? setTyping(value.minutes ? durationText(value.minutes) : "") : set(next === UNKNOWN ? null : Number(next)))}
                    />
                    {choice === OTHER && (
                        <Input
                            className="h-9 w-28"
                            aria-label="Duração da sessão"
                            aria-invalid={wrong}
                            placeholder="Ex.: 3h30"
                            disabled={disabled}
                            value={text}
                            onChange={(event) => setTyping(event.target.value)}
                            onBlur={commit}
                            onKeyDown={(event) => {
                                if (event.key !== "Enter") return
                                event.preventDefault()
                                commit()
                            }}
                        />
                    )}
                </div>
                {wrong ? (
                    <p role="alert" className="text-xs text-amber-200">
                        Use de {durationText(CHAPTER_LIMITS.minutes.min)} a {durationText(CHAPTER_LIMITS.minutes.max)}, como 3h30.
                    </p>
                ) : recent && recent.minutes !== value.minutes ? (
                    <p className="flex flex-wrap items-center gap-x-1 text-xs text-white/60">
                        Suas últimas sessões duraram cerca de {durationText(recent.minutes)}.
                        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={disabled} onClick={() => set(recent.minutes)}>
                            Usar {durationText(recent.minutes)}
                        </Button>
                    </p>
                ) : (
                    value.minutes === null && <p className="text-xs text-white/60">As sessões aparecem como curta, média ou longa, sem horas.</p>
                )}
            </div>
            <div className="min-w-0 space-y-1.5">
                <span id={`${id}-pace`} className="block text-sm font-medium text-white">
                    Ritmo da mesa
                </span>
                <OptionTabs aria-labelledby={`${id}-pace`} disabled={disabled} value={value.pace} options={CHAPTER_PACES.map((pace) => ({ value: pace, label: CHAPTER_PACE_LABELS[pace] }))} onChange={(pace) => onChange({ ...value, pace })} />
            </div>
        </div>
    )
}
