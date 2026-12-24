"use client"

import { useId, useState } from "react"
import { X } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { Textarea } from "@/components/ui/opex/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { daysIn, hoursOf, isDate, momentOf } from "../../../arcs/calendar"
import { ARC_LIMITS as L, HOURS_IN_DAY } from "../../../arcs/constants"
import type { JournalEntryKind } from "../../../journal/constants"
import { EntryPicker, type PickedEntry } from "../../journal/EntryPicker"
import { JournalMentionBadge } from "../../journal/entity/JournalMentionBadge"
import { useArcs } from "./arcs-context"
import { Field } from "./DurationField"

export { DurationField, Field } from "./DurationField"

export function TextField({ label, value, onChange, max = L.text, rows, placeholder, hint }: { label: string; value: string; onChange: (value: string) => void; max?: number; /** Ausente: uma linha só. */ rows?: number; placeholder?: string; hint?: string }) {
    const id = useId()
    const props = { id, value, maxLength: max, placeholder, onChange: (event: { target: { value: string } }) => onChange(event.target.value) }
    return (
        <Field label={label} hint={hint} htmlFor={id}>
            {rows ? <Textarea rows={rows} {...props} /> : <Input {...props} />}
        </Field>
    )
}

const NONE = "none"
/** Escolha de uma lista com a opção de não escolher. */
export function OptionalSelect({ label, value, none, options, onChange }: { label: string; value: string | null; none: string; options: readonly { id: string; title: string }[]; onChange: (id: string | null) => void }) {
    return (
        <Field label={label}>
            <Select value={value ?? NONE} onValueChange={(next) => onChange(next === NONE ? null : next)}>
                <SelectTrigger aria-label={label}>
                    <SelectValue />
                </SelectTrigger>
                <SelectContent>
                    <SelectItem value={NONE}>{none}</SelectItem>
                    {options.map((option) => (
                        <SelectItem key={option.id} value={option.id}>
                            {option.title}
                        </SelectItem>
                    ))}
                </SelectContent>
            </Select>
        </Field>
    )
}

const integer = (text: string) => (/^-?\d+$/.test(text.trim()) ? Number(text) : null)

/** Uma data da história. Nulo enquanto o que está escrito não existe no calendário. Sem calendário, conta os dias desde o começo. */
export function StoryDateField({ label, value, onChange }: { label: string; value: number | null; onChange: (hours: number | null) => void }) {
    const { data } = useArcs()
    const calendar = data.calendar.value
    const id = useId()
    const [form, setForm] = useState(() => {
        const at = calendar && momentOf(calendar, value ?? data.now)
        return { day: at ? String(at.day) : String(Math.floor((value ?? data.now) / HOURS_IN_DAY)), period: at?.period ?? 0, year: at ? String(at.year) : "", hour: value === null ? 0 : (at?.hour ?? 0) }
    })
    const change = (patch: Partial<typeof form>) => {
        const next = { ...form, ...patch }
        setForm(next)
        const [day, year] = [integer(next.day), integer(next.year)]
        if (!calendar) return onChange(day === null ? null : day * HOURS_IN_DAY)
        const date = day === null || year === null ? null : { day, year, period: next.period }
        onChange(date && isDate(calendar, date) ? hoursOf(calendar, date, next.hour) : null)
    }
    if (!calendar)
        return (
            <Field label={label} htmlFor={id} hint="Dias desde o começo da campanha. Com um calendário, você escolhe a data.">
                <Input id={id} inputMode="numeric" className="w-28" value={form.day} onChange={(event) => change({ day: event.target.value })} />
            </Field>
        )
    const year = integer(form.year)
    const days = year === null ? calendar.periods[form.period]!.days : daysIn(calendar, year, form.period)
    return (
        <Field label={label} hint={value === null ? `Escolha um dia de 1 a ${days} e o ano.` : undefined}>
            <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_6rem] gap-2">
                <Input inputMode="numeric" aria-label={`${label}: dia`} value={form.day} onChange={(event) => change({ day: event.target.value })} />
                <Select value={String(form.period)} onValueChange={(period) => change({ period: Number(period) })}>
                    <SelectTrigger aria-label={`${label}: mês`}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {calendar.periods.map((period, i) => (
                            <SelectItem key={i} value={String(i)}>
                                {period.name}
                            </SelectItem>
                        ))}
                    </SelectContent>
                </Select>
                <Input inputMode="numeric" aria-label={`${label}: ano`} value={form.year} onChange={(event) => change({ year: event.target.value })} />
            </div>
        </Field>
    )
}

/** Uma entrada do diário citada: abre a prévia dela. */
export function EntryRef({ id }: { id: string }) {
    const { campaign, entries } = useArcs()
    const entry = entries.get(id)
    return entry ? <JournalMentionBadge campaignId={campaign.id} id={id} kind={entry.kind} label={entry.title} /> : <span className="text-xs text-white/50">Registro removido</span>
}

/** Um item do plano ligado: abre-o na linha do tempo. */
export function PlanRef({ id }: { id: string }) {
    const { data, navigation } = useArcs()
    const node = data.nodes.find((row) => row.id === id)
    if (!node) return null
    return (
        <button type="button" onClick={() => navigation.go({ area: "linha-do-tempo", item: id })} className="block max-w-full break-words rounded text-left text-xs text-white/60 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
            No plano: {node.title}
        </button>
    )
}

/** Uma ou várias entradas do diário. */
export function EntriesField({ label, hint, value, onChange, kinds, max = 1, placeholder }: { label: string; hint?: string; value: readonly string[]; onChange: (ids: string[]) => void; kinds?: readonly JournalEntryKind[]; max?: number; placeholder?: string }) {
    const { campaign, entries } = useArcs()
    const [picked, setPicked] = useState<ReadonlyMap<string, PickedEntry>>(new Map())
    return (
        <Field label={label} hint={hint}>
            {value.length > 0 && (
                <ul className="flex flex-wrap gap-1.5" aria-label={label}>
                    {value.map((id) => {
                        const title = (picked.get(id) ?? entries.get(id))?.title ?? "Registro removido"
                        return (
                            <li key={id} className="inline-flex max-w-full items-center gap-1 rounded-full border border-white/15 bg-white/[0.04] py-0.5 pl-2.5 pr-0.5 text-xs text-white/85">
                                <span className="truncate">{title}</span>
                                <button type="button" aria-label={`Tirar ${title}`} className="grid size-6 shrink-0 place-items-center rounded-full text-white/60 hover:bg-white/10 hover:text-white pointer-coarse:size-9" onClick={() => onChange(value.filter((row) => row !== id))}>
                                    <X className="size-3" aria-hidden />
                                </button>
                            </li>
                        )
                    })}
                </ul>
            )}
            {value.length < max && (
                <EntryPicker
                    campaignId={campaign.id}
                    value={null}
                    exclude={[...value]}
                    kinds={kinds}
                    placeholder={placeholder}
                    onChange={(entry) => {
                        if (!entry) return
                        setPicked((now) => new Map(now).set(entry.id, entry))
                        onChange([...value, entry.id])
                    }}
                />
            )}
        </Field>
    )
}

/** Quantos segmentos, para a frente ou para trás. */
export function StepField({ label, value, onChange, max }: { label: string; value: number; onChange: (value: number) => void; max: number }) {
    const back = value < 0
    return (
        <Field label={label}>
            <div className="flex flex-wrap items-center gap-2">
                <OptionTabs
                    aria-label={`${label}: direção`}
                    options={[
                        { value: "on", label: "Avança" },
                        { value: "back", label: "Recua" },
                    ]}
                    value={back ? "back" : "on"}
                    onChange={(next) => onChange(next === "back" ? -Math.abs(value) : Math.abs(value))}
                />
                <Counter label="segmentos" value={Math.abs(value)} min={1} max={max} onChange={(count) => onChange(back ? -count : count)} />
            </div>
        </Field>
    )
}

export function Counter({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
    return (
        <div role="group" aria-label={label} className="flex items-center gap-1">
            <Button type="button" size="icon" variant="outline" aria-label={`Menos ${label}`} disabled={value <= min} onClick={() => onChange(value - 1)}>
                −
            </Button>
            <span aria-live="polite" className="w-8 text-center text-sm font-semibold tabular-nums text-white">
                {value}
            </span>
            <Button type="button" size="icon" variant="outline" aria-label={`Mais ${label}`} disabled={value >= max} onClick={() => onChange(value + 1)}>
                +
            </Button>
            <span className="text-xs text-white/60">{label}</span>
        </div>
    )
}
