"use client"

import { useEffect } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { appChannel } from "@/lib/pusher/channel-names"
import { acquireChannel, isPusherClientAvailable, releaseChannel } from "@/lib/pusher/client"
import type { AiImageProviderId } from "@/lib/ai/providers"
import { AI_FEATURE_UPDATED_EVENT, ENTITY_IMPORT_FEATURE, ENTITY_UNDERSTANDING_FEATURE, IMAGE_GENERATOR_FEATURE } from "../constants"
import type { EntityImportSettings, EntityUnderstandingSettings, ImageGeneratorSettings } from "../schemas"
import type { AiModelDto, EntityImportSettingsDto, EntityUnderstandingSettingsDto, ImageGeneratorSettingsDto } from "../types"

/**
 * Consultas e mutações dos provedores e agentes de IA. DND-79: situação dos provedores, modelos e agentes do
 * OpenCode vêm do módulo `/ia` da biblioteca `@nandobfer/integracoes` (mesmo cache do React Query); aqui ficam os
 * modelos de imagem e a configuração dos agentes do dndicas.
 */
export { AI_QUERY_KEY, toProviderStatuses, useAiProviderStatuses, useAiModels, useRefreshAiModels, useAiAgents } from "@nandobfer/integracoes/ia/react"

const AI_KEY = "ai"
const key = (...parts: unknown[]) => [AI_KEY, ...parts] as const
const get = async <T,>(path: string) => unwrapApi((await api.get<ApiResponse<T>>(path)).data)

/** Modelos de IMAGEM do provedor (Gemini e OpenAI) — agente "Gerador de imagens". */
export const useAiImageModels = (provider: AiImageProviderId | null, enabled = true) =>
    useQuery({ queryKey: key("image-models", provider), queryFn: () => get<AiModelDto[]>(`/ai/providers/${provider}/image-models`), enabled: enabled && provider !== null, staleTime: 2 * 60_000, retry: false })

/** Configuração e mutação de uma feature (`/ai/features/{feature}`), com o toast pt-BR do nome dela. */
function featureHooks<T, Dto extends { settings: T }>(feature: string, label: string) {
    const useSettings = () => useQuery({ queryKey: key("feature", feature), queryFn: () => get<Dto>(`/ai/features/${feature}`) })
    function useSave() {
        const queryClient = useQueryClient()
        return useMutation({
            mutationFn: async (input: T) => unwrapApi((await api.put<ApiResponse<Dto>>(`/ai/features/${feature}`, input)).data),
            onSuccess: (saved) => {
                queryClient.setQueryData(key("feature", feature), saved)
                toast.success(`Configuração de "${label}" salva`)
            },
            onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível salvar a configuração")),
        })
    }
    return { useSettings, useSave }
}

const imageGenerator = featureHooks<ImageGeneratorSettings, ImageGeneratorSettingsDto>(IMAGE_GENERATOR_FEATURE, "Gerador de imagens")
type BattlemapSettings = import('../battlemaps').BattlemapSettings
type BattlemapSettingsDto = { settings: BattlemapSettings; isDefault: boolean; availability: { plan: import('../types').AiFeatureAvailability; vision: import('../types').AiFeatureAvailability } }
export const battlemapHooks = featureHooks<BattlemapSettings, BattlemapSettingsDto>('battlemaps','Battlemaps')
type SessionTranscriptionSettings = import("../session-transcription").SessionTranscriptionSettings
type SessionTranscriptionDto = {
    settings: SessionTranscriptionSettings
    isDefault: boolean
    availability: { transcription: import("../types").AiFeatureAvailability; attribution: import("../types").AiFeatureAvailability }
}
/** Agente "Transcrição de sessões" (DND-101). */
export const sessionTranscriptionHooks = featureHooks<SessionTranscriptionSettings, SessionTranscriptionDto>("session-transcription", "Transcrição de sessões")
type SessionAnalysisSettings = import("../session-analysis").SessionAnalysisSettings
type SessionAnalysisDto = { settings: SessionAnalysisSettings; isDefault: boolean; availability: import("../types").AiFeatureAvailability }
/** Agente "Análise de sessões" (DND-103). */
export const sessionAnalysisHooks = featureHooks<SessionAnalysisSettings, SessionAnalysisDto>("session-analysis", "Análise de sessões")
type MaterialReaderSettings = import("../material-reader").MaterialReaderSettings
type MaterialReaderDto = { settings: MaterialReaderSettings; isDefault: boolean; availability: import("../types").AiFeatureAvailability }
/** Agente "Leitor de materiais" (DND-127). */
export const materialReaderHooks = featureHooks<MaterialReaderSettings, MaterialReaderDto>("material-reader", "Leitor de materiais")
type CampaignStructurerSettings = import("../campaign-structurer").CampaignStructurerSettings
type CampaignStructurerDto = { settings: CampaignStructurerSettings; isDefault: boolean; availability: import("../types").AiFeatureAvailability }
/** Agente "Estruturador de campanhas" (DND-128). */
export const campaignStructurerHooks = featureHooks<CampaignStructurerSettings, CampaignStructurerDto>("campaign-structurer", "Estruturador de campanhas")
export const useImageGeneratorSettings = imageGenerator.useSettings
export const useSaveImageGeneratorSettings = imageGenerator.useSave

const entityUnderstanding = featureHooks<EntityUnderstandingSettings, EntityUnderstandingSettingsDto>(ENTITY_UNDERSTANDING_FEATURE, "Entender com IA")
export const useEntityUnderstandingSettings = entityUnderstanding.useSettings
export const useSaveEntityUnderstandingSettings = entityUnderstanding.useSave

const entityImport = featureHooks<EntityImportSettings, EntityImportSettingsDto>(ENTITY_IMPORT_FEATURE, "Importador 5etools")
export const useEntityImportSettings = entityImport.useSettings
export const useSaveEntityImportSettings = entityImport.useSave

/** Configuração de feature alterada (em outra aba/janela): recarrega. */
export function useAiFeatureRealtime(): void {
    const queryClient = useQueryClient()
    useEffect(() => {
        if (!isPusherClientAvailable()) return
        const name = appChannel()
        const channel = acquireChannel(name)
        const handler = () => void queryClient.invalidateQueries({ queryKey: key("feature") })
        channel.bind(AI_FEATURE_UPDATED_EVENT, handler)
        return () => {
            channel.unbind(AI_FEATURE_UPDATED_EVENT, handler)
            releaseChannel(name)
        }
    }, [queryClient])
}
