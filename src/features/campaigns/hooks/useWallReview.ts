"use client"

import { useRef, useState } from "react"
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import { WALL_REVIEW_STALE, type ApplyWalls, type WallReviewDto } from "../barriers/review"
import type { Campaign } from "../types"
import type { BarrierSaved } from "./useCampaignBarriers"
import { campaignScenePrepKey } from "./useCampaignScenePrep"

const REFRESH_MS = 3000
type Action = "start" | "stop" | "dismiss" | "apply"
/** `sceneRevision`: só ao aplicar na preparação privada, a revisão em que a cena ficou. */
type Reply = WallReviewDto & { sceneRevision?: number }

/** Revisão das paredes da cena por IA (DND-162). `stamp`: as paredes na tela; quando mudam, o servidor diz se a proposta ainda vale. */
export function useWallReview(campaign: Campaign, sceneId: string, stamp: string, saved?: BarrierSaved) {
    const client = useQueryClient()
    const root = campaignScenePrepKey(campaign.me.userId, campaign.id)
    const key = [...root, "walls", sceneId, stamp]
    const path = `/campaigns/${campaign.id}/scenes/${sceneId}/wall-review`
    const query = useQuery({
        queryKey: key,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<WallReviewDto>>(path, { signal })).data),
        retry: false,
        placeholderData: keepPreviousData,
        refetchInterval: ({ state }) => (state.data?.running ? REFRESH_MS : false),
    })
    const [busy, setBusy] = useState<Action | null>(null)
    const [problem, setProblem] = useState<string | null>(null)
    // Sem resposta, repetir o mesmo pedido usa a mesma operação: nem outra chamada paga, nem outra gravação.
    const last = useRef<{ request: string; operation: string }>(undefined)

    async function post(action: Action, body: object, fallback: string, operation?: string) {
        const request = JSON.stringify([action, body])
        if (last.current?.request !== request) last.current = { request, operation: randomId() }
        setBusy(action)
        setProblem(null)
        try {
            const { data } = await api.post<ApiResponse<Reply>>(`${path}/${action}`, body, {
                headers: { "X-Operation": operation ?? last.current.operation, "X-Access-Version": campaign.accessVersion },
            })
            const { sceneRevision, ...next } = unwrapApi(data)
            last.current = undefined
            // Uma leitura antiga em curso não pode voltar por cima da resposta.
            await client.cancelQueries({ queryKey: key })
            client.setQueryData(key, next)
            if (sceneRevision !== undefined) await saved?.(sceneRevision - 1, sceneRevision)
            return true
        } catch (error) {
            // O servidor respondeu: um novo clique é um novo pedido.
            if (apiErrorCode(error)) last.current = undefined
            if (apiErrorCode(error) !== WALL_REVIEW_STALE) setProblem(apiErrorMessage(error, fallback))
            void client.invalidateQueries({ queryKey: key })
            return false
        } finally {
            setBusy(null)
            if (action === "apply") for (const name of ["tokens", "scenes"]) void client.invalidateQueries({ queryKey: ["campaigns", campaign.me.userId, campaign.id, name] })
        }
    }
    return {
        dto: query.data,
        /** A tela já tem outras paredes, e a resposta sobre elas ainda não chegou. */
        settling: query.isPlaceholderData,
        failed: query.isError && !query.data ? apiErrorMessage(query.error, "Verifique a conexão e tente de novo.") : null,
        retry: () => void query.refetch(),
        busy,
        problem,
        start: () => post("start", {}, "Não foi possível pedir a revisão. Tente de novo."),
        /** Para só a revisão que estava na tela. */
        stop: (operation: string) => post("stop", {}, "Não foi possível parar a revisão. Tente de novo.", operation),
        dismiss: (review: string) => post("dismiss", { review }, "Não foi possível descartar a proposta. Tente de novo."),
        apply: (input: ApplyWalls) => post("apply", input, "Não foi possível aplicar as mudanças. Confira a cena e tente de novo."),
    }
}
