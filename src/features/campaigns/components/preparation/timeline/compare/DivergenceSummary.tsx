"use client"

import type { ReactNode } from "react"
import { GitCompareArrows } from "lucide-react"
import { summaryText } from "../../../../divergence/decisions"
import { useCampaignDivergences } from "../../../../hooks/useCampaignDivergences"

/** "3 mudanças de rumo · 2 preparações podem precisar de revisão". Não aparece quando a história segue o plano. */
export function DivergenceSummary({ campaignId, enabled = true, children }: { campaignId: string; enabled?: boolean; /** O caminho até a comparação. */ children: ReactNode }) {
    const { data, isError } = useCampaignDivergences(campaignId, enabled)
    if (!enabled || (!isError && !data?.summary.turns)) return null
    return (
        <section aria-label="Plano e história" data-testid="divergence-summary" className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-sm text-white">
            <GitCompareArrows className="size-4 shrink-0 text-primary" aria-hidden />
            <p className="mr-auto min-w-0">{data ? summaryText(data.summary) : "Não foi possível comparar a história com o plano."}</p>
            {children}
        </section>
    )
}
