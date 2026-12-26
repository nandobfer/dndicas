"use client"

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { PregenPart } from "../pregens/constants"
import type { PregenApprovalDto, PregenDraftsDto, PregenEstimateDto } from "../pregens/dto"
import type { PregenApproval, PregenRequest } from "../pregens/schema"
import type { Campaign } from "../types"
import { campaignPregensKey } from "./usePregens"

const REFRESH_MS = 4000
const pathOf = (campaignId: string) => `/campaigns/${campaignId}/pregen-drafts`

/** Personagens criados pela IA (DND-170), só do mestre. A chave fica dentro da do banco: o que muda um relê o outro. */
export function usePregenDrafts(campaign: Campaign, { active = true, paused = false }: { active?: boolean; paused?: boolean } = {}) {
    const client = useQueryClient()
    const bank = campaignPregensKey(campaign.me.userId, campaign.id)
    const queryKey = [...bank, "drafts"]
    const query = useQuery({
        queryKey,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<PregenDraftsDto>>(pathOf(campaign.id), { signal })).data),
        enabled: active,
        gcTime: 0,
        retry: false,
        // O tempo real pode estar fora do ar enquanto algo é criado.
        refetchInterval: ({ state: { data } }) => (active && data && (data.batches.some((batch) => batch.state === "running") || data.drafts.some((draft) => draft.busy)) ? REFRESH_MS : false),
    })
    const { mutateAsync, isPending } = useMutation({
        gcTime: 0,
        mutationFn: async ({ path, body, seen }: { path: string; body?: unknown; seen?: number }) => {
            if (paused) throw new Error("Salvamento pausado. Aguarde a atualização da campanha.")
            return unwrapApi((await api.post<ApiResponse<PregenDraftsDto | PregenApprovalDto>>(`${pathOf(campaign.id)}/${path}`, body ?? {}, seen === undefined ? undefined : { headers: { "If-Match": String(seen) } })).data)
        },
        onSuccess: (data) => client.setQueryData(queryKey, "refused" in data ? data.drafts : data),
        onSettled: () => client.invalidateQueries({ queryKey: bank }),
    })
    const send = async (path: string, body?: unknown, seen?: number) => {
        try {
            return await mutateAsync({ path, body, seen })
        } catch (error) {
            toast.error(apiErrorMessage(error, "Não foi possível concluir. Tente de novo."))
            return null
        }
    }
    type Seen = { id: string; revision: number }
    return {
        query,
        busy: isPending,
        generate: (input: PregenRequest) => send("generate", input),
        approve: async (items: PregenApproval["items"]) => (await send("approve", { items })) as PregenApprovalDto | null,
        redo: ({ id, revision }: Seen, part: PregenPart, guidance: string) => send(`${id}/redo`, { part, guidance }, revision),
        resume: ({ id, revision }: Seen) => send(`${id}/resume`, undefined, revision),
        stop: ({ id }: Seen) => send(`${id}/stop`),
        discard: ({ id, revision }: Seen) => send(`${id}/discard`, undefined, revision),
        stopBatch: ({ id }: Seen) => send(`batches/${id}/stop`),
        retryBatch: ({ id, revision }: Seen) => send(`batches/${id}/retry`, undefined, revision),
        dismissBatch: ({ id }: Seen) => send(`batches/${id}/dismiss`),
    }
}
export type PregenDraftsState = ReturnType<typeof usePregenDrafts>

export function usePregenEstimate(campaign: Campaign, input: { count: number; portraits: boolean }) {
    return useQuery({
        queryKey: [...campaignPregensKey(campaign.me.userId, campaign.id), "drafts", "estimate", input],
        queryFn: async ({ signal }) => unwrapApi((await api.post<ApiResponse<PregenEstimateDto>>(`${pathOf(campaign.id)}/estimate`, input, { signal })).data),
        placeholderData: keepPreviousData,
        gcTime: 0,
        retry: false,
    })
}
