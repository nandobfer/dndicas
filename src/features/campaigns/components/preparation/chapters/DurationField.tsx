"use client"

import { useId, useState } from "react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { CHAPTER_LIMITS } from "../../../chapters/constants"
import type { ChaptersDto } from "../../../chapters/dto"
import { durationText, parseDuration } from "../../../chapters/view"
import { useOtherFocus } from "../../use-other-focus"

const USUAL = [180, 240, 300]
const [OTHER, UNKNOWN] = ["outra", "nao-sei"]
const choiceOf = (minutes: number | null) => (minutes === null ? UNKNOWN : USUAL.includes(minutes) ? String(minutes) : OTHER)

/** Quanto dura uma sessão, ou "Não sei". Um valor que ainda não é uma duração não sai daqui: `onPending` avisa quem vai enviar. */
export function DurationField({
    value,
    onChange,
    onKeep,
    disabled = false,
    recent,
    planned,
    unknown,
    error,
    onPending,
}: {
    value: number | null
    onChange: (minutes: number | null) => void
    /** Escolheu de novo o valor que já estava. */
    onKeep?: () => void
    disabled?: boolean
    /** Quanto duraram as últimas sessões gravadas. */
    recent?: ChaptersDto["recent"]
    /** O previsto na campanha. */
    planned?: number | null
    /** O que acontece sem uma duração. */
    unknown?: string
    error?: string
    onPending?: (pending: boolean) => void
}) {
    const id = useId()
    const [typing, setTyping] = useState<string | null>(null)
    const { field, focusField } = useOtherFocus()
    const choice = typing !== null ? OTHER : choiceOf(value)
    const text = typing ?? (value ? durationText(value) : "")
    const wrong = typing !== null && typing.trim() !== "" && parseDuration(typing) === null
    const type = (next: string | null) => {
        setTyping(next)
        onPending?.(next !== null && parseDuration(next) === null)
    }
    const set = (minutes: number | null) => {
        type(null)
        if (minutes !== value) onChange(minutes)
        else onKeep?.()
    }
    const commit = () => {
        const minutes = typing === null ? null : parseDuration(typing)
        if (minutes !== null) set(minutes)
    }
    const hints = [
        ...(planned && planned !== value ? [{ minutes: planned, text: `Previsto na campanha: ${durationText(planned)}.` }] : []),
        ...(recent && recent.minutes !== value && recent.minutes !== planned ? [{ minutes: recent.minutes, text: `Suas últimas sessões duraram cerca de ${durationText(recent.minutes)}.` }] : []),
    ]
    return (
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
                    onChange={(next) => {
                        if (next !== OTHER) set(next === UNKNOWN ? null : Number(next))
                        // Confirmar o que as setas já marcaram não apaga o que está digitado.
                        else if (choice !== OTHER) type(value ? durationText(value) : "")
                    }}
                    onConfirm={(next) => next === OTHER && focusField()}
                />
                {choice === OTHER && (
                    <Input
                        ref={field}
                        className="h-9 w-28"
                        aria-label="Duração da sessão"
                        aria-invalid={wrong || !!error}
                        placeholder="Ex.: 3h30"
                        disabled={disabled}
                        value={text}
                        onChange={(event) => type(event.target.value)}
                        onBlur={commit}
                        onKeyDown={(event) => {
                            if (event.key !== "Enter") return
                            event.preventDefault()
                            commit()
                        }}
                    />
                )}
            </div>
            {wrong || error ? (
                <p role="alert" className="text-xs text-amber-200">
                    {wrong ? `Use de ${durationText(CHAPTER_LIMITS.minutes.min)} a ${durationText(CHAPTER_LIMITS.minutes.max)}, como 3h30.` : error}
                </p>
            ) : hints.length ? (
                hints.map((hint) => (
                    <p key={hint.text} className="flex flex-wrap items-center gap-x-1 text-xs text-white/60">
                        {hint.text}
                        <Button type="button" size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={disabled} onClick={() => set(hint.minutes)}>
                            Usar {durationText(hint.minutes)}
                        </Button>
                    </p>
                ))
            ) : (
                value === null && unknown && <p className="text-xs text-white/60">{unknown}</p>
            )}
        </div>
    )
}
