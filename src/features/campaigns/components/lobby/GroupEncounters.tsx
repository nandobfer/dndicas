"use client"

import { useState } from "react"
import { Scale } from "lucide-react"
import { useRouter } from "next/navigation"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import { useParty } from "../../hooks/useAdventures"
import { LOBBY_REFRESH_MS } from "../../hooks/useCampaignReadiness"
import { encountersReading } from "../../readiness/encounters"
import type { Campaign } from "../../types"
import { preparationHref } from "../../world/links"
import { PartyDialog } from "../adventures/PartyPanel"

/** Os encontros preparados lidos para o grupo de agora, pela mesma conta da Preparação. Só mostra: ajustar é decisão do mestre. */
export function GroupEncounters({ campaign }: { campaign: Campaign }) {
    const router = useRouter()
    // No ritmo da prontidão: sem o aviso em tempo real, a conta acompanha as fichas da lista.
    const query = useParty(campaign.id, LOBBY_REFRESH_MS)
    const [open, show] = useState(false)
    const pages = query.data?.pages
    const reading = pages && encountersReading(pages)
    return (
        <div className="space-y-2 border-t border-white/10 pt-4">
            <div className="flex flex-wrap items-center gap-2">
                <h3 className="mr-auto flex items-center gap-2 text-sm font-semibold text-white">
                    <Scale className="size-4 shrink-0 text-primary" aria-hidden /> Encontros para este grupo
                </h3>
                {reading?.any && (
                    <Button size="sm" variant="outline" onClick={() => show(true)}>
                        Ver ajustes
                    </Button>
                )}
            </div>
            {!reading ? (
                query.isError ? (
                    <ErrorState size="sm" title="Não foi possível ler os encontros" onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
                ) : (
                    <div role="status" aria-label="Lendo os encontros" className="space-y-2">
                        <Skeleton className="h-4 w-3/4" />
                        <Skeleton className="h-4 w-1/2" />
                    </div>
                )
            ) : (
                <div className="space-y-1 text-sm text-white/80" aria-busy={query.isFetching}>
                    <p className="break-words">{reading.group}</p>
                    {reading.lines.map((line) => (
                        <p key={line} className="break-words">
                            {line}
                        </p>
                    ))}
                    {query.isError && <p className="text-xs text-amber-200">Não foi possível atualizar esta leitura.</p>}
                </div>
            )}
            {open && <PartyDialog campaignId={campaign.id} editable={campaign.status === "active"} close={() => show(false)} open={({ sessionId, blockId }) => router.push(preparationHref(campaign.id, { area: "sessoes", script: sessionId, encounter: blockId }))} />}
        </div>
    )
}
