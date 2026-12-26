"use client"

import { useId, useState } from "react"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { COPY_LIMITS } from "../../adventures/constants"
import type { ExpectedParty } from "../../adventures/schema"
import { DIFFICULTIES, RATING_LABELS } from "../../encounters/constants"

const DIFFICULTY_OPTIONS = DIFFICULTIES.map((value) => ({ value, label: RATING_LABELS[value] }))
export const DEFAULT_PARTY: ExpectedParty = { size: 4, level: 1, difficulty: "moderate" }

export function NumberField({ label, max, value, onChange }: { label: string; max: number; value: number; onChange: (value: number) => void }) {
    const id = useId()
    const [text, setText] = useState(String(value))
    const typed = Number(text)
    const valid = Number.isInteger(typed) && typed >= 1 && typed <= max
    return (
        <Field id={id} label={label} error={valid ? undefined : `De 1 a ${max}.`}>
            <Input
                id={id}
                type="number"
                inputMode="numeric"
                min={1}
                max={max}
                value={text}
                aria-invalid={!valid}
                onChange={(event) => {
                    setText(event.target.value)
                    const next = Number(event.target.value)
                    if (Number.isInteger(next) && next >= 1 && next <= max) onChange(next)
                }}
                onBlur={() => setText(String(value))}
            />
        </Field>
    )
}

/** Quantos personagens, em que nível e com que dificuldade. */
export function PartyFields({ value, onChange, disabled = false }: { value: ExpectedParty; onChange: (party: ExpectedParty) => void; disabled?: boolean }) {
    const id = useId()
    return (
        <fieldset disabled={disabled} className="grid gap-3 sm:grid-cols-2">
            <legend className="sr-only">Grupo previsto</legend>
            <NumberField label="Quantos personagens" max={COPY_LIMITS.party} value={value.size} onChange={(size) => onChange({ ...value, size })} />
            <NumberField label="Nível inicial" max={20} value={value.level} onChange={(level) => onChange({ ...value, level })} />
            <div className="space-y-1.5 sm:col-span-2">
                <p id={id} className="text-xs font-semibold">
                    Dificuldade desejada
                </p>
                <OptionTabs aria-labelledby={id} options={DIFFICULTY_OPTIONS} value={value.difficulty} disabled={disabled} onChange={(difficulty) => onChange({ ...value, difficulty })} />
            </div>
        </fieldset>
    )
}
