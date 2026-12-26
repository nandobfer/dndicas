"use client"

import { useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { StoryChoice } from "../conclusion/constants"
import type { ConclusionEditInput, ConclusionPublishInput, ConclusionWriteInput } from "../conclusion/schema"
import type { ConclusionDto, StoryDto } from "../conclusion/types"
import { campaignJournalKey } from "./useCampaignJournal"

/** Desfecho da história (DND-173), só do mestre. O que os jogadores leem vem do Diário (`useCampaignRecollection`). */
export const campaignConclusionKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "conclusion"] as const
const storyKey = (userId: string | null | undefined, campaignId: string) => [...campaignConclusionKey(userId, campaignId), "story"] as const
const pathOf = (campaignId: string) => `/campaigns/${campaignId}/story`
const REFRESH_MS = 4000

export function useStory(campaignId: string, enabled = true) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: storyKey(userId, campaignId),
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<StoryDto>>(pathOf(campaignId), { signal })).data),
        enabled,
        retry: false,
    })
}
export function useConclusion(campaignId: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: campaignConclusionKey(userId, campaignId),
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<ConclusionDto>>(`${pathOf(campaignId)}/conclusion`, { signal })).data),
        retry: false,
        // Enquanto a IA escreve, a tela também se atualiza sozinha: o tempo real pode estar fora do ar.
        refetchInterval: (query) => (query.state.data?.run.state === "running" ? REFRESH_MS : false),
    })
}

/** `revision`: a da escolha ou a do texto que estava na tela. */
export type ConclusionAction =
    | { type: "choose"; choice: StoryChoice; revision: number }
    | { type: "propose" | "stop" }
    | { type: "write"; input: ConclusionWriteInput }
    | { type: "edit"; id: string; revision: number; input: ConclusionEditInput }
    | { type: "discard" | "restore"; id: string; revision: number }
    | { type: "publish"; input: ConclusionPublishInput }

function requestOf(action: ConclusionAction): { method: "post" | "put"; path: string; data?: unknown; revision?: number } {
    switch (action.type) {
        case "choose":
            return { method: "post", path: "choice", data: { choice: action.choice }, revision: action.revision }
        case "write":
            return { method: "post", path: "items", data: action.input }
        case "edit":
            return { method: "put", path: `items/${action.id}`, data: action.input, revision: action.revision }
        case "discard":
        case "restore":
            return { method: "post", path: `items/${action.id}/${action.type}`, revision: action.revision }
        case "publish":
            return { method: "post", path: "publish", data: action.input }
        default:
            return { method: "post", path: action.type }
    }
}

/** O erro fica com quem chamou: a janela continua aberta, com o que foi escrito. */
export function useConclusionActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    /** O pedido que ficou sem resposta: repeti-lo leva a mesma identidade, e o servidor não repete o efeito. */
    const lost = useRef<{ request: string; operation: string } | null>(null)
    return useMutation({
        retry: false,
        networkMode: "always",
        mutationFn: async (action: ConclusionAction) => {
            const request = JSON.stringify(action)
            const operation = lost.current?.request === request ? lost.current.operation : randomId()
            lost.current = { request, operation }
            const { method, path, data, revision } = requestOf(action)
            const headers = { "X-Operation": operation, ...(revision === undefined ? {} : { "If-Match": String(revision) }) }
            const response = await api.request<ApiResponse<StoryDto | ConclusionDto>>({ method, url: `${pathOf(campaignId)}/${path}`, data, headers })
            lost.current = null
            return unwrapApi(response.data)
        },
        onSuccess: async (dto, action) => {
            const key = campaignConclusionKey(userId, campaignId)
            await client.cancelQueries({ queryKey: key })
            if ("story" in dto) {
                client.setQueryData(key, dto)
                client.setQueryData(storyKey(userId, campaignId), dto.story)
            } else {
                client.setQueryData(storyKey(userId, campaignId), dto)
                void client.invalidateQueries({ queryKey: key, exact: true })
                // O formato e o selo aparecem no lobby e na lista.
                for (const id of [campaignId, "list"]) void client.invalidateQueries({ queryKey: ["campaigns", userId, id], exact: true })
            }
            if (action.type === "publish") void client.invalidateQueries({ queryKey: campaignJournalKey(userId, campaignId) })
        },
        onError: (error) => {
            // Recusado pelo servidor: um novo pedido é outro pedido.
            if (apiErrorCode(error)) lost.current = null
            void client.invalidateQueries({ queryKey: campaignConclusionKey(userId, campaignId) })
        },
    })
}
export type ConclusionActions = ReturnType<typeof useConclusionActions>
