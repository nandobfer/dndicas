"use client"

import { useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { RewardsDto } from "../rewards/dto"
import type { DeliverInput, TransferInput } from "../rewards/schema"

/** Recompensas da sessão (DND-138), só do mestre. `campaigns.rewards.changed`, o roteiro, a partida e as fichas invalidam a chave inteira. */
export const campaignRewardsKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "rewards"] as const

export function useCampaignRewards(campaignId: string, sessionId: string | null) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignRewardsKey(userId, campaignId), sessionId],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<RewardsDto>>(`/campaigns/${campaignId}/rewards`, { signal, params: { session: sessionId } })).data),
        enabled: sessionId !== null,
        retry: false,
    })
}

/** `short`: quem recebeu já gastou ou apagou; dá para corrigir só o registro. */
export type RewardResult = "saved" | "short" | "failed"
type Seen = { blockId: string; revision: number }

export function useRewardActions(campaignId: string, sessionId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = [...campaignRewardsKey(userId, campaignId), sessionId]
    // Tentar de novo o mesmo pedido, depois de uma queda, usa a mesma operação: o servidor não entrega duas vezes.
    const last = useRef({ signature: "", operation: "" })
    const { mutateAsync, isPending } = useMutation({
        retry: false,
        mutationFn: async ({ blockId, revision, path, body }: Seen & { path: string; body: unknown }) => {
            const signature = JSON.stringify([blockId, path, revision, body])
            if (last.current.signature !== signature) last.current = { signature, operation: randomId() }
            const headers = { "If-Match": String(revision), "X-Operation": last.current.operation }
            return unwrapApi((await api.post<ApiResponse<RewardsDto>>(`/campaigns/${campaignId}/rewards/${blockId}/${path}`, body, { headers, params: { session: sessionId } })).data)
        },
        onSuccess: (data) => {
            last.current.signature = ""
            client.setQueryData(key, data)
        },
        onError: () => client.invalidateQueries({ queryKey: key }),
    })
    const send = async (seen: Seen, path: string, body: unknown, done?: string): Promise<RewardResult> => {
        try {
            await mutateAsync({ blockId: seen.blockId, revision: seen.revision, path, body })
            if (done) toast.success(done)
            return "saved"
        } catch (error) {
            // Uma recusa do servidor encerra o pedido; sem resposta, ele pode ter sido feito.
            if (apiErrorCode(error)) last.current.signature = ""
            if (apiErrorCode(error) === "SHEET_SHORT") return "short"
            toast.error(apiErrorMessage(error, "Não foi possível concluir. Tente de novo."))
            return "failed"
        }
    }
    return {
        busy: isPending,
        recipients: (seen: Seen, characterIds: string[]) => send(seen, "recipients", { characterIds }),
        deliver: (seen: Seen, input: Omit<DeliverInput, "sessionId">) => send(seen, "deliver", input, "Recompensa entregue."),
        transfer: (seen: Seen, input: TransferInput) => send(seen, "transfer", input, input.recordOnly ? "Registro corrigido. As fichas ficaram como estavam." : "Transferência feita."),
        undo: (seen: Seen, moveId: string, recordOnly = false) => send(seen, `undo/${moveId}`, { recordOnly }, recordOnly ? "Registro corrigido. As fichas ficaram como estavam." : "Entrega desfeita."),
    }
}
export type RewardActions = ReturnType<typeof useRewardActions>
