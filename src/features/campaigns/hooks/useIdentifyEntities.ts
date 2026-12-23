"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/core/hooks/useAuth"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { IdentificationDto } from "../structure/dto"
import { campaignStructureKey, structurePath } from "./useCampaignStructure"

const POLL_MS = 2500

/** Quem é citado num texto do diário (DND-128). O pedido é um só; o resultado chega em segundo plano. */
export function useIdentifyEntities(campaignId: string, id: string | null) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = (identification: string | null) => [...campaignStructureKey(userId, campaignId), "identify", identification]
    const path = `${structurePath(campaignId)}/identify`
    const result = useQuery({
        queryKey: key(id),
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<IdentificationDto>>(`${path}/${id}`, { signal })).data),
        enabled: id !== null,
        retry: false,
        refetchInterval: (query) => (query.state.data?.state === "running" ? POLL_MS : false),
    })
    const start = useMutation({
        mutationFn: async (input: { text: string; entryId: string | null }) => unwrapApi((await api.post<ApiResponse<IdentificationDto>>(path, input)).data),
        onSuccess: (data) => client.setQueryData(key(data.id), data),
    })
    return { result, start }
}
