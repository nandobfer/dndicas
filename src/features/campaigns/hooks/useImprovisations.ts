"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useAuth } from "@/core/hooks/useAuth"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { settleDraft } from "../improvisation/edit"
import type { ImprovisationEdit, IncorporateInput } from "../improvisation/schema"
import type { ImprovisationDto, ImprovisationPreviewDto, ImprovisationsDto } from "../improvisation/types"

/** Improvisos do mestre (DND-144). `campaigns.improvisations.changed`, o roteiro, o plano e o diário invalidam a chave inteira. */
export const campaignImprovisationsKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "improvisations"] as const

/** Rascunhos de uma cena. */
export function useSceneImprovisations(campaignId: string, sceneId: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignImprovisationsKey(userId, campaignId), "scene", sceneId],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<ImprovisationsDto>>(`/campaigns/${campaignId}/improvisations`, { signal, params: { scene: sceneId } })).data),
        retry: false,
    })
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

type Request = { revision: number } & ({ type: "edit"; input: ImprovisationEdit } | { type: "discard" } | { type: "incorporate"; input: IncorporateInput })

/** Editar, descartar e incorporar, sempre sobre a revisão que o mestre viu. */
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
