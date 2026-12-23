"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { StructureDto, StructureEstimateDto } from "../structure/dto"
import type { StructureCommand, StructureStartInput } from "../structure/schema"

/** Estruturação da campanha (DND-128), só do mestre. `campaigns.structure.changed` invalida a chave inteira. */
export const campaignStructureKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "structure"] as const
export const structurePath = (campaignId: string) => `/campaigns/${campaignId}/structure`

const REFRESH_MS = 5000

/** Enquanto a IA trabalha, a tela também se atualiza sozinha: o tempo real pode estar fora do ar. */
export function useCampaignStructure(campaignId: string, enabled = true) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignStructureKey(userId, campaignId), "current"],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<StructureDto>>(structurePath(campaignId), { signal })).data),
        enabled,
        retry: false,
        refetchInterval: (query) => (query.state.data?.run?.state === "running" ? REFRESH_MS : false),
    })
}

export function useStructureEstimate(campaignId: string, input: StructureStartInput | null) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignStructureKey(userId, campaignId), "estimate", input],
        queryFn: async ({ signal }) => unwrapApi((await api.post<ApiResponse<StructureEstimateDto>>(`${structurePath(campaignId)}/estimate`, input, { signal })).data),
        enabled: input !== null,
        retry: false,
    })
}

export type StructureResult = "saved" | "conflict" | "failed"

/** Toda ação leva a revisão que o mestre viu e devolve a proposta como ficou. */
export function useStructureActions(campaignId: string, revision: number) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = campaignStructureKey(userId, campaignId)
    const { mutateAsync, isPending } = useMutation({
        mutationFn: async ({ path, body, seen }: { path: string; body?: unknown; seen: number }) => unwrapApi((await api.post<ApiResponse<StructureDto>>(`${structurePath(campaignId)}/${path}`, body ?? {}, { headers: { "If-Match": String(seen) } })).data),
        onSuccess: (data) => client.setQueryData([...key, "current"], data),
        onError: () => client.invalidateQueries({ queryKey: key }),
    })
    const send = async (path: string, body?: unknown, seen = revision): Promise<StructureResult> => {
        try {
            await mutateAsync({ path, body, seen })
            return "saved"
        } catch (error) {
            toast.error(apiErrorMessage(error, "Não foi possível concluir. Tente de novo."))
            return apiErrorCode(error) === "REVISION_CONFLICT" ? "conflict" : "failed"
        }
    }
    return {
        busy: isPending,
        start: (input: StructureStartInput) => send("start", input),
        retry: () => send("retry"),
        cancel: () => send("cancel"),
        command: (command: StructureCommand, seen?: number) => send("commands", command, seen),
        approve: (ids: string[], expected: string[]) => send("approve", { ids, expected }),
        redo: (id: string, guidance: string) => send(`items/${id}/redo`, { guidance }),
        finish: () => send("finish"),
    }
}
export type StructureActions = ReturnType<typeof useStructureActions>
