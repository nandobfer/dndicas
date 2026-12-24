"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { withBasePath } from "@/lib/base-path"
import type { ApiResponse } from "@/lib/types/api"
import type { CorrectionDto, ExposureDto, PlaceEstimateDto, PlacesDto } from "../scene-prep/dto"
import type { ChooseInput, CorrectInput, ExposureInput, InspectInput, LinkInput, PlaceSource, PlaceStartInput, ReviewInput } from "../scene-prep/schema"

/** Preparação de lugares (DND-136), só do mestre. `campaigns.scene-prep.changed` invalida a chave inteira. */
export const campaignScenePrepKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "scene-prep"] as const
const pathOf = (campaignId: string) => `/campaigns/${campaignId}/scene-prep`

const REFRESH_MS = 3000

/** A imagem inteira de uma origem, sem giro nem recorte. */
export const sourceUrl = (campaignId: string, source: PlaceSource) => withBasePath(`/api${pathOf(campaignId)}/source?${new URLSearchParams(Object.entries(source).map(([key, value]) => [key, String(value)]))}`)

/** Enquanto algo anda, a tela também se atualiza sozinha: o tempo real pode estar fora do ar. */
export function usePlaces(campaignId: string, sessionId: string, enabled = true) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignScenePrepKey(userId, campaignId), "session", sessionId],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<PlacesDto>>(`${pathOf(campaignId)}/sessions/${sessionId}`, { signal })).data),
        enabled,
        retry: false,
        refetchInterval: (query) => (query.state.data?.places.some(({ run }) => run?.running) ? REFRESH_MS : false),
    })
}

/** Preço da conferência por IA. O servidor só usa a quantidade de cenas. */
export function usePlaceEstimate(campaignId: string, scenes: readonly string[]) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignScenePrepKey(userId, campaignId), "estimate", scenes],
        queryFn: async ({ signal }) => unwrapApi((await api.post<ApiResponse<PlaceEstimateDto>>(`${pathOf(campaignId)}/estimate`, { scenes }, { signal })).data),
        enabled: scenes.length > 0,
        retry: false,
    })
}

/** Cenas que usam a mesma imagem do mapa. */
export function useScenesUsing(campaignId: string, mapId: string, versionId: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignScenePrepKey(userId, campaignId), "using", mapId, versionId],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<{ id: string; name: string; onTable: boolean }[]>>(`${pathOf(campaignId)}/maps/${mapId}/scenes`, { params: { version: versionId }, signal })).data),
        retry: false,
    })
}

export type PlaceAnswer<T = null> = { ok: true; data: T } | { ok: false; code: string | undefined; message: string }
type Write = { path: string; body?: unknown; revision?: number | null; operation?: string }

/** Pedidos do mestre. Cada um leva a revisão que ele viu; os códigos de `asks` voltam para a tela perguntar, sem aviso de erro. */
export function usePlaceActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const { mutateAsync, isPending } = useMutation({
        retry: false,
        networkMode: "always",
        mutationFn: async ({ path, body, revision, operation }: Write) =>
            unwrapApi(
                (
                    await api.post<ApiResponse<unknown>>(`${pathOf(campaignId)}/${path}`, body ?? {}, {
                        headers: { ...(revision ? { "If-Match": revision } : {}), ...(operation ? { "X-Operation": operation } : {}) },
                    })
                ).data,
            ),
        onSettled: () => Promise.all((["scene-prep", "sessions", "maps", "scenes"] as const).map((section) => client.invalidateQueries({ queryKey: ["campaigns", userId, campaignId, section] }))),
    })
    async function send<T = null>(write: Write, asks: readonly string[] = []): Promise<PlaceAnswer<T>> {
        try {
            return { ok: true, data: (await mutateAsync(write)) as T }
        } catch (error) {
            const code = apiErrorCode(error) ?? undefined
            const message = apiErrorMessage(error, "Não foi possível salvar. Tente de novo.")
            if (!code || !asks.includes(code)) toast.error(message)
            return { ok: false, code, message }
        }
    }
    return {
        busy: isPending,
        start: (input: PlaceStartInput) => send<PlacesDto>({ path: "start", body: input }),
        choose: (id: string, revision: number | null, input: ChooseInput) => send({ path: `${id}/choose`, body: input, revision }),
        inspect: (id: string, revision: number | null, input: InspectInput) => send({ path: `${id}/inspect`, body: input, revision }),
        retry: (id: string, revision: number) => send({ path: `${id}/retry`, revision }),
        cancel: (id: string, revision: number) => send({ path: `${id}/cancel`, revision }),
        review: (id: string, revision: number, input: ReviewInput) => send({ path: `${id}/review`, body: input, revision }),
        link: (id: string, revision: number, input: LinkInput) => send({ path: `${id}/link`, body: input, revision }, ["SCENE_LINKED", "MASTER_ONLY"]),
        expose: (input: ExposureInput) => send<ExposureDto>({ path: "exposure", body: input }),
        correct: (mapId: string, operation: string, input: CorrectInput) => send<CorrectionDto>({ path: `maps/${mapId}/correct`, body: input, operation }),
    }
}
export type PlaceActions = ReturnType<typeof usePlaceActions>
