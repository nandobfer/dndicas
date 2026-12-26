"use client"

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { CastDto, CastEstimateDto, CastPlacedDto } from "../cast/dto"
import type { CastLifeInput, CastPlaceInput, CastPrepareInput, CastUpdateInput } from "../cast/schema"
import type { SheetChoice } from "../cast/types"
import { campaignSessionPrepKey } from "./useCampaignSessionPrep"

/** Elenco da sessão (DND-135), só do mestre. `campaigns.cast.changed`, o roteiro e a mesa invalidam a chave inteira. */
export const campaignCastKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "cast"] as const
const pathOf = (campaignId: string, sessionId: string) => `/campaigns/${campaignId}/cast/${sessionId}`
const REFRESH_MS = 4000

/** Com alguém em preparo, a tela também se atualiza sozinha: o tempo real pode estar fora do ar. */
export function useCampaignCast(campaignId: string, sessionId: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignCastKey(userId, campaignId), sessionId],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<CastDto>>(pathOf(campaignId, sessionId), { signal })).data),
        retry: false,
        refetchInterval: (query) => (query.state.data?.members.some((member) => member.busy) ? REFRESH_MS : false),
    })
}

export function useCastEstimate(campaignId: string, sessionId: string, input: CastPrepareInput) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignCastKey(userId, campaignId), sessionId, "estimate", input],
        queryFn: async ({ signal }) => unwrapApi((await api.post<ApiResponse<CastEstimateDto>>(`${pathOf(campaignId, sessionId)}/estimate`, input, { signal })).data),
        enabled: input.items.length > 0,
        placeholderData: keepPreviousData,
        retry: false,
    })
}

export type CastResult = "saved" | "conflict" | "failed"
export type RewriteBody = { guidance: string; sheet?: Exclude<SheetChoice, { kind: "linked" }> }

/** Toda ação leva a revisão que o mestre viu e devolve o elenco como ficou. */
export function useCastActions(campaignId: string, sessionId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = [...campaignCastKey(userId, campaignId), sessionId]
    const { mutateAsync, isPending } = useMutation({
        mutationFn: async ({ path, body, seen }: { path: string; body?: unknown; seen?: number }) =>
            unwrapApi((await api.post<ApiResponse<CastDto | CastPlacedDto>>(`${pathOf(campaignId, sessionId)}/${path}`, body ?? {}, seen === undefined ? undefined : { headers: { "If-Match": String(seen) } })).data),
        onSuccess: (data) => {
            client.setQueryData(key, "cast" in data ? data.cast : data)
            void client.invalidateQueries({ queryKey: campaignSessionPrepKey(userId, campaignId) })
            void client.invalidateQueries({ queryKey: [...key, "distribution"] })
        },
        onError: () => client.invalidateQueries({ queryKey: key }),
    })
    const send = async (path: string, body?: unknown, seen?: number, done?: (data: CastDto | CastPlacedDto) => void): Promise<CastResult> => {
        try {
            const data = await mutateAsync({ path, body, seen })
            done?.(data)
            return "saved"
        } catch (error) {
            toast.error(apiErrorMessage(error, "Não foi possível concluir. Tente de novo."))
            return apiErrorCode(error) === "REVISION_CONFLICT" ? "conflict" : "failed"
        }
    }
    type Seen = { id: string; revision: number }
    return {
        busy: isPending,
        prepare: (input: CastPrepareInput) => send("prepare", input),
        update: ({ id, revision }: Seen, input: CastUpdateInput) => send(`${id}/update`, input, revision),
        cancel: ({ id, revision }: Seen) => send(`${id}/cancel`, undefined, revision),
        rewrite: ({ id, revision }: Seen, input: RewriteBody) => send(`${id}/rewrite`, input, revision),
        renew: ({ id, revision }: Seen, slot: number) => send(`${id}/renew`, { slot }, revision),
        suggestion: ({ id, revision }: Seen, accept: boolean) => send(`${id}/suggestion`, { accept }, revision),
        review: ({ id, revision }: Seen) => send(`${id}/review`, undefined, revision),
        life: ({ id, revision }: Seen, input: CastLifeInput) => send(`${id}/life`, input, revision),
        place: (input: CastPlaceInput) =>
            send("place", input, undefined, (data) => {
                if (!("cast" in data)) return
                const { placed, skipped, held } = data
                toast.success(placed ? `${placed} ${placed === 1 ? "token foi" : "tokens foram"} para a cena.${held ? ` ${held} ${held === 1 ? "fica reservado" : "ficam reservados"} para o encontro.` : ""}${skipped ? ` ${skipped} já ${skipped === 1 ? "estava" : "estavam"} nela.` : ""}` : "Todos já estavam nesta cena.")
            }),
    }
}
export type CastActions = ReturnType<typeof useCastActions>
