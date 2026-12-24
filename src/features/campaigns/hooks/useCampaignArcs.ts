"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { StoryCalendar } from "../arcs/calendar"
import type { ArcsDto } from "../arcs/dto"
import type { ArcOutcomeInput, ArcStepInput, ClockInput, ManualMoveInput, ReviewInput, SpanInput, StoryDateInput } from "../arcs/schema"

/** Arcos, tempo e relógios (DND-141), só do mestre. `campaigns.arcs.changed`, o plano, o diário e as partidas invalidam a chave. */
export const campaignArcsKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "arcs"] as const
const pathOf = (campaignId: string) => `/campaigns/${campaignId}/arcs`

const REFRESH_MS = 5000

/** Enquanto a IA lê, a tela também se atualiza sozinha: o tempo real pode estar fora do ar. */
export function useCampaignArcs(campaignId: string, enabled = true) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: campaignArcsKey(userId, campaignId),
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<ArcsDto>>(pathOf(campaignId), { signal })).data),
        enabled,
        retry: false,
        refetchInterval: (query) => (query.state.data?.run.state === "running" || query.state.data?.run.state === "waiting" ? REFRESH_MS : false),
    })
}

type Records = { spans: SpanInput; dates: StoryDateInput; clocks: ClockInput }
/** `revision` é a do que muda; sem ela, `PUT` cria. */
export type ArcsAction =
    | { [K in keyof Records]: { method: "put"; path: `${K}/${string}`; revision?: number; body: Records[K] } }[keyof Records]
    | { method: "delete"; path: `${keyof Records}/${string}`; revision: number }
    | { method: "put"; path: "calendar"; revision: number; body: StoryCalendar }
    | { method: "post"; path: "review"; body: ReviewInput }
    | { method: "post"; path: "moves"; body: ManualMoveInput }
    | { method: "post"; path: "steps"; body: ArcStepInput }
    | { method: "post"; path: "outcome"; body: ArcOutcomeInput }
    | { method: "post"; path: "analyze"; revision: number }
    | { method: "post"; path: "ideas"; revision: number; body: { arcId: string } }
    | { method: "post"; path: "idea-drop"; body: { arcId: string; ideaId: string } }
    | { method: "post"; path: "auto"; revision: number; body: { auto: boolean } }

/** Toda ação devolve a área refeita. */
export function useArcActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = campaignArcsKey(userId, campaignId)
    const { mutateAsync, isPending } = useMutation({
        mutationFn: async (action: ArcsAction) =>
            unwrapApi(
                (
                    await api.request<ApiResponse<ArcsDto>>({
                        method: action.method,
                        url: `${pathOf(campaignId)}/${action.path}`,
                        data: "body" in action ? action.body : undefined,
                        headers: { "X-Operation": randomId(), ...("revision" in action && action.revision !== undefined ? { "If-Match": String(action.revision) } : {}) },
                    })
                ).data,
            ),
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
    const run = (action: ArcsAction) => mutateAsync(action).then(
        () => true,
        () => false,
    )
    return { run, pending: isPending }
}
export type ArcActions = ReturnType<typeof useArcActions>
