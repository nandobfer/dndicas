"use client"
import { useEffect } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, unwrapApi, apiErrorMessage } from "@/lib/api"
import { trackCampaignAction } from "@/lib/observability/umami"
import type { ApiResponse } from "@/lib/types/api"
import type { Campaign, InvitePreview } from "../types"
import { forgetMaps } from "@/features/desktop/map-cache"
import type { CampaignEdit, CampaignInput } from "../schemas"
import { useCampaignRealtime } from "./useCampaignRealtime"

const root = "/campaigns"
const poll = { refetchInterval: 30000, refetchOnReconnect: true, retry: false, gcTime: 0 } as const
async function get<T>(path: string, signal: AbortSignal) {
    return unwrapApi((await api.get<ApiResponse<T>>(path, { signal })).data)
}
const onError = (error: unknown) => {
    toast.error(apiErrorMessage(error))
}

export function useCampaigns() {
    const { userId } = useAuth()
    useCampaignRealtime(userId)
    return useQuery({ ...poll, queryKey: ["campaigns", userId, "list"], queryFn: ({ signal }) => get<Campaign[]>(root, signal) })
}
export function useCampaign(id: string) {
    const { userId } = useAuth()
    const { revoke, revoked } = useCampaignRealtime(userId, id)
    const query = useQuery({
        ...poll,
        queryKey: ["campaigns", userId, id],
        enabled: !revoked,
        queryFn: ({ signal }) => get<Campaign>(`${root}/${encodeURIComponent(id)}`, signal),
    })
    useEffect(() => {
        if (!isAxiosError(query.error) || ![401, 403, 404].includes(query.error.response?.status ?? 0)) return
        if (query.data) revoke(id)
        // Perdeu o acesso com o aplicativo fechado: aqui não há nada a encerrar, só os mapas no disco.
        else void forgetMaps({ kind: "campaign", campaign: id })
    }, [query.error, query.data, id, revoke])
    return revoked ? { ...query, data: undefined, isLoading: true } : query
}

export function useSaveCampaign(id?: string) {
    const client = useQueryClient()
    return useMutation({
        mutationFn: async ({ input, file }: { input: CampaignInput | CampaignEdit; file: File | null | undefined }) => {
            const result = id ? await api.patch<ApiResponse<Campaign>>(`${root}/${id}`, input) : await api.post<ApiResponse<Campaign>>(root, input)
            const saved = unwrapApi(result.data)
            // Uma falha do armazenamento não deve repetir a criação.
            if (file !== undefined) {
                const path = `${root}/${saved.id}/cover`
                try {
                    if (file) {
                        const form = new FormData()
                        form.set("file", file)
                        await api.post(path, form, { headers: { "Content-Type": "multipart/form-data" } })
                    } else await api.delete(path)
                } catch (error) {
                    toast.error("Campanha salva, mas a capa não foi atualizada. " + apiErrorMessage(error, "Tente novamente em Editar."))
                }
            }
            return saved.id
        },
        onSuccess: () => {
            if (!id) trackCampaignAction("campanha_criada")
            void client.invalidateQueries({ queryKey: ["campaigns"] })
        },
        onError,
    })
}

export type Action = { kind: "archive" | "leave" } | { kind: "remove"; memberId: string } | { kind: "color"; primaryColor: string }
export function useCampaignAction(id: string) {
    const client = useQueryClient()
    const path = `${root}/${id}`
    return useMutation({
        mutationFn: async (action: Action) => {
            switch (action.kind) {
                case "remove":
                    await api.delete(`${path}/members/${action.memberId}`)
                    break
                case "color":
                    await api.patch(`${path}/members/me/color`, { primaryColor: action.primaryColor })
                    break
                default:
                    await api.post(`${path}/${action.kind}`)
            }
        },
        onSuccess: (_, action) => {
            if (action.kind === "leave") void forgetMaps({ kind: "campaign", campaign: id })
            else void client.invalidateQueries({ queryKey: ["campaigns"] })
        },
        onError,
    })
}

export function useInviteLink(id: string) {
    const { userId } = useAuth(),
        client = useQueryClient()
    const path = `${root}/${id}/invite`,
        queryKey = ["campaigns", userId, id, "invite"]
    const link = useQuery({ ...poll, queryKey, queryFn: ({ signal }) => get<{ token: string | null }>(path, signal) })
    const rotate = useMutation({
        mutationFn: async () => unwrapApi((await api.post<ApiResponse<{ token: string }>>(path)).data),
        onSuccess: async (data) => {
            await client.cancelQueries({ queryKey })
            client.setQueryData(queryKey, data)
        },
        onError,
    })
    return { link, rotate }
}
export function useCampaignInvite(token: string) {
    const { userId } = useAuth(),
        client = useQueryClient()
    const path = `${root}/invites/${encodeURIComponent(token)}`
    const preview = useQuery({ ...poll, queryKey: ["campaigns", userId, "preview", token], queryFn: ({ signal }) => get<InvitePreview>(path, signal) })
    const join = useMutation({
        mutationFn: async () => unwrapApi((await api.post<ApiResponse<{ campaignId: string }>>(path)).data),
        onSuccess: () => {
            trackCampaignAction("convite_aceito")
            void client.invalidateQueries({ queryKey: ["campaigns"] })
        },
        onError: (err) => {
            onError(err)
            void preview.refetch()
        },
    })
    return { preview, join }
}
