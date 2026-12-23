"use client"

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { PrepEstimateDto, PrepVersionDetailDto, PrepVersionDto, SessionPrepDto, SessionPrepsDto } from "../session-prep/dto"
import type { BlockAddInput, BlockCommand, PrepStartInput, RecordsInput, RewriteInput, SceneCommand } from "../session-prep/schema"
import { campaignPlanKey } from "./useCampaignPlan"
import { preparationOverviewKey } from "./useCampaignWorld"

/** Preparação de sessões (DND-130), só do mestre. `campaigns.session-prep.changed`, o plano e a mesa invalidam a chave inteira. */
export const campaignSessionPrepKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "sessions"] as const
const pathOf = (campaignId: string) => `/campaigns/${campaignId}/session-prep`

const REFRESH_MS = 5000

/** Enquanto a IA trabalha, a tela também se atualiza sozinha: o tempo real pode estar fora do ar. */
export function useSessionPreps(campaignId: string, enabled = true) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignSessionPrepKey(userId, campaignId), "list"],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<SessionPrepsDto>>(pathOf(campaignId), { signal })).data),
        enabled,
        retry: false,
        refetchInterval: (query) => (query.state.data?.sessions.some(({ run }) => run?.state === "running") ? REFRESH_MS : false),
    })
}

export function useSessionPrep(campaignId: string, sessionId: string | null) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignSessionPrepKey(userId, campaignId), "session", sessionId],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<SessionPrepDto>>(`${pathOf(campaignId)}/${sessionId}`, { signal })).data),
        enabled: sessionId !== null,
        retry: false,
        refetchInterval: (query) => (query.state.data?.run?.state === "running" ? REFRESH_MS : false),
    })
}

export function useSessionPrepEstimate(campaignId: string, input: PrepStartInput | null) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignSessionPrepKey(userId, campaignId), "estimate", input],
        queryFn: async ({ signal }) => unwrapApi((await api.post<ApiResponse<PrepEstimateDto>>(`${pathOf(campaignId)}/estimate`, input, { signal })).data),
        enabled: input !== null,
        placeholderData: keepPreviousData,
        retry: false,
    })
}

export function usePrepVersions(campaignId: string, sessionId: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignSessionPrepKey(userId, campaignId), "versions", sessionId],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<PrepVersionDto[]>>(`${pathOf(campaignId)}/${sessionId}/versions`, { signal })).data),
        retry: false,
    })
}
export function usePrepVersion(campaignId: string, sessionId: string, version: number | null) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignSessionPrepKey(userId, campaignId), "versions", sessionId, version],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<PrepVersionDetailDto>>(`${pathOf(campaignId)}/${sessionId}/versions/${version}`, { signal })).data),
        enabled: version !== null,
        retry: false,
    })
}

export type PrepResult = "saved" | "conflict" | "failed"

/** Toda ação leva a revisão que o mestre viu. As de uma sessão devolvem o roteiro dela como ficou. */
export function useSessionPrepActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = campaignSessionPrepKey(userId, campaignId)
    const { mutateAsync, isPending } = useMutation({
        mutationFn: async ({ path, body, seen }: { path: string; body?: unknown; seen?: number }) =>
            unwrapApi((await api.post<ApiResponse<SessionPrepDto | SessionPrepsDto>>(`${pathOf(campaignId)}/${path}`, body ?? {}, seen === undefined ? undefined : { headers: { "If-Match": String(seen) } })).data),
        onSuccess: (data) => {
            if ("sessions" in data) {
                client.setQueryData([...key, "list"], data)
                return void client.invalidateQueries({ queryKey: [...key, "session"] })
            }
            client.setQueryData([...key, "session", data.session.id], data)
            void client.invalidateQueries({ queryKey: [...key, "list"] })
            void client.invalidateQueries({ queryKey: [...key, "versions", data.session.id] })
        },
        onError: () => client.invalidateQueries({ queryKey: key }),
    })
    const send = async (path: string, body?: unknown, seen?: number): Promise<PrepResult> => {
        try {
            await mutateAsync({ path, body, seen })
            return "saved"
        } catch (error) {
            toast.error(apiErrorMessage(error, "Não foi possível concluir. Tente de novo."))
            return apiErrorCode(error) === "REVISION_CONFLICT" ? "conflict" : "failed"
        }
    }
    /** O que também muda o plano: a linha do tempo e a visão geral mostram o mesmo. */
    const planned = async (sending: Promise<PrepResult>) => {
        const result = await sending
        void client.invalidateQueries({ queryKey: campaignPlanKey(userId, campaignId) })
        void client.invalidateQueries({ queryKey: preparationOverviewKey(userId, campaignId) })
        return result
    }
    return {
        busy: isPending,
        start: (input: PrepStartInput) => send("start", input),
        houseRules: (houseRules: string) => send("house-rules", { houseRules }),
        retry: (id: string, seen: number) => send(`${id}/retry`, undefined, seen),
        cancel: (id: string, seen: number) => send(`${id}/cancel`, undefined, seen),
        rewrite: (id: string, seen: number, input: RewriteInput) => send(`${id}/rewrite`, input, seen),
        addBlock: (id: string, input: BlockAddInput) => send(`${id}/blocks`, input),
        block: (id: string, block: { id: string; revision: number }, command: BlockCommand) => send(`${id}/blocks/${block.id}`, command, block.revision),
        scene: (id: string, planRevision: number, command: SceneCommand) => planned(send(`${id}/scenes`, command, planRevision)),
        link: (id: string, planRevision: number, sceneId: string, resource: { kind: "scene" | "image"; id: string | null }) => planned(send(`${id}/scenes/${sceneId}/resource`, resource, planRevision)),
        records: (id: string, items: RecordsInput["items"]) => send(`${id}/records`, { items }),
        saveVersion: (id: string, name: string) => send(`${id}/versions`, { name }),
        restore: (id: string, version: number, blockId: string | null) => planned(send(`${id}/versions/${version}/restore`, { blockId })),
    }
}
export type SessionPrepActions = ReturnType<typeof useSessionPrepActions>
