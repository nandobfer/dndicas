"use client"

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { DistributionDto, PlacementEstimateDto } from "../cast/distribution/dto"
import type { OccurrenceEdit } from "../cast/distribution/schema"
import { campaignCastKey } from "./useCampaignCast"

/** O elenco nas cenas (DND-157). A chave fica sob a do elenco: os mesmos avisos em tempo real atualizam as duas. */
const keyOf = (userId: string | null | undefined, campaignId: string, sessionId: string) => [...campaignCastKey(userId, campaignId), sessionId, "distribution"] as const
const pathOf = (campaignId: string, sessionId: string) => `/campaigns/${campaignId}/cast/${sessionId}/distribution`
const REFRESH_MS = 4000

/** Com trabalho em segundo plano, a tela também se atualiza sozinha: o tempo real pode estar fora do ar. */
export function useCastDistribution(campaignId: string, sessionId: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: keyOf(userId, campaignId, sessionId),
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<DistributionDto>>(pathOf(campaignId, sessionId), { signal })).data),
        retry: false,
        refetchInterval: (query) => (query.state.data?.busy ? REFRESH_MS : false),
    })
}

/** `scenes` nulo: o que a autorização dada no preparo vai analisar. */
export function usePlacementEstimate(campaignId: string, sessionId: string, scenes: readonly string[] | null, enabled = true) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...keyOf(userId, campaignId, sessionId), "estimate", scenes],
        queryFn: async ({ signal }) => unwrapApi((await api.post<ApiResponse<PlacementEstimateDto>>(`${pathOf(campaignId, sessionId)}/estimate`, { scenes }, { signal })).data),
        enabled,
        // Preço velho não serve para confirmar um gasto.
        staleTime: 0,
        placeholderData: keepPreviousData,
        retry: false,
    })
}

export function useDistributionActions(campaignId: string, sessionId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = keyOf(userId, campaignId, sessionId)
    const { mutateAsync, isPending } = useMutation({
        mutationFn: async ({ action, body }: { action: string; body: unknown }) => unwrapApi((await api.post<ApiResponse<DistributionDto>>(`${pathOf(campaignId, sessionId)}/${action}`, body)).data),
        // Uma mudança atrás da outra: a última resposta é a que vale.
        scope: { id: key.join(":") },
        onSuccess: async (data) => {
            await client.cancelQueries({ queryKey: key, exact: true })
            client.setQueryData(key, data)
        },
        onError: () => client.invalidateQueries({ queryKey: key }),
    })
    const send = async (action: string, body: unknown = {}): Promise<boolean> => {
        try {
            await mutateAsync({ action, body })
            return true
        } catch (error) {
            toast.error(apiErrorMessage(error, "Não foi possível concluir. Tente de novo."))
            return false
        }
    }
    return {
        busy: isPending,
        /** Nulo: a sessão inteira, em segundo plano. */
        distribute: (sceneId: string | null) => send("run", { sceneId }),
        edit: (edit: OccurrenceEdit) => send("edit", edit),
        /** `quote`: o pedido que a estimativa mostrou. Se a cena mudou desde então, o servidor recusa e a estimativa é refeita. */
        analyse: (scenes: readonly { id: string; quote: string }[], model: string) => send("analyse", { scenes, model }),
        /** Autoriza, ou não, uma análise por cena quando o elenco ficar pronto. */
        authorise: (model: string | null) => send("auto", { model }),
        stop: () => send("stop"),
    }
}
export type DistributionActions = ReturnType<typeof useDistributionActions>
