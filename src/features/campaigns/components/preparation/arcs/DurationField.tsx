"use client"

import { useId, useState, type ReactNode } from "react"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { cn } from "@/lib/utils"
import { ARC_LIMITS as L, HOURS_IN_DAY } from "../../../arcs/constants"

export function Field({ label, hint, htmlFor, children, className }: { label: string; hint?: string; htmlFor?: string; children: ReactNode; className?: string }) {
    const Label = htmlFor ? "label" : "span"
    return (
        <div className={cn("min-w-0 space-y-1.5 text-sm", className)}>
            <Label {...(htmlFor ? { htmlFor } : {})} className="block font-semibold text-white">
                {label}
            </Label>
            {children}
            {hint && <p className="text-xs text-white/60">{hint}</p>}
        </div>
    )
}

type Unit = "hours" | "days"
const UNITS: { value: Unit; label: string }[] = [
    { value: "days", label: "Dias" },
    { value: "hours", label: "Horas" },
]
const integer = (text: string) => (/^-?\d+$/.test(text.trim()) ? Number(text) : null)

/** Um tanto de tempo, em dias ou horas. Vazio: nulo. */
export function DurationField({ label, value, onChange, hint, disabled }: { label: string; value: number | null; onChange: (hours: number | null) => void; hint?: string; disabled?: boolean }) {
    const id = useId()
    const [unit, setUnit] = useState<Unit>(value !== null && value % HOURS_IN_DAY ? "hours" : "days")
    const size = unit === "days" ? HOURS_IN_DAY : 1
    const [text, setText] = useState(value === null ? "" : String(value / size))
    const read = (raw: string, by: number) => {
        const amount = integer(raw)
        return amount !== null && amount > 0 && amount * by <= L.hours ? amount * by : null
    }
    // O valor mudou por fora (outra janela, por exemplo): o texto acompanha.
    const shown = value !== null && read(text, size) !== value ? String(value % size ? value : value / size) : text
    return (
        <Field label={label} hint={hint} htmlFor={id}>
            <div className="flex items-center gap-2">
                <Input
                    id={id}
                    inputMode="numeric"
                    className="w-24"
                    value={shown}
                    disabled={disabled}
                    placeholder="Ex.: 4"
                    onChange={(event) => {
                        setText(event.target.value)
                        onChange(read(event.target.value, size))
                    }}
                />
                <OptionTabs
                    aria-label={`${label}: unidade`}
                    options={UNITS}
                    value={unit}
                    disabled={disabled}
                    onChange={(next) => {
                        setUnit(next)
                        setText(shown)
                        onChange(read(shown, next === "days" ? HOURS_IN_DAY : 1))
                    }}
                />
            </div>
        </Field>
    )
}
