"use client"

import { useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { EntryKnowledgeDto, JournalKnowledgeDto, KnowledgeInput } from "../journal/knowledge"
import { campaignJournalKey, isJournalConflict } from "./useCampaignJournal"

/** O que se sabe sobre cada entrada (DND-142): o registro completo, só do mestre. */
const pathOf = (campaignId: string, entryId: string) => `/campaigns/${campaignId}/journal/entries/${entryId}/knowledge`
const keyOf = (userId: string | null | undefined, campaignId: string, entryId: string) => [...campaignJournalKey(userId, campaignId), "knowledge", entryId] as const

export function useEntryKnowledge(campaignId: string, entryId: string, enabled = true) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: keyOf(userId, campaignId, entryId),
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<EntryKnowledgeDto>>(pathOf(campaignId, entryId), { signal })).data),
        enabled,
        retry: false,
    })
}

export interface KnowledgePreview {
    /** A pessoa já vê a entrada. */
    visible: boolean
    item: JournalKnowledgeDto | null
    warnings: string[]
}

/** O que uma pessoa leria com o que está escrito agora, sem gravar. */
export function useKnowledgePreview(campaignId: string, entryId: string) {
    return useMutation({
        mutationFn: async (body: { knowledge: KnowledgeInput; memberId: string }) => unwrapApi((await api.post<ApiResponse<KnowledgePreview>>(`${pathOf(campaignId, entryId)}/preview`, body)).data),
    })
}

type Target = { id: string; revision: number }

/** O conflito fica com a tela, que mantém o que foi escrito. */
export function useKnowledgeActions(campaignId: string, entryId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    /** Pedidos sem resposta: repetir o mesmo conteúdo repete a operação, em vez de registrar de novo. */
    const unconfirmed = useRef(new Map<string, string>())
    const { mutateAsync, isPending } = useMutation({
        retry: false,
        mutationFn: async ({ method, end = "", body, target }: { method: "post" | "patch" | "delete"; end?: string; body?: unknown; target?: Target }) => {
            const url = `${pathOf(campaignId, entryId)}${target ? `/${target.id}` : ""}${end}`
            const request = JSON.stringify([method, url, body, target?.revision])
            const operation = unconfirmed.current.get(request) ?? randomId()
            unconfirmed.current.set(request, operation)
            const config = { headers: { "X-Operation": operation, ...(target ? { "If-Match": String(target.revision) } : {}) } }
            const { data } = await (method === "delete" ? api.delete<ApiResponse<EntryKnowledgeDto>>(url, config) : api[method]<ApiResponse<EntryKnowledgeDto>>(url, body, config))
            unconfirmed.current.delete(request)
            return unwrapApi(data)
        },
        onSuccess: (data) => client.setQueryData(keyOf(userId, campaignId, entryId), data),
        onError: (error) => {
            if (!isJournalConflict(error)) toast.error(apiErrorMessage(error, "Não foi possível salvar o que se sabe."))
        },
        onSettled: () => client.invalidateQueries({ queryKey: campaignJournalKey(userId, campaignId) }),
    })
    const run = async (request: Parameters<typeof mutateAsync>[0]): Promise<"ok" | "conflict" | "error"> => {
        try {
            await mutateAsync(request)
            return "ok"
        } catch (error) {
            return isJournalConflict(error) ? "conflict" : "error"
        }
    }
    return {
        busy: isPending,
        create: (knowledge: KnowledgeInput, release: number | null, clue?: string) => run({ method: "post", body: { knowledge, release, ...(clue ? { clue } : {}) } }),
        update: (target: Target, knowledge: KnowledgeInput, release: number | null) => run({ method: "patch", body: { knowledge, release }, target }),
        revoke: (target: Target, from: "all" | string[]) => run({ method: "post", end: "/revoke", body: { from }, target }),
        remove: (target: Target) => run({ method: "delete", target }),
    }
}
