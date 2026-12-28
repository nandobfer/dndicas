"use client"

import { useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/core/hooks/useAuth"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { randomId } from "@/lib/random-id"
import type { ClosingInput, ManualPlayInput } from "../play/closing-schema"
import type { ClosingDto, PlayDto } from "../play/dto"
import { campaignPlaysKey } from "./useCampaignPlay"
import { preparationOverviewKey } from "./useCampaignWorld"

/** Encerramento da partida (DND-132), só do mestre. A chave fica sob a das partidas e é invalidada com elas. */
const root = (campaignId: string) => `/campaigns/${campaignId}/plays`
const closingKey = (userId: string | null | undefined, campaignId: string, id: string) => [...campaignPlaysKey(userId, campaignId), `closing:${id}`]

export function useClosing(campaignId: string, id: string, selection: { current: string[] }) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: closingKey(userId, campaignId, id),
        queryFn: async ({ signal }) => {
            const selected = selection.current
            const params = new URLSearchParams()
            for (const note of selected) params.append("shared", note)
            const dto = unwrapApi((await api.get<ApiResponse<ClosingDto>>(`${root(campaignId)}/${id}/closing`, { signal, params })).data)
            return { ...dto, checkedShared: selected }
        },
        retry: false,
    })
}

export type ClosingAction =
    | { type: "save"; id: string; input: ClosingInput; revision: number }
    | { type: "end"; id: string; input: ClosingInput }
    | { type: "plan"; id: string; sessionId: string | null }
    | { type: "register"; input: ManualPlayInput }
    /** Entrega à análise uma sessão reconstruída do histórico (DND-145). */
    | { type: "analyze"; id: string }
function requestOf(action: ClosingAction): { path: string; data: unknown; revision?: number } {
    switch (action.type) {
        case "save":
            return { path: `/${action.id}/closing`, data: action.input, revision: action.revision }
        case "end":
            return { path: `/${action.id}/end`, data: { closing: action.input } }
        case "plan":
            return { path: `/${action.id}/plan`, data: { sessionId: action.sessionId } }
        case "register":
            return { path: "/manual", data: action.input }
        case "analyze":
            return { path: `/${action.id}/analyze`, data: {} }
    }
}

/** O erro fica com quem chamou: o formulário continua aberto, com o que foi escrito. */
export function useClosingActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    // A mesma tentativa repetida usa a mesma operação: a resposta pode ter se perdido depois de gravada.
    const sent = useRef<{ key: string; operation: string }>(undefined)
    return useMutation({
        retry: false,
        networkMode: "always",
        mutationFn: async (action: ClosingAction) => {
            const signature = JSON.stringify(action)
            if (sent.current?.key !== signature) sent.current = { key: signature, operation: randomId() }
            const { path, data, revision } = requestOf(action)
            const headers = { "X-Operation": sent.current.operation, ...(revision === undefined ? {} : { "If-Match": String(revision) }) }
            return unwrapApi((await api.request<ApiResponse<ClosingDto | PlayDto>>({ method: "POST", url: root(campaignId) + path, data, headers })).data)
        },
        onSuccess: (dto) => {
            sent.current = undefined
            if ("closing" in dto) client.setQueryData<ClosingDto>(closingKey(userId, campaignId, dto.play.id), dto)
            else client.setQueryData<PlayDto>([...campaignPlaysKey(userId, campaignId), `play:${dto.play.id}`], (now) => (now && now.revision > dto.revision ? now : dto))
        },
        onSettled: () => {
            for (const queryKey of [campaignPlaysKey(userId, campaignId), ["campaigns", userId, campaignId, "analysis"], preparationOverviewKey(userId, campaignId)]) void client.invalidateQueries({ queryKey })
        },
    })
}
