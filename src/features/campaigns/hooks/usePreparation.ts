"use client"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { Campaign } from "../types"

export function usePreparation<T>(campaign: Campaign, kind: "characters" | "npcs") {
    const path = `/campaigns/${campaign.id}/${kind}`,
        client = useQueryClient()
    const queryKey = ["campaigns", campaign.me.userId, campaign.id, kind]
    const query = useQuery({
        queryKey,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<T[]>>(path, { signal })).data),
        refetchInterval: 15000,
        gcTime: 0,
        retry: false,
    })
    const mutation = useMutation({
        gcTime: 0,
        mutationFn: async ({
            suffix = "",
            method = "POST",
            body,
            revision,
        }: {
            suffix?: string
            method?: string
            body?: unknown
            revision?: number
        }) => {
            const headers = new Headers()
            if (revision) headers.set("If-Match", String(revision))
            if (!(body instanceof FormData)) headers.set("Content-Type", "application/json")
            const res = await fetch(`/api${path}${suffix}`, { method, headers, body: body instanceof FormData ? body : JSON.stringify(body) })
            const payload = await res.json()
            if (!res.ok) throw new Error(payload.error || "Não foi possível salvar.")
            return payload.data as T
        },
        onError: (err) => toast.error(err.message),
        onSettled: () => client.invalidateQueries({ queryKey }),
    })
    return {
        query,
        rows: query.isError || !Array.isArray(query.data) ? [] : query.data,
        save: mutation.mutateAsync,
        submit: mutation.mutate,
        pending: mutation.isPending,
    }
}
