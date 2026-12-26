"use client"

import { useRef } from "react"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { OneShotDto, OneShotEstimateDto } from "../oneshot/dto"
import type { OneShotScope, OneShotStartInput } from "../oneshot/schema"

/** Preparação da one-shot (DND-174), só do mestre. O plano e as filas de cada recurso também invalidam a chave inteira. */
export const campaignOneShotKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "oneshot"] as const
const pathOf = (campaignId: string) => `/campaigns/${campaignId}/oneshot`
const REFRESH_MS = 4000

/** Com algo em preparo, a tela também se atualiza sozinha: o tempo real pode estar fora do ar. */
export function useCampaignOneShot(campaignId: string, enabled = true) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignOneShotKey(userId, campaignId), "state"],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<OneShotDto>>(pathOf(campaignId), { signal })).data),
        enabled,
        retry: false,
        refetchInterval: ({ state: { data } }) => (data && (data.run?.state === "running" || data.stages.some((row) => row.stage === "running")) ? REFRESH_MS : false),
    })
}

export function useOneShotEstimate(campaignId: string, scope: OneShotScope | null) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignOneShotKey(userId, campaignId), "estimate", scope],
        queryFn: async ({ signal }) => unwrapApi((await api.post<ApiResponse<OneShotEstimateDto>>(`${pathOf(campaignId)}/estimate`, scope, { signal })).data),
        enabled: scope !== null,
        placeholderData: keepPreviousData,
        retry: false,
    })
}

export function useOneShotActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = [...campaignOneShotKey(userId, campaignId), "state"]
    // Repetir o pedido que ficou sem resposta não começa outra rodada.
    const last = useRef({ signature: "", operation: "" })
    const { mutateAsync, isPending } = useMutation({
        retry: false,
        mutationFn: async ({ action, body, operation }: { action: string; body: unknown; operation: string }) =>
            unwrapApi((await api.post<ApiResponse<OneShotDto>>(`${pathOf(campaignId)}/${action}`, body, { headers: { "X-Operation": operation } })).data),
        onSuccess: async (data) => {
            await client.cancelQueries({ queryKey: key })
            client.setQueryData(key, data)
        },
        onError: () => client.invalidateQueries({ queryKey: key }),
    })
    const send = async (action: string, body: unknown, operation: string) => {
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
        start: (input: OneShotStartInput) => {
            const signature = JSON.stringify(input)
            if (last.current.signature !== signature) last.current = { signature, operation: randomId() }
            return send("start", input, last.current.operation)
        },
        /** `run`: a rodada que ele vê; outra que tenha começado depois não é afetada. */
        resume: (run: string) => send("continue", {}, run),
        budget: (run: string, limitUsd: number | null) => send("budget", { limitUsd }, run),
        cancel: (run: string) => send("cancel", {}, run),
    }
}
export type OneShotActions = ReturnType<typeof useOneShotActions>
