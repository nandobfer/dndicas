"use client"

import { ArrowRight, Hourglass } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { storyDate } from "../../../arcs/calendar"
import { arcsSummary } from "../../../arcs/view"
import { useCampaignArcs } from "../../../hooks/useCampaignArcs"
import type { PreparationNavigation } from "../preparation-navigation"

const count = (value: number, one: string, many: string) => (value ? `${value} ${value === 1 ? one : many}` : null)

/** A data da história e o que espera o mestre. Não aparece enquanto a campanha não usa arcos nem tempo. */
export function ArcsSummary({ campaignId, enabled, navigation }: { campaignId: string; enabled: boolean; navigation: PreparationNavigation }) {
    const { data, isError } = useCampaignArcs(campaignId, enabled)
    if (!data ? !isError : !data.clocks.length && !data.spans.length && !data.proposals.length) return null
    const summary = data && arcsSummary(data)
    const waiting = summary ? summary.review + summary.unknown : 0
    return (
        <section aria-label="Arcos e tempo" data-testid="arcs-summary" className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-sm text-white">
            <Hourglass className="size-4 shrink-0 text-primary" aria-hidden />
            <p className="mr-auto min-w-0">
                {data && summary
                    ? [storyDate(data.calendar.value, data.now), count(summary.running, "relógio correndo", "relógios correndo"), count(summary.idle.length, "arco parado", "arcos parados"), count(waiting, "decisão para revisar", "decisões para revisar")].filter(Boolean).join(" · ")
                    : "Não foi possível consultar arcos e tempo."}
            </p>
            <Button size="sm" variant="outline" onClick={() => navigation.go({ area: "arcos-e-tempo", arcs: waiting ? "revisar" : "arcos", arc: null })}>
                {waiting ? "Revisar" : "Abrir"} <ArrowRight aria-hidden />
            </Button>
        </section>
    )
}
