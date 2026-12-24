"use client"

import { useState } from "react"
import { ErrorState } from "@/components/feedback/ErrorState"
import { GlassCard } from "@/components/ui/glass-card"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import type { AnalysisItem, ItemCount, SessionAnalysis } from "../../analysis/types"
import { useAnalysisVersion } from "../../hooks/useSessionAnalysis"
import type { Campaign } from "../../types"
import { WindowBox } from "../recordings/History"
import { AnalysisGallery } from "./AnalysisGallery"
import { AnalysisSections, FeatSections, RecapSections } from "./AnalysisSections"

const itemNames: Record<AnalysisItem["group"], [one: string, many: string]> = {
    recap: ["item do resumo", "itens do resumo"],
    analysis: ["item da análise", "itens da análise"],
    feat: ["feito", "feitos"],
    highlight: ["destaque", "destaques"],
    wiki: ["proposta", "propostas"],
    plan: ["item do roteiro", "itens do roteiro"],
    state: ["mudança na situação", "mudanças na situação"],
    outside: ["item fora da história", "itens fora da história"],
}
/** "2 itens do resumo, 1 feito": os itens de uma versão por tipo. */
export const versionContents = (items: ItemCount) =>
    (Object.keys(itemNames) as AnalysisItem["group"][]).flatMap((group) => (items[group] ? [`${items[group]} ${itemNames[group][items[group] === 1 ? 0 : 1]}`] : [])).join(", ")

/** Versões publicadas (DND-103), da mais recente à mais antiga. Abrir uma antiga não a devolve aos jogadores. */
export function AnalysisHistory({ c, analysis: a }: { c: Campaign; analysis: SessionAnalysis }) {
    const [open, setOpen] = useState<number | null>(null)
    if (!a.versions?.length) return null
    return (
        <GlassCard className="p-4">
            <details>
                <summary className="cursor-pointer font-semibold">Histórico de versões ({a.versions.length})</summary>
                <ul className="mt-3 space-y-2" aria-label="Versões publicadas">
                    {a.versions.map((version) => (
                        <li key={version.version} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 p-3 text-sm">
                            <div>
                                <p>
                                    Versão {version.version}
                                    {version.live && " · no ar"} · {new Date(version.publishedAt).toLocaleString("pt-BR")}
                                </p>
                                <p className="text-xs text-muted-foreground">{versionContents(version.items)}</p>
                            </div>
                            <Button size="sm" variant="outline" onClick={() => setOpen(version.version)}>
                                Abrir versão {version.version}
                            </Button>
                        </li>
                    ))}
                </ul>
            </details>
            {open !== null && (
                <WindowBox title={`Versão ${open} da análise`} close={() => setOpen(null)}>
                    <VersionContent c={c} rid={a.recordingId} version={open} />
                </WindowBox>
            )}
        </GlassCard>
    )
}

function VersionContent({ c, rid, version }: { c: Campaign; rid: string; version: number }) {
    const { data, isError, refetch } = useAnalysisVersion(c, rid, version)
    if (isError) return <ErrorState title="Não foi possível abrir esta versão" onRetry={() => void refetch()} />
    if (!data) return <Skeleton className="h-48 w-full rounded-xl" />
    const of = (group: AnalysisItem["group"]) => data.items.filter((item) => item.group === group)
    const highlights = of("highlight")
    return (
        <div className="space-y-4">
            <RecapSections items={of("recap")} startedAt={data.startedAt} />
            <AnalysisSections items={of("analysis")} startedAt={data.startedAt} />
            <FeatSections items={of("feat")} startedAt={data.startedAt} />
            {highlights.length > 0 && <AnalysisGallery c={c} analysis={data} items={highlights} editable={false} />}
        </div>
    )
}
