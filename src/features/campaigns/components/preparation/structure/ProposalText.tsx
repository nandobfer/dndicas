"use client"

import { useMemo, type ReactNode } from "react"
import { BookOpen, PencilLine, Quote, Sparkles, type LucideIcon } from "lucide-react"
import { GlassPopover, GlassPopoverContent, GlassPopoverTrigger } from "@/components/ui/glass-popover"
import { Markdown } from "@/components/ui/opex/markdown"
import { MarkdownLinkContext, type MarkdownLinkResolver } from "@/components/ui/opex/markdown-links"
import { parseMentionHref } from "@/features/opex-agent/mentions"
import { MentionChip } from "@/features/rules/components/mention-badge"
import { cn } from "@/lib/utils"
import { JOURNAL_ENTRY_KIND_LABELS } from "../../../journal/constants"
import { KIND_ICONS, KIND_TONES } from "../../../journal/entity-visuals"
import { parseJournalLink } from "../../../journal/links"
import { STRUCTURE_ORIGIN_LABELS, type StructureOrigin } from "../../../structure/constants"
import type { StructureDto } from "../../../structure/dto"
import type { Segment, SourceRef } from "../../../structure/types"
import { CatalogMentionBadge } from "../../journal/entity/CatalogMentionBadge"
import { JournalMentionBadge } from "../../journal/entity/JournalMentionBadge"
import { JournalMentionsProvider } from "../../journal/entity/entity-context"
import { useProposalText } from "./structure-context"

const ORIGIN_ICONS: Record<StructureOrigin, LucideIcon> = { material: BookOpen, master: PencilLine, ai: Sparkles }
const ORIGIN_TONES: Record<StructureOrigin, string> = {
    material: "border-emerald-400/35 bg-emerald-500/10 text-emerald-100",
    master: "border-sky-400/35 bg-sky-500/10 text-sky-100",
    ai: "border-dashed border-violet-400/45 bg-violet-500/10 text-violet-100",
}
const chip = "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium"

/** O texto do filho de um link; o rótulo pode vir em partes. */
const labelOf = (node: ReactNode): string => (typeof node === "string" || typeof node === "number" ? String(node) : Array.isArray(node) ? node.map(labelOf).join("") : "")

/** Quem é citado: ficha da proposta abre aqui mesmo; registro da campanha usa o cartão do diário. */
export function ProposalMention({ id, label }: { id: string; label?: string }) {
    const { campaignId, items, known, open } = useProposalText()
    const item = items.get(id)
    const entry = known.get(id)
    if (!entry) return <MentionChip label={label ?? "Registro removido"} type="Removido" muted />
    if (!item) return <JournalMentionBadge campaignId={campaignId} id={id} kind={entry.kind} label={label ?? entry.title} />
    const Icon = KIND_ICONS[entry.kind]
    return (
        <button type="button" onClick={() => open(id)} className="mx-0.5 inline-flex max-w-full rounded-md align-middle outline-none focus-visible:ring-2 focus-visible:ring-primary/60">
            <MentionChip label={label ?? entry.title} type={JOURNAL_ENTRY_KIND_LABELS[entry.kind]} tone={KIND_TONES[entry.kind]} icon={<Icon className="size-3.5 shrink-0" aria-hidden />} faded={item.status === "rejected"} className="cursor-pointer" tabIndex={-1} />
        </button>
    )
}

/** Texto em Markdown com as menções da proposta. */
export function ProposalText({ children }: { children: string }) {
    const { mentions } = useProposalText()
    const resolver = useMemo<MarkdownLinkResolver>(
        () => ({
            render: (href, label) => {
                const catalog = parseMentionHref(href)
                if (catalog) return <CatalogMentionBadge id={catalog.id} type={catalog.type} label={labelOf(label)} />
                const target = parseJournalLink(href)
                return target && "entryId" in target ? <ProposalMention id={target.entryId} label={labelOf(label)} /> : null
            },
        }),
        [],
    )
    return (
        <JournalMentionsProvider mentions={mentions}>
            <MarkdownLinkContext.Provider value={resolver}>
                <Markdown lineAction={null}>{children}</Markdown>
            </MarkdownLinkContext.Provider>
        </JournalMentionsProvider>
    )
}

const sourceKey = (ref: SourceRef) => `${ref.materialId}:${ref.version}:${ref.part}`
/** Material e página de uma fonte, em palavras. */
export const sourceNames = ({ titles, labels }: StructureDto["sources"], ref: SourceRef) => ({ title: titles[ref.materialId], label: labels[sourceKey(ref)] ?? `Parte ${ref.part}` })

function Source({ source }: { source: SourceRef }) {
    const { sources, openSource } = useProposalText()
    const { title, label } = sourceNames(sources, source)
    return (
        <li className="space-y-1.5 border-white/10 not-first:border-t not-first:pt-2">
            <p className="text-xs font-medium text-white">
                {title ?? "Material excluído"} <span className="font-normal text-white/60">· {label}</span>
            </p>
            <blockquote className="flex gap-1.5 text-xs leading-relaxed text-white/75">
                <Quote className="mt-0.5 size-3 shrink-0 text-white/40" aria-hidden /> <span className="min-w-0 break-words">{source.quote}</span>
            </blockquote>
            {title && (
                <button type="button" className="rounded text-xs font-medium text-primary underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-primary/60" onClick={() => openSource(source)}>
                    Abrir a fonte
                </button>
            )}
        </li>
    )
}

/** De onde veio o trecho. Com fonte, abre a citação e leva à página. */
export function OriginBadge({ segment: { origin, sources } }: { segment: Pick<Segment, "origin" | "sources"> }) {
    const Icon = ORIGIN_ICONS[origin]
    const content = (
        <>
            <Icon className="size-3" aria-hidden /> {STRUCTURE_ORIGIN_LABELS[origin]}
        </>
    )
    if (!sources.length) return <span className={cn(chip, ORIGIN_TONES[origin])}>{content}</span>
    return (
        <GlassPopover>
            <GlassPopoverTrigger asChild>
                <button type="button" className={cn(chip, ORIGIN_TONES[origin], "transition-colors outline-none hover:border-white/60 focus-visible:ring-2 focus-visible:ring-primary/60 pointer-coarse:min-h-8")}>
                    {content}
                    <span className="text-white/60">· {sources.length === 1 ? "1 fonte" : `${sources.length} fontes`}</span>
                </button>
            </GlassPopoverTrigger>
            <GlassPopoverContent align="start" className="w-80 max-w-[90vw]">
                <ul aria-label="Fontes deste trecho" className="max-h-80 space-y-2 overflow-y-auto">
                    {sources.map((source) => (
                        <Source key={`${sourceKey(source)}:${source.start ?? ""}`} source={source} />
                    ))}
                </ul>
            </GlassPopoverContent>
        </GlassPopover>
    )
}

export function SegmentView({ segment }: { segment: Segment }) {
    return (
        <div className="min-w-0 space-y-1">
            <ProposalText>{segment.text}</ProposalText>
            <OriginBadge segment={segment} />
        </div>
    )
}

export function Segments({ segments, empty = "Nada escrito ainda." }: { segments: readonly Segment[]; empty?: string }) {
    if (!segments.length) return <p className="text-xs text-white/50">{empty}</p>
    return (
        <div className="space-y-3">
            {segments.map((segment, i) => (
                <SegmentView key={i} segment={segment} />
            ))}
        </div>
    )
}

/** Resumo das origens de um item, para as listas. */
export function OriginSummary({ segments }: { segments: readonly Segment[] }) {
    const origins = (["material", "master", "ai"] as const).filter((origin) => segments.some((segment) => segment.origin === origin))
    return (
        <span className="flex flex-wrap gap-1">
            {origins.map((origin) => {
                const Icon = ORIGIN_ICONS[origin]
                return (
                    <span key={origin} className={cn(chip, ORIGIN_TONES[origin])}>
                        <Icon className="size-3" aria-hidden /> {STRUCTURE_ORIGIN_LABELS[origin]}
                    </span>
                )
            })}
        </span>
    )
}
