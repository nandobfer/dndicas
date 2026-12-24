"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { DivergencesDto } from "../divergence/dto"
import type { MatchDecisionInput, VerdictDecisionInput } from "../divergence/schema"

/** Divergências entre a história e o plano (DND-133), só do mestre. `campaigns.divergences.changed`, o plano e o diário invalidam a chave. */
export const campaignDivergencesKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "divergences"] as const
const pathOf = (campaignId: string) => `/campaigns/${campaignId}/divergences`

const REFRESH_MS = 5000

/** Enquanto a IA lê os fatos, a tela também se atualiza sozinha: o tempo real pode estar fora do ar. */
export function useCampaignDivergences(campaignId: string, enabled = true) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: campaignDivergencesKey(userId, campaignId),
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<DivergencesDto>>(pathOf(campaignId), { signal })).data),
        enabled,
        retry: false,
        refetchInterval: (query) => (query.state.data?.run.state === "running" || query.state.data?.run.state === "waiting" ? REFRESH_MS : false),
    })
}

type Action = { path: "analyze"; revision: number } | { path: "auto"; revision: number; body: { auto: boolean } } | { path: "matches"; revision: number; body: MatchDecisionInput } | { path: "verdicts"; revision: number; body: VerdictDecisionInput }

/** Toda ação leva a revisão que o mestre viu e devolve a comparação refeita. */
export function useDivergenceActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = campaignDivergencesKey(userId, campaignId)
    const { mutateAsync, isPending } = useMutation({
        mutationFn: async (action: Action) => unwrapApi((await api.post<ApiResponse<DivergencesDto>>(`${pathOf(campaignId)}/${action.path}`, "body" in action ? action.body : null, { headers: { "If-Match": String(action.revision), "X-Operation": randomId() } })).data),
        onSuccess: async (data) => {
            await client.cancelQueries({ queryKey: key })
            client.setQueryData(key, data)
        },
        onError: (error) => {
            toast.error(apiErrorMessage(error, "Não foi possível salvar. Verifique a conexão e tente de novo."))
            void client.invalidateQueries({ queryKey: key })
        },
    })
    /** `true`: gravado. */
    const run = (action: Action) => mutateAsync(action).then(
        () => true,
        () => false,
    )
    return { run, pending: isPending }
}
export type DivergenceActions = ReturnType<typeof useDivergenceActions>
