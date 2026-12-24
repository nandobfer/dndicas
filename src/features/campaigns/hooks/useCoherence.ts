"use client"

import { useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import type { z } from "zod"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { CoherenceDto, SimulationDto } from "../coherence/dto"
import type { CheckInput, DecisionInput, ForwardInput, simulationSchema } from "../coherence/schema"
import { campaignReconcileKey } from "./useReconciliation"

/** Verificação de coerência e simulação (DND-143), só do mestre. Tudo o que muda a preparação invalida as duas telas. */
export const campaignCoherenceKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "coherence"] as const
const simulationKey = (userId: string | null | undefined, campaignId: string) => [...campaignCoherenceKey(userId, campaignId), "simulation"] as const
const pathOf = (campaignId: string) => `/campaigns/${campaignId}/coherence`
const REFRESH_MS = 4000

/** Enquanto a IA lê, a tela também se atualiza sozinha: o tempo real pode estar fora do ar. */
const refresh = (data: CoherenceDto | SimulationDto | undefined) => (data?.run.state === "running" ? REFRESH_MS : false)

export function useCoherence(campaignId: string, enabled = true) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: campaignCoherenceKey(userId, campaignId),
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<CoherenceDto>>(pathOf(campaignId), { signal })).data),
        enabled,
        retry: false,
        refetchInterval: (query) => refresh(query.state.data),
    })
}
export function useSimulation(campaignId: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: simulationKey(userId, campaignId),
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<SimulationDto>>(`${pathOf(campaignId)}/simulation`, { signal })).data),
        retry: false,
        refetchInterval: (query) => refresh(query.state.data),
    })
}

/** `revision`: a da leitura por IA ou a da hipótese. */
export type CoherenceAction =
    | { method: "post"; path: "stop" }
    | { method: "post"; path: "check"; body: CheckInput }
    | { method: "post"; path: "decide"; body: DecisionInput }
    | { method: "post"; path: "forward"; body: ForwardInput }
    | { method: "post"; path: "analyze" | "simulation/analyze"; revision: number }
    | { method: "put"; path: "simulation"; revision: number; body: z.input<typeof simulationSchema> }
    | { method: "delete"; path: "simulation"; revision: number }

/** Toda ação devolve a tela dela refeita. */
export function useCoherenceActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = campaignCoherenceKey(userId, campaignId)
    /** O pedido que ficou sem resposta: repeti-lo leva a mesma identidade, e o servidor não cobra de novo. */
    const lost = useRef<{ request: string; operation: string } | null>(null)
    const { mutateAsync, isPending } = useMutation({
        mutationFn: async (action: CoherenceAction) => {
            const request = JSON.stringify(action)
            const operation = lost.current?.request === request ? lost.current.operation : randomId()
            lost.current = { request, operation }
            const { data } = await api.request<ApiResponse<CoherenceDto | SimulationDto>>({
                method: action.method,
                url: `${pathOf(campaignId)}/${action.path}`,
                data: "body" in action ? action.body : undefined,
                headers: { "X-Operation": operation, ...("revision" in action ? { "If-Match": String(action.revision) } : {}) },
            })
            lost.current = null
            return unwrapApi(data)
        },
        onSuccess: async (data, action) => {
            const own = action.path.startsWith("simulation") ? simulationKey(userId, campaignId) : key
            await client.cancelQueries({ queryKey: key })
            client.setQueryData(own, data)
            // A outra tela e os Ajustes seguem o que mudou aqui.
            void client.invalidateQueries({ queryKey: key, predicate: (query) => query.queryKey.length !== own.length })
            if (action.path === "forward") void client.invalidateQueries({ queryKey: campaignReconcileKey(userId, campaignId) })
        },
        onError: (error) => {
            // Recusado pelo servidor: um novo pedido é outro pedido.
            if (apiErrorCode(error)) lost.current = null
            toast.error(apiErrorMessage(error, "Não foi possível concluir. Verifique a conexão e tente de novo."))
            void client.invalidateQueries({ queryKey: key })
        },
    })
    /** `true`: feito. */
    const run = (action: CoherenceAction) => mutateAsync(action).then(
        () => true,
        () => false,
    )
    return { run, pending: isPending }
}
export type CoherenceActions = ReturnType<typeof useCoherenceActions>
