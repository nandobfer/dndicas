"use client"

import { AlertTriangle, Hourglass } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { TIME_ACTION_LABELS } from "../../improvisation/time"
import type { ImprovisationDto } from "../../improvisation/types"
import { lostAccess } from "../../hooks/useCampaignWorld"
import { useRequestImprovisations } from "../../hooks/useImprovisations"
import { timeText } from "../../session-prep/timing"
import { ImprovisationPanel } from "./ImprovisationCard"
import { ImprovisationSkeleton } from "./ImprovisationSkeleton"

/** As opções de um pedido de tempo no chat, lidas de novo pela rota do mestre. */
export default function ImprovisationOptions({ campaignId, requestId }: { campaignId: string; requestId: string }) {
    const query = useRequestImprovisations(campaignId, requestId)
    if (query.isError && lostAccess(query.error)) return <p className="text-sm text-white/70">Estas opções não estão mais disponíveis para você.</p>
    if (query.data) {
        const items = query.data.items.filter((item) => item.status !== "discarded")
        if (!items.length) return <p className="rounded-2xl border border-white/10 bg-white/5 p-3 text-sm text-white/70">Opções descartadas. Nada delas entrou na campanha.</p>
        return <OptionsGroup items={items} />
    }
    if (query.isError) return <ErrorState title="Não foi possível abrir as opções" description="Elas continuam guardadas." onRetry={() => void query.refetch()} />
    return <ImprovisationSkeleton label="Carregando as opções" />
}

/** Um pedido e as opções dele, fechadas para comparar título e tempo; uma só já vem aberta. */
export function OptionsGroup({ items }: { items: readonly ImprovisationDto[] }) {
    const time = items[0]?.time
    if (!time) return null
    const { action, asked, limit, impasse } = time
    const name = TIME_ACTION_LABELS[action]
    return (
        <section aria-label={`Opções: ${name}`} className="min-w-0 space-y-2">
            <p className="flex flex-wrap items-center gap-x-1.5 text-xs text-white/70">
                <Hourglass className="size-3.5 shrink-0 text-primary" aria-hidden />
                <span className="font-semibold text-white">{name}</span>
                <span className="tabular-nums">{limit === null ? "Sem tempo combinado" : asked === null ? `No que resta: ${timeText(limit)}` : `Em ${timeText(limit)}`}</span>
            </p>
            {impasse && (
                <div role="note" className="flex items-start gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 p-3 text-sm text-amber-100">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                    <div className="min-w-0 space-y-0.5">
                        <p className="font-semibold">{limit === null ? "Não cabe no tempo" : `Não cabe em ${timeText(limit)}`}</p>
                        <p className="break-words text-xs">{impasse} Abaixo, a menor saída.</p>
                    </div>
                </div>
            )}
            <ul className="space-y-2">
                {items.map((item) => (
                    <li key={item.id}>
                        <ImprovisationPanel dto={item} folded opened={items.length === 1} />
                    </li>
                ))}
            </ul>
        </section>
    )
}
