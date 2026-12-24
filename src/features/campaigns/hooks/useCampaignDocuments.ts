"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { Recipients, RevealDto } from "../journal/reveal"
import type { JournalEntryDto } from "../journal/types"
import { campaignJournalKey, isJournalConflict } from "./useCampaignJournal"

/** Documentos no Escudo (DND-138): vivem na chave do diário, que o `campaigns.journal.changed` invalida para quem é afetado. */
const pathOf = (campaignId: string, entryId: string) => `/campaigns/${campaignId}/journal/entries/${entryId}`

/** O que o mestre confere antes de revelar. */
export function useDocumentReveal(campaignId: string, entryId: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignJournalKey(userId, campaignId), "reveal", entryId],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<RevealDto>>(`${pathOf(campaignId, entryId)}/reveal`, { signal })).data),
        retry: false,
    })
}

const READ_CHECK_MS = 20_000
/** O documento na tela do jogador. Relê de tempos em tempos: se o aviso de que foi recolhido se perder, ele some mesmo assim. */
export function useSharedDocument(campaignId: string, entryId: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignJournalKey(userId, campaignId), "document", entryId],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<JournalEntryDto>>(pathOf(campaignId, entryId), { signal })).data),
        retry: false,
        gcTime: 0,
        refetchInterval: READ_CHECK_MS,
    })
}

export function useDocumentActions(campaignId: string, entryId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const { mutateAsync, isPending } = useMutation({
        retry: false,
        mutationFn: async ({ action, body, revision }: { action: "reveal" | "withdraw" | "present"; body: unknown; revision: number }) =>
            unwrapApi((await api.post<ApiResponse<RevealDto>>(`${pathOf(campaignId, entryId)}/${action}`, body, { headers: { "If-Match": String(revision) } })).data),
        onSuccess: (data) => client.setQueryData([...campaignJournalKey(userId, campaignId), "reveal", entryId], data),
        onSettled: () => client.invalidateQueries({ queryKey: campaignJournalKey(userId, campaignId) }),
    })
    const send = async (action: "reveal" | "withdraw" | "present", revision: number, body: unknown, done: string) => {
        try {
            await mutateAsync({ action, body, revision })
            toast.success(done)
            return true
        } catch (error) {
            toast.error(isJournalConflict(error) ? apiErrorMessage(error, "O documento mudou em outra janela. Confira como está agora.") : apiErrorMessage(error, "Não foi possível concluir. Tente de novo."))
            return false
        }
    }
    return {
        busy: isPending,
        reveal: (revision: number, to: Recipients, present: boolean) => send("reveal", revision, { to, present }, "Documento revelado."),
        withdraw: (revision: number, from: Recipients) => send("withdraw", revision, { from }, "Documento recolhido."),
        present: (revision: number, to: Recipients) => send("present", revision, { to }, "Documento aberto na tela de quem está na mesa."),
    }
}
