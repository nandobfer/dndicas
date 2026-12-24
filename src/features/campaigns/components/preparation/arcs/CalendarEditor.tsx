"use client"

import { Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { Input } from "@/components/ui/opex/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/core/ui/select"
import { CALENDAR_PRESETS, storyDate, type CalendarPeriod, type StoryCalendar } from "../../../arcs/calendar"
import { ARC_LIMITS as L } from "../../../arcs/constants"
import { calendarSchema } from "../../../arcs/schema"
import { CheckboxField } from "../../CheckboxField"
import { FormDialog, useForm } from "./arc-dialog"
import { Field, TextField } from "./arcs-fields"
import { useArcs } from "./arcs-context"

const integer = (text: string, or: number) => (/^-?\d+$/.test(text.trim()) ? Number(text) : or)
function NumberField({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
    return <Input inputMode="numeric" aria-label={label} defaultValue={String(value)} onChange={(event) => onChange(integer(event.target.value, Number.NaN))} />
}
function Pick({ label, value, options, onChange }: { label: string; value: number; options: readonly string[]; onChange: (index: number) => void }) {
    return (
        <Select value={String(value)} onValueChange={(next) => onChange(Number(next))}>
            <SelectTrigger aria-label={label}>
                <SelectValue />
            </SelectTrigger>
            <SelectContent>
                {options.map((option, i) => (
                    <SelectItem key={i} value={String(i)}>
                        {option || `${i + 1}`}
                    </SelectItem>
                ))}
            </SelectContent>
        </Select>
    )
}

/** O índice depois que o item `gone` saiu da lista. */
const after = (index: number, gone: number) => Math.max(0, index > gone || (index === gone && index > 0) ? index - 1 : index)

/** Os meses, a semana e a data em que a campanha começou. As horas gravadas não mudam: só a forma de escrevê-las. */
export function CalendarEditor({ onClose }: { onClose: () => void }) {
    const { data, actions } = useArcs()
    const { value, revision } = data.calendar
    const { form, set, dirty } = useForm<{ calendar: StoryCalendar; preset: number }>(() => ({ calendar: value ?? CALENDAR_PRESETS[0]!.calendar, preset: 0 }))
    const { calendar } = form
    const change = (patch: Partial<StoryCalendar>) => set({ calendar: { ...calendar, ...patch } })
    const start = (patch: Partial<StoryCalendar["start"]>) => change({ start: { ...calendar.start, ...patch } })
    const period = (at: number, patch: Partial<CalendarPeriod>) => change({ periods: calendar.periods.map((row, i) => (i === at ? { ...row, ...patch } : row)) })
    const parsed = calendarSchema.safeParse(calendar)
    const message = parsed.success ? null : (parsed.error.issues[0]?.message ?? "")
    const problem = message === null ? null : /[.!]$/.test(message) ? message : "Confira os números do calendário."
    const marks = [{ title: "Data atual", at: data.now }, ...data.dates.flatMap(({ title, start: at }) => (at === null ? [] : [{ title, at }])).slice(0, 4)]
    const names = calendar.periods.map((row) => row.name)
    return (
        <FormDialog title="Calendário do mundo" description="Trocar o calendário não muda quanto tempo passou, só como as datas são escritas." dirty={dirty || !value} pending={actions.pending} problem={problem} submit="Salvar calendário" onSubmit={() => (parsed.success ? actions.run({ method: "put", path: "calendar", revision, body: parsed.data }) : Promise.resolve(false))} onClose={onClose}>
            <Field label="Começar de um modelo">
                <ul className="grid gap-2 sm:grid-cols-3">
                    {CALENDAR_PRESETS.map((preset, i) => (
                        <li key={preset.id}>
                            <button type="button" onClick={() => set({ calendar: preset.calendar, preset: form.preset + 1 })} className="h-full w-full rounded-lg border border-white/10 bg-white/[0.03] p-2.5 text-left transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary" data-index={i}>
                                <span className="block text-sm font-medium text-white">{preset.label}</span>
                                <span className="block text-xs text-white/60">{preset.hint}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            </Field>
            {/* Outro modelo refaz os campos numéricos, que guardam o próprio texto. */}
            <div key={form.preset} className="space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                    <TextField label="Nome" value={calendar.name} max={L.name} onChange={(name) => change({ name })} />
                    <TextField label="Era" value={calendar.era} max={L.name} placeholder="Ex.: DR" onChange={(era) => change({ era })} />
                </div>
                <Field label="Meses e dias especiais" hint="“Fora de mês” é um festival entre dois meses: não tem dia da semana.">
                    <ul className="space-y-2">
                        {calendar.periods.map((row, i) => (
                            <li key={`${calendar.periods.length}:${i}`} className="flex flex-wrap items-center gap-2">
                                <Input className="min-w-0 flex-1 basis-32" aria-label={`Nome do mês ${i + 1}`} value={row.name} maxLength={L.name} onChange={(event) => period(i, { name: event.target.value })} />
                                <div className="w-20">
                                    <NumberField label={`Dias de ${row.name}`} value={row.days} onChange={(days) => period(i, { days })} />
                                </div>
                                <CheckboxField className="text-xs" checked={row.loose} onChange={(loose) => period(i, { loose })}>
                                    Fora de mês
                                </CheckboxField>
                                <Button
                                    type="button"
                                    size="icon"
                                    variant="ghost"
                                    disabled={calendar.periods.length === 1}
                                    aria-label={`Tirar ${row.name}`}
                                    onClick={() => change({ periods: calendar.periods.filter((_, at) => at !== i), start: { ...calendar.start, period: after(calendar.start.period, i) }, leap: calendar.leap && { ...calendar.leap, period: after(calendar.leap.period, i) } })}
                                >
                                    <Trash2 aria-hidden />
                                </Button>
                            </li>
                        ))}
                    </ul>
                    {calendar.periods.length < L.periods && (
                        <Button type="button" size="sm" variant="outline" onClick={() => change({ periods: [...calendar.periods, { name: `Mês ${calendar.periods.length + 1}`, days: 30, loose: false }] })}>
                            <Plus aria-hidden /> Mês
                        </Button>
                    )}
                </Field>
                <Field label="Dias da semana" hint="Deixe sem nenhum se o seu mundo não tem semana.">
                    <ul className="grid gap-2 sm:grid-cols-2">
                        {calendar.weekdays.map((day, i) => (
                            <li key={i} className="flex items-center gap-1">
                                <Input aria-label={`Dia da semana ${i + 1}`} value={day} maxLength={L.name} onChange={(event) => change({ weekdays: calendar.weekdays.map((row, at) => (at === i ? event.target.value : row)) })} />
                                <Button type="button" size="icon" variant="ghost" aria-label={`Tirar ${day}`} onClick={() => change({ weekdays: calendar.weekdays.filter((_, at) => at !== i), start: { ...calendar.start, weekday: after(calendar.start.weekday, i) } })}>
                                    <Trash2 aria-hidden />
                                </Button>
                            </li>
                        ))}
                    </ul>
                    {calendar.weekdays.length < L.weekdays && (
                        <Button type="button" size="sm" variant="outline" onClick={() => change({ weekdays: [...calendar.weekdays, `Dia ${calendar.weekdays.length + 1}`] })}>
                            <Plus aria-hidden /> Dia da semana
                        </Button>
                    )}
                </Field>
                <CheckboxField checked={calendar.leap !== null} onChange={(on) => change({ leap: on ? { every: 4, except: null, unless: null, period: 0 } : null })}>
                    Tem ano bissexto
                </CheckboxField>
                {calendar.leap && (
                    <div className="grid grid-cols-2 gap-3">
                        <Field label="A cada quantos anos">
                            <NumberField label="A cada quantos anos" value={calendar.leap.every} onChange={(every) => change({ leap: { ...calendar.leap!, every } })} />
                        </Field>
                        <Field label="Mês que ganha um dia">
                            <Pick label="Mês que ganha um dia" value={calendar.leap.period} options={names} onChange={(period) => change({ leap: { ...calendar.leap!, period } })} />
                        </Field>
                    </div>
                )}
                <Field label="A campanha começou em">
                    <div className="grid grid-cols-[4.5rem_minmax(0,1fr)_6rem] gap-2">
                        <NumberField label="Dia inicial" value={calendar.start.day} onChange={(day) => start({ day })} />
                        <Pick label="Mês inicial" value={calendar.start.period} options={names} onChange={(period) => start({ period })} />
                        <NumberField label="Ano inicial" value={calendar.start.year} onChange={(year) => start({ year })} />
                    </div>
                </Field>
                {calendar.weekdays.length > 0 && (
                    <Field label="Dia da semana do começo">
                        <Pick label="Dia da semana do começo" value={calendar.start.weekday} options={calendar.weekdays} onChange={(weekday) => start({ weekday })} />
                    </Field>
                )}
            </div>
            {value && dirty && parsed.success && (
                <section aria-label="Como as datas ficam" className="space-y-1 rounded-lg border border-white/10 bg-white/[0.03] p-3 text-xs">
                    <h4 className="font-medium text-white">Como as datas ficam</h4>
                    <ul className="space-y-1 text-white/70">
                        {marks.map((mark, i) => (
                            <li key={i} className="break-words">
                                {mark.title}: {storyDate(value, mark.at)} → <span className="text-white">{storyDate(parsed.data, mark.at)}</span>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </FormDialog>
    )
}
