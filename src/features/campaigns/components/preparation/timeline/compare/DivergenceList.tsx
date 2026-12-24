"use client"

import { useState } from "react"
import { GitCompareArrows } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { EmptyState } from "@/components/ui/empty-state"
import { cn } from "@/lib/utils"
import { isFiltering } from "../../../../divergence/compare"
import { CONFIDENCE_LABELS, DIVERGENCE_LABELS, IMPACT_LABELS, RELEVANCE_LABELS, type Impact, type Relevance } from "../../../../divergence/constants"
import type { Divergence } from "../../../../divergence/types"
import { Section } from "../timeline-ui"
import { useComparison } from "./useTimelineComparison"

const PAGE = 20
const IMPACT_STYLES: Record<Impact, string> = { review: "border-amber-300/60 bg-amber-500/15 text-amber-100", context: "border-sky-300/40 bg-sky-500/10 text-sky-100", none: "border-white/15 text-white/60" }
const WEIGHT_STYLES: Record<Relevance, string> = { high: "border-white/50 text-white", medium: "border-white/30 text-white/80", low: "border-white/15 text-white/60" }
const chip = "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-medium"

/** Relevância e impacto ficam lado a lado, sem virar uma nota só: algo pode pesar muito na história e nada na preparação. */
export function DivergenceChips({ divergence: row }: { divergence: Divergence }) {
    return (
        <span className="flex flex-wrap gap-1">
            <span className={cn(chip, "border-primary/50 bg-primary/15 text-white")}>{DIVERGENCE_LABELS[row.kind]}</span>
            <span className={cn(chip, WEIGHT_STYLES[row.relevance])}>Relevância {RELEVANCE_LABELS[row.relevance].toLowerCase()}</span>
            <span className={cn(chip, IMPACT_STYLES[row.impact])}>{IMPACT_LABELS[row.impact]}</span>
            {row.confidence !== "sure" && <span className={cn(chip, "border-dashed border-violet-300/50 text-violet-200")}>{CONFIDENCE_LABELS[row.confidence]}</span>}
            {row.verdict && <span className={cn(chip, "border-white/20 text-white/70")}>{row.verdict === "dismissed" ? "Descartada" : "Caminho reconhecido"}</span>}
        </span>
    )
}

function Row({ row, onOpen, current }: { row: Divergence; onOpen: () => void; current: boolean }) {
    return (
        <li>
            <button type="button" aria-current={current || undefined} data-divergence={row.key} onClick={onOpen} className={cn("w-full space-y-1.5 rounded-xl border p-2.5 text-left text-sm transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary", current ? "border-primary/70 bg-primary/10" : "border-white/10 bg-black/20", row.verdict === "dismissed" && "opacity-60")}>
                <span className="block break-words font-medium text-white">{row.title}</span>
                <DivergenceChips divergence={row} />
                <span className="line-clamp-2 block text-xs text-white/65">{row.cause}</span>
            </button>
        </li>
    )
}

/** Tudo o que a comparação achou, em texto: inclui o que não tem lugar no plano. */
export function DivergenceList() {
    const view = useComparison()
    const [shown, setShown] = useState(PAGE)
    if (!view) return null
    const { list, filter, data, open, opened } = view
    if (!list.length)
        return (
            <EmptyState
                card
                size="sm"
                icon={GitCompareArrows}
                title={isFiltering(filter) ? "Nenhuma divergência com esses filtros." : data.nights.length ? "A história segue o plano." : "Ainda não há o que comparar."}
                description={isFiltering(filter) ? "Limpe os filtros para ver as outras." : data.nights.length ? "Nada do que foi jogado mudou o rumo previsto." : "As divergências aparecem depois da revisão de uma sessão."}
            />
        )
    return (
        <section aria-label="Divergências" data-testid="divergence-list" className="space-y-2">
            <h3 className="text-sm font-semibold text-white">
                Divergências <span className="tabular-nums text-white/50">{list.length}</span>
            </h3>
            <ul className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,19rem),1fr))] gap-2">
                {list.slice(0, shown).map((row) => (
                    <Row key={row.key} row={row} current={opened?.key === row.key} onOpen={() => open(row.key)} />
                ))}
            </ul>
            {shown < list.length && (
                <Button size="sm" variant="outline" onClick={() => setShown(shown + PAGE)}>
                    Mostrar mais
                </Button>
            )}
        </section>
    )
}

/** No painel de um item: o que mudou nele e o que o afeta. */
export function ItemDivergences({ id }: { id: string }) {
    const view = useComparison()
    if (!view) return null
    const { data, open } = view
    const home = (unitId: string | null) => data.pieces.find((piece) => piece.id === unitId)?.nodeId ?? unitId
    const rows = data.divergences.filter((row) => row.verdict !== "dismissed" && (home(row.unitId) === id || row.affected.some((item) => home(item.unitId) === id)))
    if (!rows.length) return null
    return (
        <Section title="Divergências" hint="O que a história mudou neste item ou pode mudar.">
            <ul className="space-y-1.5">
                {rows.map((row) => (
                    <Row key={row.key} row={row} current={false} onOpen={() => open(row.key)} />
                ))}
            </ul>
        </Section>
    )
}
