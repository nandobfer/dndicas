"use client"

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { LinkChanges, LinkInput, LinkTurn } from "../network/schema"
import type { NetworkDto, NetworkLinkDto, NetworkSavedDto } from "../network/types"
import { campaignJournalKey } from "./useCampaignJournal"

/** Rede de relacionamentos (DND-139). O diário e as sessões invalidam a chave inteira pelo `useCampaignRealtime`. */
export const campaignNetworkKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "network"] as const
const pathOf = (campaignId: string) => `/campaigns/${campaignId}/network`

/** `as`: "Ver como jogador"; `at`: como estava ao fim daquela sessão. */
export function useCampaignNetwork(campaignId: string, as: string | null, at: string | null, enabled = true) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignNetworkKey(userId, campaignId), as ?? "me", at ?? "now"],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<NetworkDto>>(pathOf(campaignId), { params: { ...(as ? { as } : {}), ...(at ? { at } : {}) }, signal })).data),
        enabled,
        // Trocar de sessão não apaga o mapa enquanto a outra carrega.
        placeholderData: keepPreviousData,
        retry: false,
    })
}

type Write = { method: "post" | "patch" | "delete"; path: string; body?: unknown; revision: number }
export type NetworkAnswer = { ok: true; data: NetworkSavedDto } | { ok: false; code: string | null; message: string }

/** Pedidos do mestre, com a revisão da entrada de origem que ele viu. A falha volta para o formulário, que mantém o que foi escrito. */
export function useNetworkActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const { mutateAsync, isPending } = useMutation({
        retry: false,
        networkMode: "always",
        mutationFn: async ({ method, path, body, revision }: Write) => {
            const request = async () => unwrapApi((await api.request<ApiResponse<NetworkSavedDto>>({ method, url: `${pathOf(campaignId)}/links${path}`, data: body, headers: { "If-Match": String(revision) } })).data)
            // Sem resposta, a criação vai de novo com o mesmo id: se já tinha sido gravada, o servidor só a devolve.
            return request().catch((error: unknown) => (method === "post" && isAxiosError(error) && !error.response ? request() : Promise.reject(error)))
        },
        onSettled: () => Promise.all([campaignNetworkKey(userId, campaignId), campaignJournalKey(userId, campaignId)].map((queryKey) => client.invalidateQueries({ queryKey }))),
    })
    async function send(write: Write): Promise<NetworkAnswer> {
        try {
            return { ok: true, data: await mutateAsync(write) }
        } catch (error) {
            return { ok: false, code: apiErrorCode(error), message: apiErrorMessage(error, "Não foi possível salvar. Verifique a conexão e tente de novo.") }
        }
    }
    const at = ({ from, key }: Pick<NetworkLinkDto, "from" | "key">) => `/${from}/${encodeURIComponent(key)}`
    return {
        busy: isPending,
        create: (revision: number, body: LinkInput) => send({ method: "post", path: "", body, revision }),
        update: (link: NetworkLinkDto, revision: number, body: LinkChanges) => send({ method: "patch", path: at(link), body, revision }),
        /** O vínculo atual termina e o novo começa na mesma sessão. */
        turn: (link: NetworkLinkDto, revision: number, body: LinkTurn) => send({ method: "post", path: `${at(link)}/change`, body, revision }),
        remove: (link: NetworkLinkDto, revision: number) => send({ method: "delete", path: at(link), revision }),
    }
}
export type NetworkActions = ReturnType<typeof useNetworkActions>
