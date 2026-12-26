"use client"

import { queryOptions, useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/core/hooks/useAuth"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { settleDraft } from "../improvisation/edit"
import type { ImprovisationEdit, IncorporateInput } from "../improvisation/schema"
import type { ImprovisationDto, ImprovisationPreviewDto, ImprovisationsDto } from "../improvisation/types"

/** Improvisos do mestre (DND-144). `campaigns.improvisations.changed`, o roteiro, o plano e o diário invalidam a chave inteira. */
export const campaignImprovisationsKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "improvisations"] as const

/** Rascunhos de uma cena; sem ela, os da sessão que não nasceram em cena nenhuma. */
export function useSceneImprovisations(campaignId: string, sceneId: string | null, sessionId: string | null) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignImprovisationsKey(userId, campaignId), "scene", sceneId ?? `none:${sessionId}`],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<ImprovisationsDto>>(`/campaigns/${campaignId}/improvisations`, { signal, params: sceneId ? { scene: sceneId } : { scene: "none", ...(sessionId ? { session: sessionId } : {}) } })).data),
        retry: false,
    })
}

/** As opções de um pedido de tempo (DND-176), também as já usadas ou descartadas. `moment`: muda quando vale ler de novo. */
export function useRequestImprovisations(campaignId: string, requestId: string, moment = "") {
    const { userId } = useAuth()
    return useQuery(requestOptions(userId, campaignId, requestId, moment))
}
const requestOptions = (userId: string | null | undefined, campaignId: string, requestId: string, moment: string) =>
    queryOptions({
        queryKey: [...campaignImprovisationsKey(userId, campaignId), "request", requestId, moment],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<ImprovisationsDto>>(`/campaigns/${campaignId}/improvisations`, { signal, params: { request: requestId, status: "all" } })).data),
        retry: false,
    })

/** Os rascunhos de vários pedidos, para completar a lista da cena, que só traz os mais recentes. */
export function useRequestedDrafts(campaignId: string, requests: readonly { requestId: string; moment: string }[]): ImprovisationDto[] {
    const { userId } = useAuth()
    const results = useQueries({ queries: requests.map(({ requestId, moment }) => requestOptions(userId, campaignId, requestId, moment)) })
    return results.flatMap(({ data }) => data?.items.filter((item) => item.status === "draft") ?? [])
}

export function useImprovisation(campaignId: string, id: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignImprovisationsKey(userId, campaignId), id],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<ImprovisationDto>>(`/campaigns/${campaignId}/improvisations/${id}`, { signal })).data),
        retry: false,
    })
}

/** Registros parecidos e cenas que aceitam o improviso, lidos quando o mestre vai incorporar. */
export function useImprovisationPreview(campaignId: string, id: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignImprovisationsKey(userId, campaignId), id, "preview"],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<ImprovisationPreviewDto>>(`/campaigns/${campaignId}/improvisations/${id}/preview`, { signal })).data),
        retry: false,
        gcTime: 0,
    })
}

type Request = { revision: number } & ({ type: "edit"; input: ImprovisationEdit } | { type: "discard" } | { type: "revalidate" } | { type: "incorporate"; input: IncorporateInput })

/** Editar, descartar, conferir e incorporar, sempre sobre a revisão que o mestre viu. */
export function useImprovisationAction(campaignId: string, id: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = campaignImprovisationsKey(userId, campaignId)
    return useMutation({
        retry: false,
        mutationFn: async (request: Request) => {
            const url = `/campaigns/${campaignId}/improvisations/${id}`
            const config = { headers: { "If-Match": String(request.revision) } }
            const send = () => {
                if (request.type === "edit") return api.patch<ApiResponse<ImprovisationDto>>(url, request.input, config)
                if (request.type === "discard") return api.delete<ApiResponse<ImprovisationDto>>(url, config)
                if (request.type === "revalidate") return api.post<ApiResponse<ImprovisationDto>>(`${url}/revalidate`, {}, config)
                return api.post<ApiResponse<ImprovisationDto>>(`${url}/incorporate`, request.input, config)
            }
            return unwrapApi((await send()).data)
        },
        // Aqui, e não em quem pediu: vale mesmo que o chat tenha sido fechado antes da resposta.
        onSuccess: (data, request) => {
            client.setQueryData([...key, id], data)
            if (request.type === "edit") settleDraft(id, request.input, data.revision)
        },
        // Também no erro: um conflito precisa mostrar o que está salvo agora.
        // Sem esperar a releitura: quem pediu responde antes de o rascunho sair da lista da cena.
        onSettled: () => void client.invalidateQueries({ queryKey: key }),
    })
}
