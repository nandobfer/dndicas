"use client"

import { BookOpen, CircleHelp, Quote, ShieldCheck, Waypoints, type LucideIcon } from "lucide-react"
import { GlassPopover, GlassPopoverContent, GlassPopoverTrigger } from "@/components/ui/glass-popover"
import { cn } from "@/lib/utils"
import { HISTORY_CERTAINTY_HINTS, HISTORY_CERTAINTY_LABELS, HISTORY_STATUS_LABELS, type HistoryCertainty } from "../../../history/constants"
import type { HistoryItemDto } from "../../../history/dto"
import { effective, historySourceKey, sourceId, type HistorySource } from "../../../history/types"
import { certaintyOf, needsAnswer, type SessionPlace } from "../../../history/view"
import { playDate, UNKNOWN_DATE } from "../../../play/when"
import { useHistory } from "./history-context"

export const chip = "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium"
const AMBER = "border-amber-400/40 bg-amber-500/10 text-amber-100"
export const notice = "flex items-start gap-1.5 rounded-lg border border-amber-400/25 bg-amber-500/10 p-2 text-xs text-amber-100"
export const card = (selected: boolean, item: Pick<HistoryItemDto, "status">) => cn("rounded-2xl border bg-white/[0.03]", selected ? "border-primary/60" : "border-white/10", item.status === "rejected" && "opacity-55")

const CERTAINTY: Record<HistoryCertainty, [LucideIcon, string]> = {
    confirmed: [ShieldCheck, "border-emerald-400/35 bg-emerald-500/10 text-emerald-100"],
    inferred: [Waypoints, "border-sky-400/35 bg-sky-500/10 text-sky-100"],
    unknown: [CircleHelp, "border-dashed border-amber-400/45 bg-amber-500/10 text-amber-100"],
}
export function CertaintyBadge({ item }: { item: HistoryItemDto }) {
    const certainty = certaintyOf(item)
    const [Icon, tone] = CERTAINTY[certainty]
    return (
        <span className={cn(chip, tone)} title={HISTORY_CERTAINTY_HINTS[certainty]}>
            <Icon className="size-3" aria-hidden /> {HISTORY_CERTAINTY_LABELS[certainty]}
        </span>
    )
}

export function StatusBadge({ item }: { item: HistoryItemDto }) {
    const [text, tone] = item.update
        ? ["Atualização sugerida", AMBER]
        : item.status === "approved"
          ? [item.kind === "contradiction" ? "Resolvida" : item.applied?.uncertain ? "Aprovado sem certeza" : HISTORY_STATUS_LABELS.approved, "border-emerald-400/35 bg-emerald-500/10 text-emerald-100"]
          : needsAnswer(item)
            ? ["Falta decidir", AMBER]
            : [HISTORY_STATUS_LABELS[item.status], item.status === "rejected" ? "border-white/15 text-white/50" : "border-white/20 text-white/75"]
    return <span className={cn(chip, tone)}>{text}</span>
}

/** Data da sessão sem parecer mais certa do que é. */
export function sessionDate(item: HistoryItemDto, places: readonly SessionPlace[]): string {
    const { when, at, play } = effective(item)
    const shown = places.find((row) => row.id === item.id)?.at ?? at
    if (when) return shown === null ? UNKNOWN_DATE : playDate(shown, when, String)
    return play && shown !== null ? new Date(shown).toLocaleDateString("pt-BR") : UNKNOWN_DATE
}

const KIND_NAMES: Record<HistorySource["kind"], string> = { material: "Material", entry: "Diário", play: "Sessão", analysis: "Análise de sessão", note: "Nota" }
const GONE: Record<HistorySource["kind"], string> = { material: "Material excluído", entry: "Entrada excluída", play: "Sessão removida", analysis: "Gravação removida", note: "Nota excluída" }

export function SourceList({ sources, label = "Fontes" }: { sources: readonly HistorySource[]; label?: string }) {
    const { dto, openSource } = useHistory()
    return (
        <ul aria-label={label} className="space-y-2">
            {sources.map((source) => {
                const title = dto.sources.titles[`${source.kind}:${sourceId(source)}`]
                const place = source.kind === "material" ? (dto.sources.labels[`${source.materialId}:${source.version}:${source.part}`] ?? `Parte ${source.part}`) : KIND_NAMES[source.kind]
                return (
                    <li key={historySourceKey(source)} className="space-y-1.5 border-white/10 not-first:border-t not-first:pt-2">
                        <p className="text-xs font-medium text-white">
                            {title ?? GONE[source.kind]} <span className="font-normal text-white/60">· {place}</span>
                        </p>
                        <blockquote className="flex gap-1.5 text-xs leading-relaxed text-white/75">
                            <Quote className="mt-0.5 size-3 shrink-0 text-white/40" aria-hidden /> <span className="min-w-0 break-words">{source.quote}</span>
                        </blockquote>
                        {title && (source.kind === "material" || source.kind === "entry") && (
                            <button type="button" className="rounded text-xs font-medium text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60" onClick={() => openSource(source)}>
                                Abrir a fonte
                            </button>
                        )}
                    </li>
                )
            })}
        </ul>
    )
}

export function SourcesBadge({ sources }: { sources: readonly HistorySource[] }) {
    if (!sources.length) return <span className={cn(chip, "border-dashed border-white/25 text-white/60")}>Sem fonte</span>
    return (
        <GlassPopover>
            <GlassPopoverTrigger asChild>
                <button type="button" className={cn(chip, "border-white/20 text-white/75 transition-colors outline-none hover:border-white/60 focus-visible:ring-2 focus-visible:ring-primary/60 pointer-coarse:min-h-8 motion-reduce:transition-none")}>
                    <BookOpen className="size-3" aria-hidden /> {sources.length === 1 ? "1 fonte" : `${sources.length} fontes`}
                </button>
            </GlassPopoverTrigger>
            <GlassPopoverContent align="start" className="w-80 max-w-[90vw]">
                <div className="max-h-80 overflow-y-auto">
                    <SourceList sources={sources} />
                </div>
            </GlassPopoverContent>
        </GlassPopover>
    )
}

export function OpenTitle({ item }: { item: HistoryItemDto }) {
    const { open } = useHistory()
    return (
        <button type="button" data-history={item.id} className="rounded text-left font-semibold text-white outline-none underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-primary/60" onClick={() => open(item.id)}>
            {effective(item).title}
        </button>
    )
}

export const Prose = ({ children, className }: { children: string; className?: string }) => <p className={cn("whitespace-pre-line break-words text-sm leading-relaxed text-white/80", className)}>{children}</p>
