"use client"

import { useRef } from "react"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import { ROUTE_LABELS, type EditableRoute, type RouteKey } from "../session-routes/constants"
import type { RouteEstimateDto, SessionRoutesDto } from "../session-routes/dto"
import type { RouteCommand } from "../session-routes/schema"
import { campaignPlanKey } from "./useCampaignPlan"
import { campaignSessionPrepKey, type PrepResult } from "./useCampaignSessionPrep"
import { preparationOverviewKey } from "./useCampaignWorld"

const REFRESH_MS = 4000
const pathOf = (campaignId: string, sessionId: string) => `/campaigns/${campaignId}/session-routes/${sessionId}`
/** Dentro da chave das sessões: o que muda o roteiro, o plano ou a mesa também relê os caminhos. */
const keyOf = (userId: string | null | undefined, campaignId: string, sessionId: string) => [...campaignSessionPrepKey(userId, campaignId), "routes", sessionId]

/** Os caminhos de duração de uma sessão (DND-175), só do mestre. */
export function useSessionRoutes(campaignId: string, sessionId: string | null) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: keyOf(userId, campaignId, sessionId ?? ""),
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<SessionRoutesDto>>(pathOf(campaignId, sessionId!), { signal })).data),
        enabled: sessionId !== null,
        retry: false,
        // Sem o aviso em tempo real, a proposta da IA ainda chega.
        refetchInterval: ({ state }) => (state.data?.routes.some(({ run }) => run?.running) ? REFRESH_MS : false),
    })
}

export function useRouteEstimate(campaignId: string, sessionId: string, route: EditableRoute, minutes: number | null) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...keyOf(userId, campaignId, sessionId), "estimate", route, minutes],
        queryFn: async ({ signal }) => unwrapApi((await api.post<ApiResponse<RouteEstimateDto>>(`${pathOf(campaignId, sessionId)}/estimate`, { route, minutes }, { signal })).data),
        enabled: minutes !== null,
        placeholderData: keepPreviousData,
        retry: false,
    })
}

export function useSessionRouteActions(campaignId: string, sessionId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = keyOf(userId, campaignId, sessionId)
    const { mutateAsync, isPending } = useMutation({
        mutationFn: async ({ path, body, guarded }: { path: string; body: unknown; guarded: boolean }) => {
            const seen = client.getQueryData<SessionRoutesDto>(key)?.revision ?? 0
            return unwrapApi((await api.post<ApiResponse<SessionRoutesDto>>(`${pathOf(campaignId, sessionId)}/${path}`, body, guarded ? { headers: { "If-Match": String(seen) } } : undefined)).data)
        },
        // Uma mudança atrás da outra: cada uma sai com a revisão que a anterior deixou.
        scope: { id: key.join(":") },
        onSuccess: async (data) => {
            await client.cancelQueries({ queryKey: key, exact: true })
            client.setQueryData(key, data)
        },
        onError: () => client.invalidateQueries({ queryKey: key, exact: true }),
    })
    /** Pedido à IA que ficou sem resposta: o mesmo pedido leva o mesmo identificador, e o servidor não cobra outra vez. */
    const unanswered = useRef<{ request: string; operation: string }>(undefined)
    const send = async (path: string, body: unknown, { guarded = false, answered }: { guarded?: boolean; answered?: () => void } = {}): Promise<PrepResult> => {
        try {
            await mutateAsync({ path, body, guarded })
            answered?.()
            return "saved"
        } catch (error) {
            if (isAxiosError(error) && error.response) answered?.()
            toast.error(apiErrorMessage(error, "Não foi possível concluir. Tente de novo."))
            return apiErrorCode(error) === "REVISION_CONFLICT" ? "conflict" : "failed"
        }
    }
    const ask = (path: string, input: Record<string, unknown>) => {
        const request = JSON.stringify([path, input])
        if (unanswered.current?.request !== request) unanswered.current = { request, operation: randomId() }
        return send(path, { ...input, operation: unanswered.current.operation }, { answered: () => (unanswered.current = undefined) })
    }
    return {
        busy: isPending,
        edit: (command: RouteCommand) => send("edit", command, { guarded: true }),
        propose: (route: EditableRoute, minutes: number) => ask("start", { route, minutes }),
        clueOptions: (route: EditableRoute, clueId: string) => ask("clue-options", { route, clueId }),
        stop: (operation: string) => send("stop", { operation }),
        choose: async (route: RouteKey) => {
            const result = await send("choose", { route }, { guarded: true })
            if (result !== "saved") return result
            toast.success(`A sessão agora segue o caminho ${ROUTE_LABELS[route]}.`)
            // O tempo da sessão, as marcas do plano e a Conferência seguem o caminho em uso.
            for (const queryKey of [campaignSessionPrepKey(userId, campaignId), campaignPlanKey(userId, campaignId), preparationOverviewKey(userId, campaignId)]) void client.invalidateQueries({ queryKey, predicate: (query) => query.queryKey.join() !== key.join() })
            return result
        },
    }
}
export type SessionRouteActions = ReturnType<typeof useSessionRouteActions>
