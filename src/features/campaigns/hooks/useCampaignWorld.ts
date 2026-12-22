"use client"

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { useDebounce } from "@/core/hooks/useDebounce"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { Monster } from "@/features/monsters/types/monsters.types"
import type { WorldFilters, WorldLinkInput } from "../world/schema"
import type { PreparationOverviewDto, WorldMatchDto, WorldPage, WorldRecordDetailDto, WorldSheetDto, WorldUnlinkedDto } from "../world/types"
import { campaignJournalKey } from "./useCampaignJournal"

/**
 * Preparação do mestre (DND-124). As chaves ficam sob a do diário: `campaigns.journal.changed` já invalida tudo, e as
 * mudanças de ficha invalidam `campaignWorldKey` (`useCampaignRealtime`, `usePreparation`).
 */
export const campaignWorldKey = (userId: string | null | undefined, campaignId: string) => [...campaignJournalKey(userId, campaignId), "world"] as const

/** A visão geral junta cena, sessões e análise: quem muda um desses dados invalida também esta chave. */
export const preparationOverviewKey = (userId: string | null | undefined, campaignId: string) => [...campaignWorldKey(userId, campaignId), "overview"] as const

const path = (campaignId: string) => `/campaigns/${campaignId}/world`

const MATCHES_DEBOUNCE_MS = 400

function useKey(campaignId: string) {
    const { userId } = useAuth()
    return campaignWorldKey(userId, campaignId)
}

/** Sem acesso, o que estava em cache não pode continuar na tela. */
export const lostAccess = (error: unknown) => [401, 403, 404].includes((error as { response?: { status?: number } } | null)?.response?.status ?? 0)

export function usePreparationOverview(campaignId: string, enabled = true) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: preparationOverviewKey(userId, campaignId),
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<PreparationOverviewDto>>(`${path(campaignId)}/overview`, { signal })).data),
        enabled,
        retry: false,
    })
}

export function useWorldRecords(campaignId: string, { kind, status, publication, q }: Omit<WorldFilters, "cursor">, enabled = true) {
    const key = useKey(campaignId)
    return useInfiniteQuery({
        queryKey: [...key, "records", kind, status, publication, q],
        initialPageParam: null as string | null,
        queryFn: async ({ pageParam, signal }) =>
            unwrapApi(
                (
                    await api.get<ApiResponse<WorldPage>>(`${path(campaignId)}/records`, {
                        signal,
                        params: { ...(kind ? { kind } : {}), ...(status ? { status } : {}), ...(publication ? { publication } : {}), ...(q ? { q } : {}), ...(pageParam ? { cursor: pageParam } : {}) },
                    })
                ).data,
            ),
        getNextPageParam: (last) => last.next,
        enabled,
        retry: false,
    })
}

export function useWorldRecord(campaignId: string, id: string, enabled = true) {
    const key = useKey(campaignId)
    return useQuery({
        queryKey: [...key, "record", id],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<WorldRecordDetailDto>>(`${path(campaignId)}/records/${id}`, { signal })).data),
        enabled,
        retry: false,
    })
}

export function useWorldUnlinked(campaignId: string, enabled = true) {
    const key = useKey(campaignId)
    return useQuery({
        queryKey: [...key, "unlinked"],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<WorldUnlinkedDto[]>>(`${path(campaignId)}/unlinked`, { signal })).data),
        enabled,
        retry: false,
    })
}

/** Ficha de um NPC da mesa, para conferir antes de ligar ao mundo. */
export function useWorldNpcSheet(campaignId: string, id: string) {
    const key = useKey(campaignId)
    return useQuery({
        queryKey: [...key, "npc-sheet", id],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<{ source: Monster; sourceKind: "monster" | "userNpc" }>>(`/campaigns/${campaignId}/npcs/${id}`, { signal })).data),
        retry: false,
    })
}

const loadMatches = async (campaignId: string, name: string, signal?: AbortSignal) => unwrapApi((await api.get<ApiResponse<WorldMatchDto[]>>(`${path(campaignId)}/matches`, { signal, params: { name } })).data)

/** Homônimos do título que está sendo digitado. */
export function useWorldMatches(campaignId: string, name: string, enabled: boolean) {
    const key = useKey(campaignId)
    const term = useDebounce(name.trim(), MATCHES_DEBOUNCE_MS)
    return useQuery({ queryKey: [...key, "matches", term], queryFn: ({ signal }) => loadMatches(campaignId, term, signal), enabled: enabled && term.length >= 2, retry: false })
}

export function useWorldActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const refresh = () => client.invalidateQueries({ queryKey: campaignJournalKey(userId, campaignId) })
    /** Registros com o nome da ficha: a pessoa decide se é o mesmo antes de criar outro. */
    const matches = useMutation({
        mutationFn: (name: string) => loadMatches(campaignId, name),
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível procurar registros com este nome.")),
    })
    const link = useMutation({
        mutationFn: async (input: WorldLinkInput) => unwrapApi((await api.post<ApiResponse<{ id: string }>>(`${path(campaignId)}/links`, input, { headers: { "X-Operation": randomId() } })).data),
        onSuccess: () => {
            toast.success("Ficha ligada ao mundo da campanha.")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível ligar a ficha ao mundo.")),
        onSettled: refresh,
    })
    const renameSheet = useMutation({
        mutationFn: async ({ sheet, name }: { sheet: WorldSheetDto; name: string }) => {
            await api.patch(`/campaigns/${campaignId}/${sheet.kind === "npc" ? "npcs" : "characters"}/${sheet.id}`, sheet.kind === "npc" ? { statBlock: { name } } : { name }, { headers: { "If-Match": String(sheet.revision) } })
        },
        onSuccess: () => {
            toast.success("Nome da ficha atualizado.")
        },
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível mudar o nome da ficha.")),
        onSettled: (_data, _error, { sheet }) => Promise.all([refresh(), client.invalidateQueries({ queryKey: ["campaigns", userId, campaignId, sheet.kind === "npc" ? "npcs" : "characters"] })]),
    })
    return { matches, link, renameSheet }
}
