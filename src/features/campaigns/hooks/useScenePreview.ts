"use client"

import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useAuth } from "@/core/hooks/useAuth"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { ScenePreviewDto } from "../scene-prep/dto"
import type { PreviewInput } from "../scene-prep/schema"
import { campaignScenePrepKey } from "./useCampaignScenePrep"

/** A cena em preparação vista por um jogador (DND-136). O servidor calcula a visão; nada é gravado. */
export function useScenePreview(campaignId: string, scene: { id: string; revision: number }, eye: PreviewInput) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignScenePrepKey(userId, campaignId), "preview", scene.id, scene.revision, eye],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<ScenePreviewDto>>(`/campaigns/${campaignId}/scenes/${scene.id}/preview`, { params: eye, signal })).data),
        // A visão de antes fica na tela enquanto o ponto novo é calculado.
        placeholderData: keepPreviousData,
        gcTime: 0,
        retry: false,
    })
}
