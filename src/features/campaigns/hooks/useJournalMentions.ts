"use client"

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { useDebounce } from "@/core/hooks/useDebounce"
import { searchUnifiedEntitiesOnServer } from "@/core/utils/unified-search-client"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { JournalEntryKind } from "../journal/constants"
import type { JournalBlockAction } from "../journal/schema"
import type { JournalEntryDraftDto, JournalMentionOption, JournalPreviewDto } from "../journal/types"
import { campaignJournalKey, isJournalConflict, loadJournalEntry } from "./useCampaignJournal"
import { useViewAs, viewAsKey, viewAsParams } from "./useViewAs"

/** Leituras das menções do diário (DND-125), sob a chave do diário: o aviso de mudança renova tooltips e detalhes abertos. */

const MENTION_DEBOUNCE_MS = 200

export const journalPreviewKey = (userId: string | null | undefined, campaignId: string, entryId: string, as: string | null = null) => [...campaignJournalKey(userId, campaignId), ...viewAsKey(as), "preview", entryId] as const

export function useJournalPreview(campaignId: string, entryId: string, enabled = true) {
    const { userId } = useAuth()
    const as = useViewAs()
    return useQuery({
        queryKey: journalPreviewKey(userId, campaignId, entryId, as),
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<JournalPreviewDto>>(`/campaigns/${campaignId}/journal/entries/${entryId}/preview`, { signal, params: viewAsParams(as) })).data),
        enabled,
        staleTime: 30_000,
        retry: false,
    })
}

export function useCampaignJournalEntry(campaignId: string, entryId: string, opening?: string) {
    const { userId } = useAuth()
    const as = useViewAs()
    return useQuery({
        queryKey: [...campaignJournalKey(userId, campaignId), ...viewAsKey(as), "entry", entryId, ...(opening ? [opening] : [])],
        queryFn: () => loadJournalEntry(campaignId, entryId, as),
        enabled: !!entryId,
        retry: false,
        ...(opening && { gcTime: 0, staleTime: 0, refetchOnWindowFocus: true }),
    })
}

/** Busca do `@`: campanha e catálogo separados, para um falhar sem esconder o outro. */
export function useMentionSearch(campaignId: string, term: string) {
    const { userId } = useAuth()
    const query = useDebounce(term.trim(), MENTION_DEBOUNCE_MS)
    const campaign = useQuery({
        queryKey: [...campaignJournalKey(userId, campaignId), "mentions", query],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<JournalMentionOption[]>>(`/campaigns/${campaignId}/journal/mentions`, { signal, params: { q: query } })).data),
        placeholderData: keepPreviousData,
        staleTime: 15_000,
        retry: false,
    })
    const catalog = useQuery({
        queryKey: ["catalog-mentions", query],
        queryFn: () => searchUnifiedEntitiesOnServer(query, 6),
        enabled: query.length > 0,
        placeholderData: keepPreviousData,
        staleTime: 60_000,
        retry: false,
    })
    const late = term.trim() !== query
    // As opções à mostra podem ser as do termo anterior: cada grupo diz se as suas já são as do termo atual.
    return { query, campaign, catalog, stale: { campaign: late || campaign.isPlaceholderData, catalog: late || catalog.isPlaceholderData } }
}

/** Busca dos campos que só aceitam alguns tipos (detalhes, relações): a mesma do `@`, sem o catálogo. */
export function useEntitySearch(campaignId: string, term: string, kinds: readonly JournalEntryKind[], enabled: boolean) {
    const { userId } = useAuth()
    const query = useDebounce(term.trim(), MENTION_DEBOUNCE_MS)
    const search = useQuery({
        queryKey: [...campaignJournalKey(userId, campaignId), "mentions", query, kinds.join()],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<JournalMentionOption[]>>(`/campaigns/${campaignId}/journal/mentions`, { signal, params: { q: query, kind: kinds.join() } })).data),
        enabled,
        placeholderData: keepPreviousData,
        staleTime: 15_000,
        retry: false,
    })
    const late = term.trim() !== query
    return { ...search, pending: late || search.isFetching, stale: late || search.isPlaceholderData }
}

/** Mapas ativos da preparação, para o detalhe "Mapa da campanha" (só o mestre). */
export function useMapSearch(campaignId: string, term: string, enabled: boolean) {
    const { userId } = useAuth()
    const query = useDebounce(term.trim(), MENTION_DEBOUNCE_MS)
    return useQuery({
        queryKey: ["campaigns", userId, campaignId, "maps", "picker", query],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<{ items: { id: string; name: string }[] }>>(`/campaigns/${campaignId}/maps`, { signal, params: { status: "active", q: query, page: 1 } })).data).items,
        enabled,
        placeholderData: keepPreviousData,
        staleTime: 15_000,
        retry: false,
    })
}

/** Revelar, ocultar ou marcar uma tarefa na leitura; `shown` diz se os jogadores já leem a mudança. */
export function useJournalBlockAction(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    return useMutation({
        mutationFn: async ({ id, revision, action }: { id: string; revision: number; action: JournalBlockAction }) =>
            unwrapApi((await api.post<ApiResponse<JournalEntryDraftDto & { shown: boolean }>>(`/campaigns/${campaignId}/journal/entries/${id}/blocks`, action, { headers: { "If-Match": String(revision) } })).data),
        onError: (error) => {
            if (!isJournalConflict(error)) toast.error(apiErrorMessage(error, "Não foi possível mudar este trecho."))
        },
        onSettled: () => client.invalidateQueries({ queryKey: campaignJournalKey(userId, campaignId) }),
    })
}
