"use client"

import { useRef } from "react"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { ReadyDto, ReadyEstimateDto } from "../ready/dto"
import type { ReadyCheckInput, ReadyScope, ReadyStartInput } from "../ready/schema"

/** Conferência da sessão (DND-138), só do mestre. As filas de cada recurso também invalidam a chave inteira. */
export const campaignReadyKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "ready"] as const
const pathOf = (campaignId: string, sessionId: string) => `/campaigns/${campaignId}/ready/${sessionId}`
const REFRESH_MS = 4000

/** Com algo em preparo, a tela também se atualiza sozinha: o tempo real pode estar fora do ar. */
export function useCampaignReady(campaignId: string, sessionId: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignReadyKey(userId, campaignId), sessionId],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<ReadyDto>>(pathOf(campaignId, sessionId), { signal })).data),
        retry: false,
        refetchInterval: ({ state: { data } }) => (data && (data.run?.state === "running" || data.items.some((item) => item.state === "running")) ? REFRESH_MS : false),
    })
}

export function useReadyEstimate(campaignId: string, sessionId: string, scope: ReadyScope, enabled = true) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignReadyKey(userId, campaignId), sessionId, "estimate", scope],
        queryFn: async ({ signal }) => unwrapApi((await api.post<ApiResponse<ReadyEstimateDto>>(`${pathOf(campaignId, sessionId)}/estimate`, scope, { signal })).data),
        enabled,
        placeholderData: keepPreviousData,
        retry: false,
    })
}

export function useReadyActions(campaignId: string, sessionId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = [...campaignReadyKey(userId, campaignId), sessionId]
    // Repetir o pedido que ficou sem resposta não começa outra rodada.
    const last = useRef({ signature: "", operation: "" })
    const { mutateAsync, isPending } = useMutation({
        retry: false,
        mutationFn: async ({ action, body, operation }: { action: string; body: unknown; operation?: string }) =>
            unwrapApi((await api.post<ApiResponse<ReadyDto>>(`${pathOf(campaignId, sessionId)}/${action}`, body, operation ? { headers: { "X-Operation": operation } } : undefined)).data),
        onSuccess: (data) => client.setQueryData(key, data),
        onError: () => client.invalidateQueries({ queryKey: key }),
    })
    const send = async (action: string, body: unknown, operation?: string) => {
        try {
            await mutateAsync({ action, body, operation })
            last.current.signature = ""
            return true
        } catch (error) {
            if (apiErrorCode(error)) last.current.signature = ""
            toast.error(apiErrorMessage(error, "Não foi possível concluir. Tente de novo."))
            return false
        }
    }
    return {
        busy: isPending,
        check: (input: ReadyCheckInput) => send("check", input),
        start: (input: ReadyStartInput) => {
            const signature = JSON.stringify(input)
            if (last.current.signature !== signature) last.current = { signature, operation: randomId() }
            return send("start", input, last.current.operation)
        },
        /** `run`: a rodada que ele vê; outra que tenha começado depois continua. */
        cancel: (run: string) => send("cancel", {}, run),
    }
}
export type ReadyActions = ReturnType<typeof useReadyActions>
