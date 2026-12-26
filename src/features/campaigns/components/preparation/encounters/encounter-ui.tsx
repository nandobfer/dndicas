"use client"

import { useId, useState, type ReactNode } from "react"
import { AlertTriangle, CircleAlert } from "lucide-react"
import { Input } from "@/components/ui/opex/input"
import { Label } from "@/components/ui/opex/label"
import { Textarea } from "@/components/ui/opex/textarea"
import { cn } from "@/lib/utils"
import { RATING_LABELS, type Rating } from "../../../encounters/constants"
import type { EncounterDto } from "../../../encounters/dto"
import { isProblem, type Issue } from "../../../encounters/placement"
import { issueText } from "../../../encounters/view"
import type { EncounterActions } from "../../../hooks/useCampaignEncounters"

export interface PanelProps {
    dto: EncounterDto
    actions: EncounterActions
    /** Pode mudar o plano agora. */
    editable: boolean
}

const RATING_TONE: Record<Rating, string> = {
    below: "border-white/20 text-white/70",
    low: "border-emerald-400/40 text-emerald-200",
    moderate: "border-sky-400/40 text-sky-200",
    high: "border-amber-400/50 text-amber-200",
    above: "border-red-400/50 text-red-200",
}
export function RatingBadge({ rating, className }: { rating: Rating | null; className?: string }) {
    return <span className={cn("inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold", rating ? RATING_TONE[rating] : "border-white/20 text-white/60", className)}>{rating ? RATING_LABELS[rating] : "Sem dados para dizer"}</span>
}

/** Problemas primeiro, depois os avisos. */
export function IssueList({ issues, label }: { issues: readonly Issue[]; label: string }) {
    if (!issues.length) return null
    const rows = [...issues].sort((a, b) => Number(isProblem(b)) - Number(isProblem(a)))
    return (
        <ul aria-label={label} className="space-y-1 text-sm">
            {rows.map((issue, i) => (
                <li key={`${issue.kind}:${issue.key}:${i}`} className={cn("flex items-start gap-2", isProblem(issue) ? "text-red-200" : "text-amber-200")}>
                    {isProblem(issue) ? <CircleAlert className="mt-0.5 size-4 shrink-0" aria-label="Problema" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-label="Aviso" />}
                    <span className="min-w-0 break-words">{issueText(issue)}</span>
                </li>
            ))}
        </ul>
    )
}

/** Texto que se grava ao sair do campo. Se a gravação falhar, o que foi digitado continua na tela. */
export function SavedText({ label, value, unsaved, onWrite, onSave, max, multiline, placeholder, disabled, required }: { label: string; value: string; /** O que ficou sem gravar antes de o campo sair da tela. */ unsaved?: string; /** Cada mudança do texto, gravada ou não. */ onWrite?: (text: string) => void; onSave: (text: string) => Promise<boolean>; max: number; multiline?: boolean; placeholder?: string; disabled?: boolean; required?: boolean }) {
    const id = useId()
    const [text, show] = useState(unsaved ?? value)
    const [seen, see] = useState(value)
    if (seen !== value) {
        see(value)
        // O que está sendo escrito vence a atualização que chega.
        if (text === seen) show(value)
    }
    const write = (next: string) => {
        show(next)
        onWrite?.(next)
    }
    const field = {
        id,
        value: text,
        maxLength: max,
        placeholder,
        disabled,
        onBlur: () => {
            const next = text.trim()
            if (required && !next) return write(value)
            if (next !== value) void onSave(next)
        },
    }
    return (
        <div className="min-w-0 space-y-1">
            <Label htmlFor={id}>{label}</Label>
            {multiline ? <Textarea {...field} rows={2} onChange={(event) => write(event.target.value)} /> : <Input {...field} onChange={(event) => write(event.target.value)} />}
        </div>
    )
}

export function Panel({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
    const id = useId()
    return (
        <section aria-labelledby={id} className="min-w-0 space-y-3 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
            <div className="flex flex-wrap items-center gap-2">
                <h4 id={id} className="mr-auto text-sm font-semibold text-white">
                    {title}
                </h4>
                {aside}
            </div>
            {children}
        </section>
    )
}
