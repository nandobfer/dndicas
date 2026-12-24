"use client"

import { useLayoutEffect, type ReactNode, type RefObject } from "react"
import { BookMarked, CalendarDays, ChevronDown, Clapperboard, Flag, MapPin, TriangleAlert, Zap, type LucideIcon } from "lucide-react"
import { SearchPicker } from "@/components/ui/opex/search-picker"
import { cn } from "@/lib/utils"
import { KIND_ICONS } from "../../../journal/entity-visuals"
import type { JournalMentionDto } from "../../../journal/types"
import { PLAN_KIND_LABELS, PLAN_KIND_PLURALS, PLAN_KINDS, type PlanKind } from "../../../plan/constants"
import type { PlanNode } from "../../../plan/types"
import { PLAN_STAGE_LABELS, type PlanStage, type PlanSummary } from "../../../plan/view"
import { useTimeline, useTimelineChapters } from "./timeline-context"

export const PLAN_ICONS: Record<PlanKind, LucideIcon> = { chapter: BookMarked, session: CalendarDays, scene: Clapperboard, event: Zap, milestone: Flag }
export const NEW_TITLES: Record<PlanKind, string> = { chapter: "Novo capítulo", session: "Nova sessão", scene: "Nova cena", event: "Novo acontecimento", milestone: "Novo marco" }

/** Contorno de cada estado: cheio no que aconteceu, cheio e suave no preparado, tracejado no sugerido. */
export const STAGE_BORDERS: Record<PlanStage, string> = { lived: "border-solid border-emerald-300/70", prepared: "border-solid border-white/30", suggested: "border-dashed border-white/30" }

export function StageBadge({ stage, className }: { stage: PlanStage; className?: string }) {
    return (
        <span className={cn("inline-flex shrink-0 items-center rounded-full border px-[0.6em] py-[0.1em] text-[0.85em] font-medium", STAGE_BORDERS[stage], stage === "lived" ? "bg-emerald-500/20 text-emerald-100" : "text-white/70", className)}>{PLAN_STAGE_LABELS[stage]}</span>
    )
}

export function NowBadge({ className }: { className?: string }) {
    return (
        <span className={cn("inline-flex shrink-0 items-center gap-[0.3em] rounded-full bg-primary px-[0.6em] py-[0.1em] text-[0.85em] font-semibold text-primary-foreground", className)}>
            <MapPin className="size-[1em]" aria-hidden /> Agora
        </span>
    )
}

export function IssueMark({ count }: { count: number }) {
    return count ? <TriangleAlert className="size-[1.2em] shrink-0 text-amber-300" role="img" aria-label={`${count} ${count === 1 ? "aviso" : "avisos"}`} /> : null
}

export const countsText = (counts: PlanSummary["counts"]) =>
    PLAN_KINDS.flatMap((kind) => (counts[kind] ? `${counts[kind]} ${counts[kind] === 1 ? PLAN_KIND_LABELS[kind].toLowerCase() : PLAN_KIND_PLURALS[kind]}` : [])).join(" · ")

/** Retratos de quem aparece, em `em`: acompanham o tamanho do texto em volta. */
export function Cast({ ids, max = 5, className }: { ids: readonly string[]; max?: number; className?: string }) {
    const { entries } = useTimeline()
    const known = ids.flatMap((id) => entries.get(id) ?? [])
    if (!known.length) return null
    return (
        <span className={cn("flex items-center", className)}>
            {known.slice(0, max).map((entry) => (
                <Portrait key={entry.id} entry={entry} className="-ml-[0.4em] size-[2.1em] first:ml-0" />
            ))}
            {known.length > max && <span className="ml-[0.4em] text-white/60">+{known.length - max}</span>}
        </span>
    )
}

export function Portrait({ entry, className }: { entry: JournalMentionDto; className?: string }) {
    const Icon = KIND_ICONS[entry.kind]
    return entry.portraitUrl ? (
        // eslint-disable-next-line @next/next/no-img-element -- retratos privados exigem a sessão do participante.
        <img src={entry.portraitUrl} alt={entry.title} title={entry.title} draggable={false} className={cn("rounded-full border border-black/60 object-cover", className)} />
    ) : (
        <span title={entry.title} role="img" aria-label={entry.title} className={cn("grid place-items-center rounded-full border border-black/60 bg-zinc-700 text-white/80", className)}>
            <Icon className="size-1/2" aria-hidden />
        </span>
    )
}

interface PlanItemOption {
    id: string
    title: string
    trail: string
    kind: PlanKind
}
const OPTION_KEYS: (keyof PlanItemOption)[] = ["title", "trail"]

/** Escolhe um item do plano pela busca, mostrando onde ele está. */
export function PlanItemSelect({ value, onChange, accepts, label, placeholder = "Escolha um item…", disabled = false }: { value: string | null; onChange: (id: string) => void; accepts?: (node: PlanNode) => boolean; label: string; placeholder?: string; disabled?: boolean }) {
    const { tree } = useTimeline()
    const items = tree.sequence.filter((node) => accepts?.(node) ?? true).map((node): PlanItemOption => ({ id: node.id, title: node.title, kind: node.kind, trail: tree.ancestorsOf(node.id).map((parent) => parent.title).reverse().join(" › ") }))
    const chosen = value ? tree.byId.get(value) : undefined
    return (
        <SearchPicker
            modal
            disabled={disabled}
            items={items}
            getKey={(item) => item.id}
            searchKeys={OPTION_KEYS}
            selectedKey={value}
            onPick={(item) => onChange(item.id)}
            searchLabel="Buscar item do plano"
            listLabel={label}
            emptyText="Nenhum item disponível"
            emptySearchText="Nenhum item encontrado"
            contentClassName="z-[10001] w-[max(var(--radix-popover-trigger-width),16rem)] max-w-[calc(100vw-1rem)]"
            renderItem={(item) => {
                const Icon = PLAN_ICONS[item.kind]
                return (
                    <span className="flex min-w-0 flex-1 items-center gap-2">
                        <Icon className="size-4 shrink-0 text-primary" aria-hidden />
                        <span className="min-w-0">
                            <span className="block break-words">{item.title}</span>
                            <span className="block truncate text-xs text-white/50">{item.trail || PLAN_KIND_LABELS[item.kind]}</span>
                        </span>
                    </span>
                )
            }}
            trigger={
                <button type="button" aria-label={label} className="flex h-9 w-full items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 text-left text-sm shadow-sm transition-colors hover:border-primary/60 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary disabled:opacity-50">
                    <span className={cn("min-w-0 truncate", !chosen && "text-muted-foreground")}>{chosen?.title ?? placeholder}</span>
                    <ChevronDown className="size-4 shrink-0 opacity-50" aria-hidden />
                </button>
            }
        />
    )
}

const GROW = { ms: 520, step: 70, most: 700 }
/** O que acabou de entrar num capítulo sai de dentro dele até o seu lugar, um depois do outro; o que só mudou acende no lugar. Com movimento reduzido, já aparece no lugar. */
export function useGrow(ref: RefObject<HTMLElement | null>, id: string, from: { x: number; y: number }): true | undefined {
    const growth = useTimelineChapters()?.growth
    const order = growth?.order.get(id)
    useLayoutEffect(() => {
        const element = ref.current
        if (order === undefined || !element?.animate || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return
        const animation = element.animate(growth?.pulse ? [{}, { filter: "brightness(1.6)", transform: "scale(1.04)" }, {}] : [{ opacity: 0, transform: `translate(${from.x}px, ${from.y}px) scale(0.35)` }, {}], { duration: GROW.ms, delay: Math.min(GROW.most, order * GROW.step), easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "backwards" })
        return () => animation.cancel()
        // O ponto de partida é o do momento em que o item entrou.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [order])
    return order === undefined ? undefined : true
}

export function Section({ title, hint, children, className }: { title: string; hint?: string; children: ReactNode; className?: string }) {
    return (
        <section aria-label={title} className={cn("space-y-2 border-t border-white/10 pt-3", className)}>
            <h4 className="text-xs font-semibold text-white/80">{title}</h4>
            {hint && <p className="text-xs text-white/50">{hint}</p>}
            {children}
        </section>
    )
}
