"use client"

import { useRef } from "react"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { useAuth } from "@/core/hooks/useAuth"
import { api, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { AdaptBoard } from "../play/adapt"
import type { PlayAdaptInput, PlayUndoInput } from "../play/adapt-schema"
import type { PlayDto } from "../play/dto"
import { campaignPlaysKey, temporary } from "./useCampaignPlay"

/** O servidor recusou porque a partida ou o roteiro mudou depois da sugestão. */
export const isStale = (error: unknown) => isAxiosError(error) && (error.response?.data as { code?: string } | undefined)?.code === "ADAPT_STALE"

export const isUndo = (input: PlayAdaptInput | PlayUndoInput): input is PlayUndoInput => "id" in input

/** Sem resposta que decida: o ajuste pode ter valido. */
export const isUnknown = (error: unknown) => temporary(error)

/**
 * O que dá para mudar no restante da partida (DND-178), aplicar e desfazer. Não passa pela fila: uma mudança destas vale na hora ou não vale.
 * `revision`: a da partida. Cada marca muda a conta, e a anterior fica na tela enquanto a nova não chega.
 */
export function usePlayAdapt(campaignId: string, playId: string, revision: number) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = campaignPlaysKey(userId, campaignId)
    const url = `/campaigns/${campaignId}/plays/${playId}/adapt`
    const query = useQuery({
        queryKey: [...key, `adapt:${playId}`, revision],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<AdaptBoard>>(url, { signal })).data),
        placeholderData: keepPreviousData,
        retry: false,
        refetchOnReconnect: "always",
    })
    // A mesma tentativa repetida reaproveita o identificador: a resposta pode ter se perdido depois de valer.
    const sent = useRef<{ key: string; operation: string }>(undefined)
    const apply = useMutation({
        retry: false,
        networkMode: "always",
        mutationFn: async (input: PlayAdaptInput | PlayUndoInput) => {
            const signature = JSON.stringify([playId, input])
            if (sent.current?.key !== signature) sent.current = { key: signature, operation: randomId() }
            return unwrapApi((await api.request<ApiResponse<PlayDto>>({ method: "POST", url: isUndo(input) ? `${url}/undo` : url, data: input, headers: { "X-Operation": sent.current.operation } })).data)
        },
        onSuccess: (dto) => {
            sent.current = undefined
            client.setQueryData<PlayDto>([...key, `play:${playId}`], (now) => (now && now.revision > dto.revision ? undefined : dto))
        },
        onError: (error) => {
            if (!isUnknown(error)) sent.current = undefined
        },
        onSettled: () => client.invalidateQueries({ queryKey: key }),
    })
    return { query, apply }
}
