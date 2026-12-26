"use client"

import { useEffect, useId, useRef, useState } from "react"
import { ChevronDown } from "lucide-react"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { cn } from "@/lib/utils"
import { CAMPAIGN_FORMAT_HINTS, CAMPAIGN_FORMAT_LABELS, CAMPAIGN_FORMATS, GROUP_EXPERIENCE_LABELS, GROUP_EXPERIENCES, type CampaignFormat } from "../format/constants"
import { hasDetails, playTimeText, readDraft, type FormatDraft, type FormatErrors } from "../format/view"
import { useOtherFocus } from "./use-other-focus"
import { DurationField } from "./preparation/chapters/DurationField"

const FORMATS = CAMPAIGN_FORMATS.map((value) => ({ value, label: CAMPAIGN_FORMAT_LABELS[value] }))
const USUAL = ["1", "2", "3", "4"]
const [OTHER, UNKNOWN] = ["outra", "nao-sei"]
const EXPERIENCES = [...GROUP_EXPERIENCES.map((value) => ({ value: value as string, label: GROUP_EXPERIENCE_LABELS[value] })), { value: UNKNOWN, label: "Não sei" }]

/** Campanha ou One-shot (DND-167). `note` diz o que a troca faz com o que já existe. */
export function FormatSelector({ value, onChange, note }: { value: CampaignFormat; onChange: (value: CampaignFormat) => void; note?: string }) {
    const id = useId()
    return (
        <div className="space-y-1.5">
            <p id={id} className="text-xs font-semibold">
                Formato
            </p>
            <OptionTabs aria-labelledby={id} options={FORMATS} value={value} onChange={onChange} />
            <p className="text-xs text-muted-foreground">
                {CAMPAIGN_FORMAT_HINTS[value]}
                {note && ` ${note}`}
            </p>
        </div>
    )
}

function SessionsField({ value, error, onChange }: { value: string | null; error?: string; onChange: (value: string | null) => void }) {
    const id = useId()
    const [other, setOther] = useState(false)
    const { field, focusField } = useOtherFocus()
    const choice = value === null ? UNKNOWN : other || !USUAL.includes(value) ? OTHER : value
    return (
        <div className="min-w-0 space-y-1.5">
            <span id={id} className="block text-sm font-medium text-white">
                Quantas sessões
            </span>
            <div className="flex flex-wrap items-center gap-2">
                <OptionTabs
                    aria-labelledby={id}
                    value={choice}
                    options={[...USUAL.map((count) => ({ value: count, label: count })), { value: OTHER, label: "Outra" }, { value: UNKNOWN, label: "Não sei" }]}
                    onChange={(next) => {
                        setOther(next === OTHER)
                        if (next !== OTHER) onChange(next === UNKNOWN ? null : next)
                        else if (choice !== OTHER) onChange("")
                    }}
                    onConfirm={(next) => next === OTHER && focusField()}
                />
                {choice === OTHER && <Input ref={field} className="h-9 w-28" inputMode="numeric" aria-label="Número de sessões" aria-invalid={!!error} placeholder="Ex.: 6" value={value ?? ""} onChange={(event) => onChange(event.target.value)} />}
            </div>
            {error && (
                <p role="alert" className="text-xs text-amber-200">
                    {error}
                </p>
            )}
        </div>
    )
}

/**
 * O que o mestre prevê para o jogo. Tudo opcional: o que ele não souber fica "Não sei". `expanded`: à vista também na
 * campanha convencional.
 */
export function FormatFields({ value, onChange, errors, note, expanded = false, hint }: { value: FormatDraft; onChange: (value: FormatDraft) => void; errors: FormatErrors | null; note?: string; expanded?: boolean; hint?: string }) {
    const id = useId()
    const [more, setMore] = useState(() => hasDetails(value))
    const box = useRef<HTMLDivElement>(null)
    const failed = !!errors && Object.keys(errors).length > 0
    const optional = value.format === "campaign" && !expanded
    const open = !optional || more || failed
    // Quem enviou com um campo pela metade cai nele.
    useEffect(() => {
        if (errors) box.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus()
    }, [errors])
    const set = (change: Partial<FormatDraft>) => {
        // Corrigir o erro não fecha o que ele abriu.
        if (failed) setMore(true)
        onChange({ ...value, ...change })
    }
    const read = readDraft(value)
    const time = read.value && read.value.defaults.sessions !== null ? playTimeText(read.value.defaults) : null
    return (
        <div className="space-y-4">
            <FormatSelector
                value={value.format}
                note={note}
                onChange={(format) => {
                    // O que já foi digitado continua à vista em qualquer formato.
                    setMore(more || hasDetails(value))
                    set({ format })
                }}
            />
            {optional && (
                <button type="button" aria-expanded={open} aria-controls={`${id}-details`} onClick={() => setMore(!open)} className="flex items-center gap-1.5 rounded text-sm font-medium text-white/80 outline-none hover:text-white focus-visible:ring-2 focus-visible:ring-primary/60">
                    <ChevronDown className={cn("size-4 transition-transform motion-reduce:transition-none", open && "rotate-180")} aria-hidden /> Detalhes do jogo (opcional)
                </button>
            )}
            {/* Escondido, e não desmontado: a duração pela metade não se perde. */}
            <div ref={box} id={`${id}-details`} role="group" aria-label="Detalhes do jogo" hidden={!open} className="space-y-4">
                <SessionsField value={value.sessions} error={errors?.sessions} onChange={(sessions) => set({ sessions })} />
                <DurationField value={value.minutes} error={errors?.minutes} unknown={hint ? undefined : "Dá para definir depois, em Editar."} onChange={(minutes) => set({ minutes, pending: false })} onPending={(pending) => set({ pending })} />
                {hint && <p className="text-xs text-white/60">{hint}</p>}
                {time && <p className="text-sm text-white/80">{time}</p>}
                <div className="grid gap-3 sm:grid-cols-2">
                    <Field id={`${id}-players`} label="Quantos jogadores" error={errors?.players}>
                        <Input id={`${id}-players`} inputMode="numeric" placeholder="Não sei" aria-invalid={!!errors?.players} value={value.players} onChange={(event) => set({ players: event.target.value })} />
                    </Field>
                    <Field id={`${id}-level`} label="Nível dos personagens" error={errors?.level}>
                        <Input id={`${id}-level`} inputMode="numeric" placeholder="Não sei" aria-invalid={!!errors?.level} value={value.level} onChange={(event) => set({ level: event.target.value })} />
                    </Field>
                </div>
                <div className="space-y-1.5">
                    <p id={`${id}-experience`} className="text-sm font-medium text-white">
                        Experiência do grupo
                    </p>
                    <OptionTabs aria-labelledby={`${id}-experience`} options={EXPERIENCES} value={value.experience ?? UNKNOWN} onChange={(next) => set({ experience: GROUP_EXPERIENCES.find((known) => known === next) ?? null })} />
                </div>
            </div>
        </div>
    )
}
