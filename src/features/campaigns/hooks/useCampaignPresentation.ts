"use client"

import { useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import { CONFIRM_EXPOSURE_HEADER } from "../presentation/constants"
import type { PresentationDraft } from "../presentation/schema"
import type { MasterPresentation, PresentationDto } from "../presentation/types"
import type { Campaign } from "../types"

const IDLE_MS = 30_000
const RUNNING_MS = 3_000
export const campaignPresentationKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "presentation"] as const

export interface Refusal {
    message: string
    conflict: boolean
    /** Nomes que o grupo ainda não vê; `stamp` é a confirmação só deles. */
    exposure?: { names: string[]; stamp: string }
}
export type Outcome = { ok: true; master?: MasterPresentation; saved?: number } | { ok: false; refusal: Refusal }

function refusalOf(error: unknown): Refusal {
    const code = apiErrorCode(error)
    const details = isAxiosError(error) ? (error.response?.data as ApiResponse<never> | undefined)?.details : undefined
    return {
        message: apiErrorMessage(error, "Não foi possível salvar. Verifique a conexão e tente de novo."),
        conflict: code === "REVISION_CONFLICT",
        ...(code === "MASTER_ONLY" && details ? { exposure: details as Refusal["exposure"] } : {}),
    }
}

/** Apresentação da aventura (DND-171): o jogador recebe só a cópia publicada; o mestre, também o rascunho e a sugestão da IA. */
export function useCampaignPresentation(campaign: Campaign) {
    const client = useQueryClient()
    const queryKey = campaignPresentationKey(campaign.me.userId, campaign.id)
    const path = `/campaigns/${campaign.id}/presentation`
    const query = useQuery({
        queryKey,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<PresentationDto>>(path, { signal })).data),
        retry: false,
        refetchInterval: ({ state }) => (state.data?.master?.generation ? RUNNING_MS : IDLE_MS),
        refetchOnReconnect: true,
    })
    const { mutateAsync, isPending } = useMutation({ retry: false, mutationFn: (run: () => Promise<{ data: ApiResponse<PresentationDto> }>) => run().then(({ data }) => unwrapApi(data)) })
    /** Sem resposta, repetir usa a mesma operação: o servidor não paga outra chamada. */
    const operation = useRef<{ id: string; fresh: boolean }>(undefined)

    async function attempt(run: () => Promise<{ data: ApiResponse<PresentationDto> }>): Promise<Outcome> {
        try {
            const { saved, ...data } = await mutateAsync(run)
            // Uma leitura antiga em curso não pode voltar por cima da resposta.
            await client.cancelQueries({ queryKey })
            client.setQueryData(queryKey, data)
            return { ok: true, master: data.master, saved }
        } catch (error) {
            const refusal = refusalOf(error)
            if (!refusal.exposure) await client.invalidateQueries({ queryKey })
            return { ok: false, refusal }
        }
    }
    return {
        query,
        published: query.data?.published ?? null,
        master: query.data?.master,
        busy: isPending,
        save: (draft: PresentationDraft, revision: number) => attempt(() => api.put(path, draft, { headers: { "If-Match": revision } })),
        publish: (revision: number, stamp?: string) => attempt(() => api.post(`${path}/publish`, {}, { headers: { "If-Match": revision, ...(stamp ? { [CONFIRM_EXPOSURE_HEADER]: stamp } : {}) } })),
        withdraw: () => attempt(() => api.delete(`${path}/publish`)),
        suggest: async (fresh: boolean) => {
            if (operation.current?.fresh !== fresh) operation.current = { id: randomId(), fresh }
            const { id } = operation.current
            const outcome = await attempt(() => api.post(`${path}/suggest`, { fresh }, { headers: { "X-Operation": id } }))
            if (outcome.ok) operation.current = undefined
            return outcome
        },
        /** Para só a geração que estava na tela. */
        stop: (generation: string) => attempt(() => api.delete(`${path}/suggest`, { headers: { "X-Operation": generation } })),
    }
}
export type PresentationState = ReturnType<typeof useCampaignPresentation>
