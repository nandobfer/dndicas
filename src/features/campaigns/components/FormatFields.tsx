"use client"

import { useEffect, useId, useRef, useState } from "react"
import { ChevronDown } from "lucide-react"
import { Field } from "@/components/ui/opex/field"
import { Input } from "@/components/ui/opex/input"
import { OptionTabs } from "@/components/ui/opex/option-tabs"
import { cn } from "@/lib/utils"
import { CAMPAIGN_FORMAT_HINTS, CAMPAIGN_FORMAT_LABELS, CAMPAIGN_FORMATS, GROUP_EXPERIENCE_LABELS, GROUP_EXPERIENCES, type CampaignFormat } from "../format/constants"
import { campaignDefaultsSchema } from "../format/schema"
import { hasDetails, playTimeText, readDraft, type FormatDraft, type FormatErrors, type FormatField } from "../format/view"
import { useOtherFocus } from "./use-other-focus"
import { DurationField } from "./preparation/chapters/DurationField"

const FORMATS = CAMPAIGN_FORMATS.map((value) => ({ value, label: CAMPAIGN_FORMAT_LABELS[value] }))
const USUAL = ["1", "2", "3", "4"]
const [OTHER, UNKNOWN] = ["outra", "nao-sei"]
const EXPERIENCES = [...GROUP_EXPERIENCES.map((value) => ({ value: value as string, label: GROUP_EXPERIENCE_LABELS[value] })), { value: UNKNOWN, label: "Não sei" }]

/** Campanha ou One-shot (DND-167). Nulo: ainda por escolher. `note` diz o que a troca faz com o que já existe. */
export function FormatSelector({ value, onChange, note }: { value: CampaignFormat | null; onChange: (value: CampaignFormat) => void; note?: string }) {
    const id = useId()
    return (
        <div className="space-y-1.5">
            <p id={id} className="text-xs font-semibold">
                Formato
            </p>
            <OptionTabs aria-labelledby={id} options={FORMATS} value={value ?? ("" as CampaignFormat)} onChange={onChange} />
            <p className="text-xs text-muted-foreground">
                {value && CAMPAIGN_FORMAT_HINTS[value]}
                {note && ` ${note}`}
            </p>
        </div>
    )
}

/** `onPick`: o que foi escolhido nas opções prontas, quando quem usa trata a digitação à parte. */
function SessionsField({ value, error, disabled = false, onChange, onPick = onChange, onCommit }: { value: string | null; error?: string; disabled?: boolean; onChange: (value: string | null) => void; onPick?: (value: string | null) => void; onCommit?: () => void }) {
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
                    disabled={disabled}
                    value={choice}
                    options={[...USUAL.map((count) => ({ value: count, label: count })), { value: OTHER, label: "Outra" }, { value: UNKNOWN, label: "Não sei" }]}
                    onChange={(next) => {
                        setOther(next === OTHER)
                        if (next !== OTHER) onPick(next === UNKNOWN ? null : next)
                        else if (choice !== OTHER) onPick("")
                    }}
                    onConfirm={(next) => next === OTHER && focusField()}
                />
                {choice === OTHER && <Input ref={field} className="h-9 w-28" inputMode="numeric" aria-label="Número de sessões" aria-invalid={!!error} placeholder="Ex.: 6" disabled={disabled} value={value ?? ""} onChange={(event) => onChange(event.target.value)} onBlur={onCommit} onKeyDown={(event) => {
                    if (event.key !== "Enter" || !onCommit) return
                    event.preventDefault()
                    onCommit()
                }} />}
            </div>
            {error && (
                <p role="alert" className="text-xs text-amber-200">
                    {error}
                </p>
            )}
        </div>
    )
}

/** O número de sessões que já vale: o digitado só sai daqui inteiro e válido (DND-169). `onPending` avisa quem vai enviar. */
export function SessionCountField({ value, disabled, error, onChange, onPending }: { value: number | null; disabled?: boolean; error?: string; onChange: (sessions: number | null) => void; onPending?: (pending: boolean) => void }) {
    const [typed, setTyped] = useState<string | null>(null)
    const read = campaignDefaultsSchema.shape.sessions.safeParse(typed?.trim() ? Number(typed) : null)
    const type = (next: string | null) => {
        setTyped(next)
        onPending?.(next !== null)
    }
    const set = (sessions: number | null) => {
        type(null)
        if (sessions !== value) onChange(sessions)
    }
    return (
        <SessionsField
            value={typed ?? (value === null ? null : String(value))}
            disabled={disabled}
            error={typed?.trim() && !read.success ? read.error.issues[0]!.message : error}
            onChange={type}
            onPick={(next) => (next === "" ? type("") : set(next === null ? null : Number(next)))}
            onCommit={() => typed?.trim() && read.success && set(read.data)}
        />
    )
}

/**
 * O que o mestre prevê para o jogo. Tudo opcional: o que ele não souber fica "Não sei". `expanded`: à vista também na
 * campanha convencional. `fields`: em que o mestre mexeu, mesmo que tenha escolhido o valor que já estava.
 */
export function FormatFields({ value, onChange, errors, note, expanded = false, hint }: { value: FormatDraft; onChange: (value: FormatDraft, fields: FormatField[]) => void; errors: FormatErrors | null; note?: string; expanded?: boolean; hint?: string }) {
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
        onChange({ ...value, ...change }, (Object.keys(change) as (keyof FormatDraft)[]).filter((key) => key !== "pending"))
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
                <DurationField value={value.minutes} error={errors?.minutes} unknown={hint ? undefined : "Dá para definir depois, em Editar."} onChange={(minutes) => set({ minutes, pending: false })} onKeep={() => set({ minutes: value.minutes, pending: false })} onPending={(pending) => set({ pending })} />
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
