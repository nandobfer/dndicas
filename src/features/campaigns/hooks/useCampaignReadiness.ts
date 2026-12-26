"use client"

import { useEffect, useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useTelemetry } from "@nandobfer/integracoes/telemetria/react"
import type { TelemetryInteraction } from "@nandobfer/integracoes/telemetria/browser"
import type { TelemetryOperation } from "@/features/telemetry/catalog"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import type { ApiResponse } from "@/lib/types/api"
import { CAMPAIGN_EVENTS } from "../constants"
import type { ReadinessDto } from "../readiness/types"
import type { Campaign } from "../types"

export const LOBBY_REFRESH_MS = 30_000
export const campaignReadinessKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "readiness"] as const

/** Quem está pronto (DND-171). O tempo real avisa; a releitura periódica cobre o aviso que não chegou. */
export function useCampaignReadiness(campaign: Campaign | undefined, enabled = true) {
    const userId = campaign?.me.userId ?? "",
        id = campaign?.id ?? ""
    const client = useQueryClient()
    const queryKey = campaignReadinessKey(userId, id)
    const query = useQuery({
        queryKey,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<ReadinessDto>>(`/campaigns/${id}/readiness`, { signal })).data),
        enabled,
        retry: false,
        refetchInterval: LOBBY_REFRESH_MS,
        refetchOnReconnect: true,
    })
    const { mutate, isPending } = useMutation({
        mutationFn: async (ready: boolean) => unwrapApi((await api.put<ApiResponse<ReadinessDto>>(`/campaigns/${id}/members/me/ready`, { ready })).data),
        onSuccess: async (data) => {
            // Uma leitura antiga em curso não pode voltar por cima da resposta.
            await client.cancelQueries({ queryKey })
            client.setQueryData(queryKey, data)
        },
        onError: (error) => {
            toast.error(apiErrorMessage(error, "Não foi possível avisar. Verifique a conexão e tente de novo."))
            void client.invalidateQueries({ queryKey })
        },
    })
    useUpdateTiming(enabled ? id : null, userId, query.dataUpdatedAt)
    return { query, data: query.data, setReady: mutate, pending: isPending }
}

/** Do aviso recebido até o estado novo na tela. Vários avisos seguidos contam como um, do primeiro ao resultado. */
function useUpdateTiming(campaignId: string | null, userId: string, updatedAt: number) {
    const telemetry = useTelemetry<TelemetryOperation>()
    const waiting = useRef<TelemetryInteraction>(undefined)
    useEffect(() => {
        if (!campaignId || !isPusherClientAvailable()) return
        const name = campaignsUserChannel(userId),
            channel = acquireChannel(name)
        const arrived = (event: { campaignId: string }) => {
            if (event.campaignId === campaignId) waiting.current ??= telemetry.start("campaigns.lobby.update")
        }
        channel.bind(CAMPAIGN_EVENTS.readiness, arrived)
        return () => {
            channel.unbind(CAMPAIGN_EVENTS.readiness, arrived)
            releaseChannel(name)
            waiting.current?.cancel()
            waiting.current = undefined
        }
    }, [campaignId, userId, telemetry])
    useEffect(() => {
        waiting.current?.ok()
        waiting.current = undefined
    }, [updatedAt])
}
