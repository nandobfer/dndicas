"use client"

import { Link2, UserRoundCheck, UsersRound } from "lucide-react"
import { ErrorState } from "@/components/ui/error-state"
import { Button } from "@/components/ui/opex/button"
import { Skeleton } from "@/components/ui/opex/skeleton"
import type { useCampaignReadiness } from "../../hooks/useCampaignReadiness"
import { readinessSummary } from "../../readiness/view"
import type { Campaign } from "../../types"
import { GroupEncounters } from "./GroupEncounters"
import { LobbySection } from "./lobby-ui"

/** O grupo como o mestre precisa ver antes de jogar. Informa e leva ao que falta; não impede nada. */
export function GroupReadiness({ campaign, readiness, invite, prepare }: { campaign: Campaign; readiness: ReturnType<typeof useCampaignReadiness>; invite: () => void; prepare: () => void }) {
    const { query, data } = readiness
    const waiting = data?.members.filter(({ characters }) => !characters?.length).length ?? 0
    return (
        <LobbySection
            title="Grupo"
            icon={UsersRound}
            actions={
                <>
                    <Button size="sm" variant="outline" onClick={invite}>
                        <Link2 aria-hidden /> Convidar
                    </Button>
                    <Button size="sm" variant="outline" onClick={prepare}>
                        <UserRoundCheck aria-hidden /> Preparar personagens
                    </Button>
                </>
            }
        >
            {!data ? (
                query.isError ? (
                    <ErrorState size="sm" title="Não foi possível ver quem está pronto" onRetry={() => void query.refetch()} isRetrying={query.isFetching} />
                ) : (
                    <div role="status" aria-label="Vendo quem está pronto" className="space-y-2">
                        <Skeleton className="h-6 w-40" />
                        <Skeleton className="h-4 w-64" />
                    </div>
                )
            ) : (
                <div aria-live="polite" className="space-y-1">
                    <p className="text-lg font-semibold text-white">{readinessSummary(data.members)}</p>
                    <p className="text-sm text-white/70">
                        {waiting > 0 && `${waiting} ${waiting === 1 ? "jogador ainda não tem personagem" : "jogadores ainda não têm personagem"}. `}
                        Você pode iniciar quando quiser, com ou sem todos prontos.
                    </p>
                    {query.isError && <p className="text-xs text-amber-200">Não foi possível atualizar. O que aparece aqui pode ter mudado.</p>}
                </div>
            )}
            <GroupEncounters campaign={campaign} />
        </LobbySection>
    )
}
