"use client"

import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { HistoryApplyDto, HistoryChoicesDto, HistoryDto, HistoryEstimateDto, HistoryWithdrawDto } from "../history/dto"
import type { HistoryApproveInput, HistoryCommand, HistoryStartInput } from "../history/schema"
import { EMPTY_CONTENT } from "../history/types"

/** Reconstrução do histórico (DND-145), só do mestre. `campaigns.history.changed` invalida a chave inteira. */
export const campaignHistoryKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "history"] as const
export const historyPath = (campaignId: string) => `/campaigns/${campaignId}/history`

const REFRESH_MS = 5000

export function clearHistoryNoteSources(client: QueryClient, userId: string, campaignId: string) {
    const key = campaignHistoryKey(userId, campaignId)
    void client.cancelQueries({ queryKey: key, predicate: ({ queryKey }) => ["current", "sources"].includes(String(queryKey[key.length])) })
    client.setQueryData<HistoryChoicesDto>([...key, "sources"], data => data && { ...data, notes: [] })
    client.setQueryData<HistoryDto>([...key, "current"], data => {
        if (!data) return data
        const titles = Object.entries(data.sources.titles).filter(([key]) => !key.startsWith("note:"))
        if (!data.run?.config.notes.length && titles.length === Object.keys(data.sources.titles).length) return data
        // Só o servidor conhece as dependências sem citação. Até ele responder, preserva
        // identidade e revisão para a edição local, ocultando texto e fontes das propostas.
        return {
            ...data,
            sources: { ...data.sources, titles: Object.fromEntries(titles) },
            items: data.items.map(item => ({
                ...item, sources: [], update: null,
                machine: { ...EMPTY_CONTENT, title: "Conferindo fontes…", entity: item.machine.entity },
                edit: null, alerts: ["hidden" as const],
            })),
        }
    })
}

/** Enquanto a IA trabalha, a tela também se atualiza sozinha: o tempo real pode estar fora do ar. */
export function useCampaignHistory(campaignId: string, enabled = true) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignHistoryKey(userId, campaignId), "current"],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<HistoryDto>>(historyPath(campaignId), { signal })).data),
        enabled,
        retry: false,
        refetchInterval: (query) => (query.state.data?.run?.state === "running" ? REFRESH_MS : false),
    })
}

export function useHistoryChoices(campaignId: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignHistoryKey(userId, campaignId), "sources"],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<HistoryChoicesDto>>(`${historyPath(campaignId)}/sources`, { signal })).data),
        retry: false,
    })
}

export function useHistoryEstimate(campaignId: string, input: HistoryStartInput) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignHistoryKey(userId, campaignId), "estimate", input],
        queryFn: async ({ signal }) => unwrapApi((await api.post<ApiResponse<HistoryEstimateDto>>(`${historyPath(campaignId)}/estimate`, input, { signal })).data),
        retry: false,
    })
}

/** A rodada leva a revisão dela; cada item leva a dele no corpo. Toda ação devolve a proposta como ficou. */
export function useHistoryActions(campaignId: string, revision: number) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = campaignHistoryKey(userId, campaignId)
    const { mutateAsync, isPending } = useMutation({
        mutationFn: async ({ path, body, headers }: { path: string; body?: unknown; headers?: Record<string, string> }) => unwrapApi((await api.post<ApiResponse<unknown>>(`${historyPath(campaignId)}/${path}`, body ?? {}, { headers })).data),
        onError: () => client.invalidateQueries({ queryKey: key }),
    })
    const send = async <T,>(path: string, body?: unknown, headers?: Record<string, string>): Promise<T | null> => {
        try {
            return (await mutateAsync({ path, body, headers })) as T
        } catch (error) {
            toast.error(apiErrorMessage(error, "Não foi possível concluir. Tente de novo."))
            return null
        }
    }
    const show = (history: HistoryDto | null) => {
        if (history) client.setQueryData([...key, "current"], history)
        return history !== null
    }
    const run = async (path: string, body?: unknown) => show(await send<HistoryDto>(path, body, { "If-Match": String(revision) }))
    const decide = async <T,>(path: string, body: unknown, headers?: Record<string, string>) => {
        const data = await send<{ result: T; history: HistoryDto }>(path, body, headers)
        show(data?.history ?? null)
        return data?.result ?? null
    }
    return {
        busy: isPending,
        start: (input: HistoryStartInput) => run("start", input),
        future: () => run("future"),
        retry: () => run("retry"),
        cancel: () => run("cancel"),
        command: (command: HistoryCommand) => run("commands", command),
        /** `operation` é o mesmo ao repetir um pedido que falhou no meio: o que já entrou não entra de novo. */
        approve: (input: HistoryApproveInput, operation: string) => decide<HistoryApplyDto>("approve", input, { "X-Operation": operation }),
        withdraw: (input: { item: { id: string; revision: number } } | { batch: string }) => decide<HistoryWithdrawDto>("withdraw", input),
    }
}
export type HistoryActions = ReturnType<typeof useHistoryActions>
