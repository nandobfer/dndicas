"use client"

import Link from "next/link"
import { Mic, NotebookPen, Sparkles } from "lucide-react"
import { GlassCard } from "@/components/ui/glass-card"
import { RarityChip } from "@/features/campaign-shared/components/visuals"
import { JournalText } from "@/features/campaign-shared/journal/JournalLists"
import { rarityColors } from "@/lib/config/colors"
import { alertLabels, analysisSections, itemStatusLabels, natureLabels, recapSections } from "../../analysis/constants"
import { originLabels } from "../../analysis/origins"
import type { AnalysisItem } from "../../analysis/types"
import { clock } from "../../recordings/types"

/** Instantes da sessão que sustentam um item; o servidor só manda os links a quem pode abrir a gravação. */
export function EvidenceList({ item, startedAt }: { item: AnalysisItem; startedAt: number }) {
    if (!item.evidence.length) return null
    return (
        <ul className="flex flex-wrap gap-1.5 text-xs" aria-label="Evidências">
            {item.evidence.map((e, i) => {
                const chip = "inline-flex items-center gap-1 rounded-full border border-white/10 px-2 py-0.5 text-white/70"
                // O que o mestre escreveu não tem um instante da sessão.
                const time = e.from ? (
                    <>
                        <NotebookPen className="h-3 w-3" aria-hidden /> {originLabels[e.from]}
                    </>
                ) : (
                    <>
                        <Mic className="h-3 w-3" aria-hidden /> {clock(Math.max(0, e.at - startedAt))}
                    </>
                )
                return (
                    <li key={`${e.from ?? e.lineId ?? "mesa"}:${e.at}:${i}`}>
                        {e.link ? (
                            <Link href={e.link} className={`${chip} hover:text-white`}>
                                {time}
                            </Link>
                        ) : (
                            <span className={chip}>{time}</span>
                        )}
                    </li>
                )
            })}
        </ul>
    )
}

/** Fontes para o mestre conferir: quem falou, o que foi dito e de onde veio. */
export function EvidenceQuotes({ item, startedAt }: { item: AnalysisItem; startedAt: number }) {
    const quotes = item.evidence.filter((e) => e.text)
    if (!quotes.length) return <EvidenceList item={item} startedAt={startedAt} />
    return (
        <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer pointer-coarse:py-2">
                {item.evidence.length === 1 ? "1 fonte" : `${item.evidence.length} fontes`}
            </summary>
            <ul className="mt-2 space-y-2" aria-label="Evidências">
                {quotes.map((e, i) => {
                    const where = e.from ? originLabels[e.from] : clock(Math.max(0, e.at - startedAt))
                    return (
                        <li key={i} className="border-l-2 border-white/15 pl-3">
                            <span className="font-medium text-white/80">{e.link ? <Link className="text-primary hover:underline" href={e.link}>{where}</Link> : where}</span>
                            {e.speaker && ` · ${e.speaker}`}
                            <q className="mt-0.5 block whitespace-pre-wrap break-words">{e.text}</q>
                        </li>
                    )
                })}
            </ul>
        </details>
    )
}

/** Natureza (quando não é um fato) e, para o mestre, situação e alertas da revisão. */
export function ItemBadges({ item }: { item: AnalysisItem }) {
    const review = item.review
    return (
        <span className="flex flex-wrap items-center gap-1">
            {item.nature && item.nature !== "ocorreu" && <RarityChip color={rarityColors.legendary}>{natureLabels[item.nature]}</RarityChip>}
            {review && review.status !== "pending" && <RarityChip color={review.status === "approved" ? rarityColors.uncommon : rarityColors.artifact}>{itemStatusLabels[review.status]}</RarityChip>}
            {review?.alerts.map((alert) => (
                <RarityChip key={alert} color={rarityColors.artifact}>
                    {alertLabels[alert]}
                </RarityChip>
            ))}
        </span>
    )
}

function Item({ item, startedAt }: { item: AnalysisItem; startedAt: number }) {
    return (
        <li className="space-y-2 rounded-xl border border-white/10 p-3" data-testid={`analysis-item-${item.id}`}>
            {item.content.about && <h4 className="text-sm font-semibold">{item.content.about}</h4>}
            <ItemBadges item={item} />
            <JournalText>{item.content.text ?? ""}</JournalText>
            <EvidenceList item={item} startedAt={startedAt} />
        </li>
    )
}

const inOrder = (items: AnalysisItem[], sections: Record<string, string>) =>
    Object.entries(sections).flatMap(([section, label]) => {
        const list = items.filter((item) => item.section === section)
        return list.length ? [{ section, label, list }] : []
    })

function Sections({ items, sections, startedAt }: { items: AnalysisItem[]; sections: Record<string, string>; startedAt: number }) {
    return inOrder(items, sections).map(({ section, label, list }) => (
        <GlassCard key={section} className="space-y-3 p-5">
            <h3 className="font-semibold">{label}</h3>
            <ul className="space-y-3">
                {list.map((item) => (
                    <Item key={item.id} item={item} startedAt={startedAt} />
                ))}
            </ul>
        </GlassCard>
    ))
}

export function RecapSections({ items, startedAt }: { items: AnalysisItem[]; startedAt: number }) {
    const summary = items.find((item) => item.section === "summary")
    return (
        <div className="space-y-4">
            {summary && (
                <GlassCard className="space-y-3 p-5" data-testid="analysis-summary">
                    <h3 className="text-lg font-semibold">{summary.content.title ?? recapSections.summary}</h3>
                    <ItemBadges item={summary} />
                    <JournalText>{summary.content.text ?? ""}</JournalText>
                    <EvidenceList item={summary} startedAt={startedAt} />
                </GlassCard>
            )}
            <Sections items={items.filter((item) => item !== summary)} sections={recapSections} startedAt={startedAt} />
        </div>
    )
}

export function AnalysisSections({ items, speech, startedAt }: { items: AnalysisItem[]; speech?: AnalysisItem; startedAt: number }) {
    return (
        <div className="space-y-4">
            {speech && <FeatCard item={speech} startedAt={startedAt} />}
            <Sections items={items} sections={analysisSections} startedAt={startedAt} />
        </div>
    )
}

const names = (item: AnalysisItem) => (item.content.members ?? []).map((m) => m.name).join(", ")
const valueOf = (item: AnalysisItem) => (item.content.value === undefined ? null : item.content.key === "speech" ? clock(item.content.value) : item.content.value.toLocaleString("pt-BR"))

export function FeatCard({ item, startedAt }: { item: AnalysisItem; startedAt: number }) {
    const value = valueOf(item)
    return (
        <GlassCard className="space-y-2 p-4" data-testid={`analysis-feat-${item.content.key ?? item.id}`}>
            <div className="flex items-start justify-between gap-3">
                <h4 className="text-sm font-semibold">{item.content.title}</h4>
                {value && <strong className="text-lg tabular-nums text-primary">{value}</strong>}
            </div>
            <p className="text-sm">{names(item)}</p>
            {item.section === "narrative" && (
                <p className="flex items-center gap-1 text-xs text-muted-foreground">
                    <Sparkles className="h-3 w-3" aria-hidden /> Sugerido pela IA
                </p>
            )}
            <ItemBadges item={item} />
            {(item.content.reason ?? item.content.criterion) && <p className="text-xs text-muted-foreground">{item.content.reason ?? item.content.criterion}</p>}
            <EvidenceList item={item} startedAt={startedAt} />
        </GlassCard>
    )
}

/** Calculados pelo sistema e sugeridos pela IA sempre em blocos separados. */
export function FeatSections({ items, startedAt }: { items: AnalysisItem[]; startedAt: number }) {
    const groups = [
        { id: "objective", title: "Calculados com os dados da mesa" },
        { id: "narrative", title: "Momentos marcantes" },
    ]
    return (
        <div className="space-y-6">
            {groups.map(({ id, title }) => {
                const list = items.filter((item) => item.section === id)
                return list.length ? (
                    <section key={id} className="space-y-3" aria-label={title}>
                        <h3 className="font-semibold">{title}</h3>
                        <div className="grid gap-3 sm:grid-cols-2">
                            {list.map((item) => (
                                <FeatCard key={item.id} item={item} startedAt={startedAt} />
                            ))}
                        </div>
                    </section>
                ) : null
            })}
        </div>
    )
}
