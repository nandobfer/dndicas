"use client"

import { useEffect } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { ReviewDecision } from "../atlas/assembly-schema"
import type { AssemblyDto, AssemblyEstimateDto } from "../atlas/types"
import { campaignAtlasKey } from "./useCampaignAtlas"
import { campaignJournalKey } from "./useCampaignJournal"

/** Montagem do atlas pela IA (DND-155), só do mestre. A chave fica dentro da do atlas: o mesmo aviso atualiza as duas. */
const REFRESH_MS = 3000
const pathOf = (campaignId: string) => `/campaigns/${campaignId}/atlas/assembly`

export function useAtlasAssembly(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const atlas = campaignAtlasKey(userId, campaignId)
    const query = useQuery({
        queryKey: [...atlas, "assembly"],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<AssemblyDto>>(pathOf(campaignId), { signal })).data),
        retry: false,
        // O tempo real pode estar fora do ar.
        refetchInterval: (query) => (query.state.data?.state === "running" ? REFRESH_MS : false),
    })
    const { data } = query
    const step = data?.state ? `${data.state}:${data.progress.stage}:${data.progress.done}` : null
    // Os lugares e os mapas aparecem conforme entram.
    useEffect(() => {
        if (step) void client.invalidateQueries({ queryKey: [...campaignAtlasKey(userId, campaignId), "me"] })
    }, [client, userId, campaignId, step])

    const { mutateAsync, isPending } = useMutation({
        retry: false,
        networkMode: "always",
        mutationFn: async ({ method, path = "", body, revision }: { method: "post" | "delete"; path?: string; body?: unknown; revision?: number }) =>
            unwrapApi((await api.request<ApiResponse<null>>({ method, url: `${pathOf(campaignId)}${path}`, data: body, headers: { "X-Operation": randomId(), ...(revision ? { "If-Match": String(revision) } : {}) } })).data),
        onSettled: () => Promise.all([atlas, campaignJournalKey(userId, campaignId)].map((queryKey) => client.invalidateQueries({ queryKey }))),
    })
    const send = (write: Parameters<typeof mutateAsync>[0]) =>
        mutateAsync(write).then(
            () => true,
            (error: unknown) => {
                toast.error(apiErrorMessage(error, "Não foi possível salvar. Verifique a conexão e tente de novo."))
                return false
            },
        )
    return {
        data,
        failed: query.isError && !data,
        busy: isPending,
        /** `estimate`: a referência da estimativa na tela. Se o trabalho mudou, nada começa e ela é calculada de novo. */
        start: (estimate: string | null) => send({ method: "post", body: { estimate }, revision: data?.revision }),
        cancel: () => send({ method: "delete" }),
        decide: (body: ReviewDecision) => send({ method: "post", path: "/review", body }),
    }
}
export type AtlasAssembly = ReturnType<typeof useAtlasAssembly>

/** O que a próxima montagem faria e quanto custaria. Sempre calculado de novo ao abrir. */
export function useAssemblyEstimate(campaignId: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignAtlasKey(userId, campaignId), "assembly-estimate"],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<AssemblyEstimateDto>>(`${pathOf(campaignId)}/estimate`, { signal })).data),
        retry: false,
        gcTime: 0,
    })
}
