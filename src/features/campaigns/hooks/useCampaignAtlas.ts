"use client"

import { useRef } from "react"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { withBasePath } from "@/lib/base-path"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { JourneyChanges, JourneyInput, MarkChanges, MarkInput, PlaceChanges, PlaceInput, PlaceLoss, PlacePerson, PlaceSceneInput } from "../atlas/schema"
import type { AtlasCardDto, AtlasDto, AtlasMapDto, AtlasSavedDto, AtlasSuggestionDto } from "../atlas/types"
import { campaignJournalKey } from "./useCampaignJournal"

/** Atlas da campanha (DND-140). `campaigns.atlas.changed`, o diário, as cenas e o plano invalidam a chave inteira. */
export const campaignAtlasKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "atlas"] as const
const pathOf = (campaignId: string) => `/campaigns/${campaignId}/atlas`

/** A imagem do leitor. `key` só muda quando a imagem muda. */
export const placeImageUrl = (campaignId: string, placeId: string, key: string, as: string | null, thumbnail = false) =>
    withBasePath(`/api${pathOf(campaignId)}/nodes/${placeId}/image?${new URLSearchParams({ v: key, ...(as ? { as } : {}), ...(thumbnail ? { thumbnail: "1" } : {}) })}`)

const readKey = (userId: string | null | undefined, campaignId: string, as: string | null, path: string) => [...campaignAtlasKey(userId, campaignId), as ?? "me", path]

/** `as`: "Ver como jogador". Cada pessoa vista tem o próprio cache. */
function useAtlasRead<T>(campaignId: string, path: string, as: string | null, enabled: boolean) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: readKey(userId, campaignId, as, path),
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<T>>(`${pathOf(campaignId)}${path}`, { params: as ? { as } : {}, signal })).data),
        enabled,
        retry: false,
    })
}
export const useCampaignAtlas = (campaignId: string, as: string | null, enabled = true) => useAtlasRead<AtlasDto>(campaignId, "", as, enabled)
export const useAtlasMap = (campaignId: string, placeId: string | null, as: string | null) => useAtlasRead<AtlasMapDto>(campaignId, `/nodes/${placeId}`, as, !!placeId)
/** Quanto esperar pela consulta que antecede uma nova leitura da imagem. */
const CHECK_TIMEOUT = 10_000
/** Consulta o mapa de novo e diz se a imagem continua a mesma. Sem resposta no prazo, ou sem rede, vale a conhecida: a rota da imagem recusa a que foi trocada.
 * O prazo só encerra a espera: a consulta em curso pode já ser a de um aviso em tempo real, e a resposta dela ainda vale. */
export function useAtlasImageCheck(campaignId: string, placeId: string | null, as: string | null) {
    const { userId } = useAuth()
    const client = useQueryClient()
    return async (key: string | undefined) => {
        const queryKey = readKey(userId, campaignId, as, `/nodes/${placeId}`)
        let timer: ReturnType<typeof setTimeout> | undefined
        const expired = new Promise<void>((resolve) => (timer = setTimeout(resolve, CHECK_TIMEOUT)))
        await Promise.race([client.refetchQueries({ queryKey, exact: true }), expired]).finally(() => clearTimeout(timer))
        return client.getQueryData<AtlasMapDto>(queryKey)?.image?.key === key
    }
}
export const useAtlasCard = (campaignId: string, entryId: string, as: string | null) => useAtlasRead<AtlasCardDto>(campaignId, `/places/${entryId}`, as, true)

export function useAtlasSuggestions(campaignId: string, journeyId: string, enabled: boolean) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignAtlasKey(userId, campaignId), "suggestions", journeyId],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<AtlasSuggestionDto[]>>(`${pathOf(campaignId)}/suggestions`, { params: { journey: journeyId }, signal })).data),
        enabled,
        placeholderData: keepPreviousData,
        retry: false,
    })
}

type Write = { method: "post" | "patch" | "delete"; path: string; body?: unknown; revision?: number }
export type AtlasAnswer<T = AtlasSavedDto> = { ok: true; data: T } | { ok: false; code: string | null; message: string }

/** Pedidos do mestre. Cada edição leva a revisão que ele viu; os códigos de `asks` voltam para a tela perguntar, sem aviso de erro. */
export function useAtlasActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    /** Criações ainda sem confirmação. Enviar o mesmo pedido de novo, mesmo em outro clique, repete a operação em vez de criar outra. */
    const unconfirmed = useRef(new Map<string, string>())
    const { mutateAsync, isPending } = useMutation({
        retry: false,
        networkMode: "always",
        mutationFn: async ({ method, path, body, revision }: Write) => {
            const creation = method === "post" ? JSON.stringify([path, body]) : null
            const operation = (creation && unconfirmed.current.get(creation)) || randomId()
            if (creation) unconfirmed.current.set(creation, operation)
            const headers = { "X-Operation": operation, ...(revision ? { "If-Match": String(revision) } : {}) }
            const request = async () => unwrapApi((await api.request<ApiResponse<unknown>>({ method, url: `${pathOf(campaignId)}/${path}`, data: body, headers })).data)
            // Sem resposta, a mesma operação vai de novo: se já tinha sido gravada, o servidor só a devolve.
            const data = await request().catch((error: unknown) => (isAxiosError(error) && !error.response ? request() : Promise.reject(error)))
            if (creation) unconfirmed.current.delete(creation)
            return data
        },
        // Um lugar pode criar ou renomear uma entrada, e uma cena nova entra na lista da mesa.
        onSettled: () => Promise.all([campaignAtlasKey(userId, campaignId), campaignJournalKey(userId, campaignId), ["campaigns", userId, campaignId, "scenes"]].map((queryKey) => client.invalidateQueries({ queryKey }))),
    })
    async function send<T = AtlasSavedDto>(write: Write, asks: readonly string[] = []): Promise<AtlasAnswer<T>> {
        try {
            return { ok: true, data: (await mutateAsync(write)) as T }
        } catch (error) {
            const code = apiErrorCode(error)
            const message = apiErrorMessage(error, "Não foi possível salvar. Verifique a conexão e tente de novo.")
            if (!code || !asks.includes(code)) toast.error(message)
            return { ok: false, code, message }
        }
    }
    return {
        busy: isPending,
        createPlace: (body: Partial<PlaceInput>) => send({ method: "post", path: "nodes", body }),
        updatePlace: (id: string, revision: number, body: Partial<Omit<PlaceChanges, "map">> & { map?: { mapId: string; versionId: string; adjust?: boolean } | null }) => send({ method: "patch", path: `nodes/${id}`, body, revision }, ["MAP_RESIZED"]),
        /** `seen`: o que a confirmação mostrou. Se mudou, nada é apagado e a tela mostra a contagem nova. */
        removePlace: (id: string, revision: number, seen: PlaceLoss) => send({ method: "delete", path: `nodes/${id}`, body: seen, revision }),
        addScene: (id: string, revision: number, body: PlaceSceneInput) => send<AtlasSavedDto & { sceneId: string }>({ method: "post", path: `nodes/${id}/scenes`, body, revision }),
        linkPerson: (entryId: string, body: PlacePerson) => send<null>({ method: "post", path: `places/${entryId}/people`, body }),
        createMark: (placeId: string, body: Omit<MarkInput, "visibility">) => send({ method: "post", path: `nodes/${placeId}/marks`, body }),
        updateMark: (id: string, revision: number, body: MarkChanges) => send({ method: "patch", path: `marks/${id}`, body, revision }),
        removeMark: (id: string, revision: number) => send({ method: "delete", path: `marks/${id}`, revision }),
        createJourney: (body: Pick<JourneyInput, "kind" | "name" | "color">) => send({ method: "post", path: "journeys", body }),
        updateJourney: (id: string, revision: number, body: JourneyChanges) => send({ method: "patch", path: `journeys/${id}`, body, revision }),
        removeJourney: (id: string, revision: number) => send({ method: "delete", path: `journeys/${id}`, revision }),
    }
}
export type AtlasActions = ReturnType<typeof useAtlasActions>
