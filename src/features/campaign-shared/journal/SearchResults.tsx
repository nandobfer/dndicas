"use client"

import { Fragment, useMemo, type ReactNode } from "react"
import type { LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"
import { accentInsensitivePattern, JOURNAL_QUERY_MIN } from "./search"

/** Peças visuais dos resultados da busca dos diários (grupo, linha e destaque do termo). */

/** Destaca o termo no texto (sem acento e sem caixa, como a busca do servidor). */
export function HighlightedText({ text, query, min = JOURNAL_QUERY_MIN }: { text: string; query: string; min?: number }) {
    const parts = useMemo(() => {
        if (query.trim().length < min) return [text]
        return text.split(new RegExp(`(${accentInsensitivePattern(query)})`, "gi"))
    }, [text, query, min])
    return (
        <>
            {parts.map((part, index) =>
                index % 2 === 1 ? (
                    <mark key={index} className="rounded bg-primary/30 px-0.5 text-white">
                        {part}
                    </mark>
                ) : (
                    <Fragment key={index}>{part}</Fragment>
                ),
            )}
        </>
    )
}

export interface JournalSearchGroup<T> {
    items: T[]
    hasMore: boolean
}

export function ResultGroupList<T>({ group, title, icon, color, testId, children, showHint = true }: { showHint?: boolean; group: JournalSearchGroup<T>; title: string; icon: LucideIcon; color: string; testId: string; children: (item: T) => ReactNode }) {
    if (group.items.length === 0) return null
    return (
        <ResultGroup title={`${title} (${group.items.length}${group.hasMore ? "+" : ""})`} icon={icon} color={color} testId={testId}>
            {group.items.map(children)}
            {showHint && group.hasMore && <li className="px-3 py-1 text-xs text-white/50">Há mais resultados: refine a busca.</li>}
        </ResultGroup>
    )
}

export function ResultGroup({ title, icon: Icon, color, testId, children }: { title: string; icon: LucideIcon; color: string; testId: string; children: ReactNode }) {
    return (
        <section className="overflow-hidden rounded-xl border bg-white/[0.03]" style={{ borderColor: `${color}33` }} data-testid={testId}>
            <h3 className="flex items-center gap-2 border-b border-white/10 px-3 py-2 text-xs font-semibold uppercase tracking-wide" style={{ color }}>
                <Icon className="h-3.5 w-3.5" aria-hidden /> {title}
            </h3>
            <ul className="divide-y divide-white/5">{children}</ul>
        </section>
    )
}

export interface ResultLinkSlotProps {
    className: string
    "data-testid": string
    children: ReactNode
}

/** Linha de um resultado: o link vem do diário (alvo e navegação próprios); o avatar fica fora do link (DND-55). */
export function ResultRow({ link, title, excerpt, query, badge, chip, avatar }: { link: (props: ResultLinkSlotProps) => ReactNode; title: string; excerpt: string; query: string; badge?: string | null; chip?: ReactNode; avatar?: ReactNode }) {
    return (
        <li className="relative">
            {link({
                className: cn("flex items-start gap-2.5 px-3 py-2 transition-colors hover:bg-white/[0.05] focus-visible:bg-white/[0.05] focus-visible:outline-none", avatar && "pl-[3.125rem]"),
                "data-testid": "journal-search-hit",
                children: (
                    <span className="min-w-0 flex-1 space-y-0.5">
                        <span className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-white">
                            <HighlightedText text={title} query={query} />
                            {badge && <span className="text-[11px] font-normal text-white/50">{badge}</span>}
                            {chip}
                        </span>
                        {excerpt && (
                            <span className="block break-words text-xs text-white/70">
                                <HighlightedText text={excerpt} query={query} />
                            </span>
                        )}
                    </span>
                ),
            })}
            {/* Avatar fora do link (DND-55): é um botão próprio (retrato grande) e não pode ficar aninhado na navegação. */}
            {avatar && <span className="absolute left-3 top-2 z-10 flex">{avatar}</span>}
        </li>
    )
}
