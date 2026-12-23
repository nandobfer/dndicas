"use client"

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { ChapterDto, ChapterEstimateDto, ChaptersDto } from "../chapters/dto"
import type { ChapterCommand, ChapterStartInput } from "../chapters/schema"
import { campaignPlanKey } from "./useCampaignPlan"
import { preparationOverviewKey } from "./useCampaignWorld"

/** Preparação de capítulos (DND-129), só do mestre. `campaigns.chapters.changed` e o plano invalidam a chave inteira. */
export const campaignChaptersKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "chapters"] as const
const pathOf = (campaignId: string) => `/campaigns/${campaignId}/chapters`

const REFRESH_MS = 5000

/** Enquanto a IA trabalha, a tela também se atualiza sozinha: o tempo real pode estar fora do ar. */
export function useCampaignChapters(campaignId: string, enabled = true) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignChaptersKey(userId, campaignId), "list"],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<ChaptersDto>>(pathOf(campaignId), { signal })).data),
        enabled,
        retry: false,
        refetchInterval: (query) => (query.state.data?.runs.some((run) => run.state === "running") ? REFRESH_MS : false),
    })
}

export function useCampaignChapter(campaignId: string, chapterId: string | null) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignChaptersKey(userId, campaignId), "chapter", chapterId],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<ChapterDto>>(`${pathOf(campaignId)}/${chapterId}`, { signal })).data),
        enabled: chapterId !== null,
        retry: false,
        refetchInterval: (query) => (query.state.data?.run.state === "running" ? REFRESH_MS : false),
    })
}

export function useChaptersEstimate(campaignId: string, input: ChapterStartInput | null) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignChaptersKey(userId, campaignId), "estimate", input],
        queryFn: async ({ signal }) => unwrapApi((await api.post<ApiResponse<ChapterEstimateDto>>(`${pathOf(campaignId)}/estimate`, input, { signal })).data),
        enabled: input !== null,
        placeholderData: keepPreviousData,
        retry: false,
    })
}

export type ChapterResult = "saved" | "conflict" | "failed"

/** Toda ação leva a revisão que o mestre viu. As de um capítulo devolvem a preparação dele como ficou. */
export function useChapterActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = campaignChaptersKey(userId, campaignId)
    const { mutateAsync, isPending } = useMutation({
        mutationFn: async ({ path, body, seen }: { path: string; body?: unknown; seen?: number }) =>
            unwrapApi((await api.post<ApiResponse<ChapterDto | ChaptersDto>>(`${pathOf(campaignId)}/${path}`, body ?? {}, seen === undefined ? undefined : { headers: { "If-Match": String(seen) } })).data),
        onSuccess: (data) => {
            if ("runs" in data) {
                client.setQueryData([...key, "list"], data)
                return void client.invalidateQueries({ queryKey: [...key, "chapter"] })
            }
            client.setQueryData([...key, "chapter", data.run.chapterId], data)
            void client.invalidateQueries({ queryKey: [...key, "list"] })
        },
        onError: () => client.invalidateQueries({ queryKey: key }),
    })
    const send = async (path: string, body?: unknown, seen?: number): Promise<ChapterResult> => {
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
        start: (input: ChapterStartInput) => send("start", input),
        retry: (id: string, seen: number) => send(`${id}/retry`, undefined, seen),
        cancel: (id: string) => send(`${id}/cancel`),
        command: (id: string, seen: number, command: ChapterCommand) => send(`${id}/commands`, command, seen),
        redo: (id: string, seen: number, part: string, guidance: string) => send(`${id}/parts/${part}/redo`, { guidance }, seen),
        /** Só termina com o plano novo já lido: é ele que a linha do tempo mostra ao voltar. */
        apply: async (id: string, seen: number, planRevision: number, expected: string[]) => {
            const result = await send(`${id}/apply`, { planRevision, expected }, seen)
            if (result === "failed") return result
            await client.invalidateQueries({ queryKey: campaignPlanKey(userId, campaignId) })
            void client.invalidateQueries({ queryKey: preparationOverviewKey(userId, campaignId) })
            return result
        },
    }
}
export type ChapterActions = ReturnType<typeof useChapterActions>
