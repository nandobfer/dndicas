"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { EncounterDto, EncounterRunDto } from "../encounters/dto"
import type { EncounterCommand, OutcomeInput, RevealInput, StartInput, WaveRunInput } from "../encounters/schema"

/** Encontros prontos para jogar (DND-137), só do mestre. O elenco, o roteiro, as fichas e a mesa invalidam a chave inteira. */
export const campaignEncountersKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "encounters"] as const
const pathOf = (campaignId: string, sessionId: string, blockId: string) => `/campaigns/${campaignId}/encounters/${sessionId}/${blockId}`

const REFRESH_MS = 3000

/** `playId`: a partida do Escudo, que lê o encontro na versão do roteiro que ela usa. */
export function useCampaignEncounter(campaignId: string, sessionId: string, blockId: string, playId: string | null = null) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignEncountersKey(userId, campaignId), sessionId, blockId, playId],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<EncounterDto>>(pathOf(campaignId, sessionId, blockId), { signal, ...(playId ? { params: { play: playId } } : {}) })).data),
        retry: false,
        // Sem o aviso em tempo real, a resposta da IA ainda chega.
        refetchInterval: ({ state }) => (state.data?.draft.generating ? REFRESH_MS : false),
    })
}

export type EncounterFailure = { ok: false; code: string | null; message: string }
export type EncounterReply = { ok: true; data: EncounterDto | EncounterRunDto } | EncounterFailure

/** Toda ação leva a revisão que o mestre viu e devolve o encontro como ficou. */
export function useEncounterActions(campaignId: string, sessionId: string, blockId: string, playId: string | null = null) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = [...campaignEncountersKey(userId, campaignId), sessionId, blockId, playId]
    const { mutateAsync, isPending } = useMutation({
        mutationFn: async ({ action, body }: { action: string; body: unknown }) => {
            const seen = client.getQueryData<EncounterDto>(key)?.revision ?? 0
            return unwrapApi((await api.post<ApiResponse<EncounterDto | EncounterRunDto>>(`${pathOf(campaignId, sessionId, blockId)}/${action}`, body, { headers: { "If-Match": String(seen) }, ...(playId ? { params: { play: playId } } : {}) })).data)
        },
        // Uma posição atrás da outra: cada uma sai com a revisão que a anterior deixou.
        scope: { id: key.join(":") },
        onSuccess: async (data) => {
            await client.cancelQueries({ queryKey: key })
            client.setQueryData(key, "encounter" in data ? data.encounter : data)
        },
        onError: () => client.invalidateQueries({ queryKey: key }),
    })
    const send = async (action: string, body: unknown): Promise<EncounterReply> => {
        try {
            return { ok: true, data: await mutateAsync({ action, body }) }
        } catch (error) {
            return { ok: false, code: apiErrorCode(error), message: apiErrorMessage(error, "Não foi possível concluir. Tente de novo.") }
        }
    }
    const told = async (action: string, body: unknown) => {
        const reply = await send(action, body)
        if (!reply.ok) toast.error(reply.message)
        return reply.ok
    }
    return {
        busy: isPending,
        edit: (command: EncounterCommand) => told("edit", command),
        settle: (input: OutcomeInput) => told("outcome", input),
        reveal: (input: RevealInput) => told("reveal", input),
        /** Quem confirma mostra o erro na própria janela. */
        start: (input: StartInput) => send("start", input),
        wave: (input: WaveRunInput) => send("wave", input),
        draft: (operation: string) => send("draft", { operation }),
        stopDraft: (operation: string) => told("draft-stop", { operation }),
    }
}
export type EncounterActions = ReturnType<typeof useEncounterActions>
