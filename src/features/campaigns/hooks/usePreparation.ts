"use client"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { isAxiosError } from "axios"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { Campaign } from "../types"
import { campaignJournalKey } from "./useCampaignJournal"
import { campaignPregensKey } from "./usePregens"
import { campaignReadinessKey } from "./useCampaignReadiness"
import { useRefreshOnShow } from "./useRefreshOnShow"

/** `active: false` (aba oculta da Preparação) desliga o polling; ao voltar, a consulta atualiza em segundo plano. */
export function usePreparation<T>(campaign: Campaign, kind: "characters" | "npcs", paused = false, { active = true }: { active?: boolean } = {}) {
    const path = `/campaigns/${campaign.id}/${kind}`,
        client = useQueryClient()
    const queryKey = ["campaigns", campaign.me.userId, campaign.id, kind]
    const query = useQuery({
        queryKey,
        queryFn: async ({ signal }) => {
            try {
                return unwrapApi((await api.get<ApiResponse<T[]>>(path, { signal })).data)
            } catch (error) {
                if (!signal.aborted && isAxiosError(error) && [401, 403, 404].includes(error.response?.status ?? 0)) {
                    client.setQueryData(queryKey, [])
                }
                throw error
            }
        },
        refetchInterval: active ? 15000 : false,
        refetchOnMount: active,
        gcTime: 0,
        retry: false,
    })
    useRefreshOnShow(active, () => query.refetch())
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
            if (paused || query.isError) throw new Error("Salvamento pausado. Aguarde a atualização da campanha.")
            const headers = new Headers()
            if (revision) headers.set("If-Match", String(revision))
            if (!(body instanceof FormData)) headers.set("Content-Type", "application/json")
            const res = await fetch(`/api${path}${suffix}`, { method, headers, body: body instanceof FormData ? body : JSON.stringify(body) })
            const payload = await res.json()
            if (!res.ok) throw new Error(payload.error || "Não foi possível salvar.", { cause: payload.code })
            return payload.data as T
        },
        onError: (err) => {
            if (err.cause !== "PORTRAIT_UNAVAILABLE") toast.error(err.message)
        },
        // Os registros do mundo e o diário mostram nome, retrato e vínculo das fichas.
        onSettled: () => {
            void client.invalidateQueries({ queryKey: campaignJournalKey(campaign.me.userId, campaign.id) })
            // Devolver um personagem preparado solta a vaga no banco.
            if (kind === "characters") {
                void client.invalidateQueries({ queryKey: campaignPregensKey(campaign.me.userId, campaign.id) })
                void client.invalidateQueries({ queryKey: campaignReadinessKey(campaign.me.userId, campaign.id) })
            }
            return client.invalidateQueries({ queryKey })
        },
    })
    return {
        query,
        rows: Array.isArray(query.data) ? query.data : [],
        save: mutation.mutateAsync,
        submit: mutation.mutate,
        pending: mutation.isPending,
    }
}
