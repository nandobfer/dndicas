"use client"

import { ArrowRight, ScanSearch } from "lucide-react"
import { Button } from "@/components/ui/opex/button"
import { countFindings } from "../../../coherence/group"
import { useCoherence } from "../../../hooks/useCoherence"
import type { PreparationNavigation } from "../preparation-navigation"
import { countText } from "./coherence-ui"

/** O que a verificação achou. Não aparece quando não há nada para olhar. */
export function CoherenceSummary({ campaignId, enabled, navigation }: { campaignId: string; enabled: boolean; navigation: PreparationNavigation }) {
    const { data, isError } = useCoherence(campaignId, enabled)
    const open = data?.findings.filter((row) => !row.ignored)
    if (open ? !open.length : !isError) return null
    return (
        <section aria-label="Coerência" data-testid="coherence-summary" className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2.5 text-sm text-white">
            <ScanSearch className="size-4 shrink-0 text-primary" aria-hidden />
            <p className="mr-auto min-w-0">{open ? `Coerência: ${countText(countFindings(open))}` : "Não foi possível conferir a preparação."}</p>
            <Button size="sm" variant="outline" onClick={() => navigation.go({ area: "coerencia" })}>
                Conferir <ArrowRight aria-hidden />
            </Button>
        </section>
    )
}
