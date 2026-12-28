"use client"

import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type QueryClient, type QueryFilters } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { useDebounce } from "@/core/hooks/useDebounce"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { JOURNAL_LIMITS, type JournalEntryKind, type JournalEntryStatus } from "../journal/constants"
import type { RecollectionDto } from "../conclusion/types"
import type { JournalEntryInput, JournalNoteInput, JournalStateInput } from "../journal/schema"
import type { Summary as RecordingSummary } from "../recordings/types"
import type { JournalEntryDraftDto, JournalEntryDto, JournalEntryPage, JournalGalleryItem, JournalMomentsDto, JournalNoteDto, JournalSearchDto, JournalStateDto, JournalSubjectOption, JournalSummaryDto, JournalVersionDto, ChronologyDto } from "../journal/types"
import { useViewAs, viewAsKey, viewAsParams } from "./useViewAs"

/**
 * Diário das campanhas com mestre humano (DND-102). As chaves ficam sob `["campaigns", userId, campaignId, "journal"]`:
 * o `campaigns.journal.changed` (só para os afetados) invalida tudo de uma vez pelo `useCampaignRealtime`.
 */
export const campaignJournalKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "journal"] as const

/** Descarta as notas em todas as visões sem desmontar os editores que dependem do resumo. */
export function resetJournalNotes(client: QueryClient, userId: string, campaignId: string) {
    const key = campaignJournalKey(userId, campaignId)
    const section = (queryKey: readonly unknown[]) => queryKey[key.length + (queryKey[key.length] === "as" ? 2 : 0)]
    void client.resetQueries({
        queryKey: key,
        predicate: ({ queryKey }) => ["notes", "note", "search"].includes(String(section(queryKey))),
    })
    const projections: QueryFilters = {
        queryKey: key,
        predicate: ({ queryKey }) => ["summary", "entry", "entries"].includes(String(section(queryKey))),
    }
    // Sem dados em cache, invalidar sozinho reutilizaria o primeiro GET anterior à revogação.
    void client.cancelQueries(projections)
    const summaries: QueryFilters = { queryKey: key, predicate: ({ queryKey }) => section(queryKey) === "summary" }
    // O resumo só traz a contagem. Oculta o selo antigo até a resposta, mantendo o restante.
    client.setQueriesData<JournalSummaryDto>(summaries, summary => summary?.counts
        ? { ...summary, counts: { ...summary.counts, notes: 0 } } : summary)
    // O servidor converte links para notas inacessíveis em texto simples. Preserva os rascunhos.
    void client.invalidateQueries(projections)
}

/** A linha do tempo de todas as visões guardadas (a própria e as de "Ver como jogador"). */
export const campaignChronologyFilter = (userId: string | null | undefined, campaignId: string): QueryFilters => ({ queryKey: campaignJournalKey(userId, campaignId), predicate: ({ queryKey }) => queryKey.at(-1) === "chronology" })

const path = (campaignId: string) => `/campaigns/${campaignId}/journal`

export const CAMPAIGN_JOURNAL_SEARCH_DEBOUNCE_MS = 300

function useKey(campaignId: string) {
    const { userId } = useAuth()
    return [...campaignJournalKey(userId, campaignId), ...viewAsKey(useViewAs())]
}

/** Onde guardar e como pedir uma leitura do diário: a própria ou a de quem o mestre está vendo. */
function useSource(campaignId: string) {
    const as = useViewAs()
    const read = async <T>(url: string, signal?: AbortSignal, params: Record<string, string> = {}) => unwrapApi((await api.get<ApiResponse<T>>(`${path(campaignId)}${url}`, { signal, params: { ...params, ...viewAsParams(as) } })).data)
    return { key: useKey(campaignId), read, as }
}

export function useCampaignJournalSummary(campaignId: string, enabled = true, opening?: string) {
    const { key, read } = useSource(campaignId)
    return useQuery({
        queryKey: [...key, "summary", ...(opening ? [opening] : [])],
        ...(opening && { gcTime: 0, staleTime: 0, refetchOnWindowFocus: true }),
        queryFn: ({ signal }) => read<JournalSummaryDto>("/summary", signal),
        retry: false,
        enabled,
    })
}

export function useCampaignJournalEntries(campaignId: string, kinds: readonly JournalEntryKind[], status: JournalEntryStatus | null = null, enabled = true) {
    const { key, read } = useSource(campaignId)
    return useInfiniteQuery({
        queryKey: [...key, "entries", kinds.join(","), status],
        initialPageParam: null as string | null,
        queryFn: ({ pageParam, signal }) =>
            read<JournalEntryPage>("/entries", signal, { kind: kinds.join(","), ...(status ? { status } : {}), ...(pageParam ? { cursor: pageParam } : {}) }),
        getNextPageParam: (last) => last.next,
        enabled,
    })
}

/** Linha do tempo (DND-142): sessões da mais recente para a mais antiga. */
export function useCampaignChronology(campaignId: string) {
    const { key, read } = useSource(campaignId)
    return useInfiniteQuery({
        queryKey: [...key, "chronology"],
        initialPageParam: null as string | null,
        queryFn: ({ pageParam, signal }) => read<ChronologyDto>("/chronology", signal, pageParam ? { cursor: pageParam } : {}),
        getNextPageParam: (last) => last.next,
    })
}

export function useCampaignJournalGallery(campaignId: string, enabled = true) {
    const { key, read } = useSource(campaignId)
    return useQuery({ queryKey: [...key, "gallery"], queryFn: ({ signal }) => read<JournalGalleryItem[]>("/gallery", signal), enabled })
}

/** Textos do final publicados que o leitor pode ver (DND-173). */
export function useCampaignRecollection(campaignId: string) {
    const { key, read } = useSource(campaignId)
    return useQuery({ queryKey: [...key, "recollection"], queryFn: ({ signal }) => read<RecollectionDto>("/recollection", signal), retry: false })
}

export function useCampaignJournalNotes(campaignId: string, enabled = true) {
    const { key, read } = useSource(campaignId)
    return useInfiniteQuery({
        queryKey: [...key, "notes"],
        initialPageParam: null as string | null,
        queryFn: ({ pageParam, signal }) => read<{ items: JournalNoteDto[]; next: string | null }>("/notes", signal, pageParam ? { cursor: pageParam } : {}),
        getNextPageParam: (last) => last.next,
        enabled,
    })
}

export function useCampaignJournalVersions(campaignId: string, entryId: string | null) {
    const { key, read } = useSource(campaignId)
    return useQuery({
        queryKey: [...key, "versions", entryId],
        queryFn: ({ signal }) => read<JournalVersionDto[]>(`/entries/${entryId}/versions`, signal),
        enabled: Boolean(entryId),
    })
}

/** Como a entrada estava ao fim de cada sessão revisada, só com o que o leitor pode ver. */
export function useEntryMoments(campaignId: string, entryId: string | null) {
    const { key, read } = useSource(campaignId)
    return useQuery({
        queryKey: [...key, "moments", entryId],
        queryFn: ({ signal }) => read<JournalMomentsDto>(`/entries/${entryId}/moments`, signal),
        enabled: Boolean(entryId),
        retry: false,
    })
}

export function useHideMoments(campaignId: string) {
    const key = useKey(campaignId)
    const client = useQueryClient()
    return useMutation({
        retry: false,
        mutationFn: async (entryId: string) => unwrapApi((await api.post<ApiResponse<{ hidden: number }>>(`${path(campaignId)}/entries/${entryId}/moments/hide`)).data),
        onSuccess: () => toast.success("Os jogadores veem só o texto de hoje."),
        onError: (error) => toast.error(apiErrorMessage(error, "Não foi possível ocultar. Tente de novo.")),
        onSettled: () => client.invalidateQueries({ queryKey: [...key, "moments"] }),
    })
}

export function useCampaignJournalDraft(campaignId: string, entryId: string | null) {
    const { key, read } = useSource(campaignId)
    return useQuery({
        queryKey: [...key, "draft", entryId],
        queryFn: ({ signal }) => read<JournalEntryDraftDto>(`/entries/${entryId}/draft`, signal),
        enabled: Boolean(entryId),
        gcTime: 0,
        retry: false,
    })
}

export function useCampaignJournalSubjects(campaignId: string, enabled: boolean) {
    const { key, read } = useSource(campaignId)
    return useQuery({ queryKey: [...key, "subjects"], queryFn: ({ signal }) => read<JournalSubjectOption[]>("/subjects", signal), enabled })
}

/** Sessões gravadas que o mestre pode citar como fonte (a mesma lista de "Sessões gravadas"). */
export function useCampaignJournalRecordings(campaignId: string, enabled: boolean) {
    const key = useKey(campaignId)
    return useInfiniteQuery({
        queryKey: [...key, "recordings"],
        initialPageParam: null as number | null,
        queryFn: async ({ pageParam, signal }) => unwrapApi((await api.get<ApiResponse<{ items: RecordingSummary[]; next: number | null }>>(`/campaigns/${campaignId}/recordings`, { signal, params: pageParam ? { before: pageParam } : {} })).data),
        getNextPageParam: (last) => last.next,
        enabled,
        retry: false,
    })
}

export function useCampaignJournalNote(campaignId: string, noteId: string | null, opening: string) {
    const { key, read } = useSource(campaignId)
    return useQuery({
        queryKey: [...key, "note", noteId, opening],
        queryFn: ({ signal }) => read<JournalNoteDto>(`/notes/${noteId}`, signal),
        enabled: !!noteId,
        retry: false,
        staleTime: 0,
        refetchOnWindowFocus: true,
        gcTime: 0,
    })
}

export function useCampaignJournalSearch(campaignId: string, term: string) {
    const { key, read } = useSource(campaignId)
    const query = useDebounce(term.trim(), CAMPAIGN_JOURNAL_SEARCH_DEBOUNCE_MS)
    const ready = query.length >= JOURNAL_LIMITS.queryMin
    const scope = [...key, "search", query]
    const search = useQuery<JournalSearchDto>({
        queryKey: scope,
        queryFn: ({ signal }) => read<JournalSearchDto>("/search", signal, { q: query }),
        enabled: ready && term.trim() === query,
        retry: false,
        staleTime: 15_000,
    })
    return { ...search, query, ready, pending: term.trim() !== query }
}

export function useJournalFabSearch(campaignId: string, term: string) {
    const { key, read } = useSource(campaignId)
    const query = useDebounce(term.trim(), CAMPAIGN_JOURNAL_SEARCH_DEBOUNCE_MS)
    const pending = term.trim() !== query
    const ready = query.length >= JOURNAL_LIMITS.queryMin
    const limit = JOURNAL_LIMITS.searchGroup
    const search = useInfiniteQuery({
        queryKey: [...key, "search", query, "fab"],
        initialPageParam: 0,
        queryFn: ({ signal, pageParam }) => read<JournalSearchDto>("/search", signal, { q: query, limit: String(limit), offset: String(pageParam) }),
        getNextPageParam: (last, _, offset) => last.entries.hasMore || last.notes.hasMore ? offset + limit : undefined,
        enabled: ready && !pending,
        retry: false,
        staleTime: 0,
        gcTime: 0,
        refetchOnWindowFocus: true,
        select: ({ pages }) => {
            const last = pages.at(-1)!
            return {
                ...last,
                entries: { ...last.entries, items: pages.flatMap(page => page.entries.items) },
                notes: { ...last.notes, items: pages.flatMap(page => page.notes.items) },
            }
        },
    })
    return { ...search, ready, pending }
}

const operation = () => (typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now().toString(16)}-0000-4000-8000-${Math.random().toString(16).slice(2, 14).padEnd(12, "0")}`)

const responseOf = (error: unknown) => (error as { response?: { status?: number; data?: { code?: string } } } | null)?.response
/** A ficha escolhida já é de outro registro (409 que salvar por cima não resolve). */
const isSubjectLinked = (error: unknown) => responseOf(error)?.data?.code === "SUBJECT_LINKED"
/** Conflito de revisão (409): o editor mantém o rascunho e avisa. */
export const isJournalConflict = (error: unknown) => responseOf(error)?.status === 409 && !isSubjectLinked(error)

/** Para as ações sem diálogo próprio de conflito: o 409 nunca passa em silêncio. */
export const toastJournalConflict = (error: unknown) => {
    if (isJournalConflict(error)) toast.error("O conteúdo mudou em outra aba. Confira a versão atual e tente de novo.")
}

/** Versão atual de uma entrada, para confirmar de novo depois de um conflito. */
export const loadJournalEntry = async (campaignId: string, entryId: string, as: string | null = null) => unwrapApi((await api.get<ApiResponse<JournalEntryDto>>(`${path(campaignId)}/entries/${entryId}`, ...(as ? [{ params: { as } }] : []))).data)

/** Escritas do diário. Cada uma manda `X-Operation` (criação) ou `If-Match` (revisão); o servidor confere tudo de novo. */
export function useCampaignJournalActions(campaignId: string) {
    const key = useKey(campaignId)
    const client = useQueryClient()
    const base = path(campaignId)
    const refresh = () => client.invalidateQueries({ queryKey: key })
    const fail = (error: unknown) => {
        if (!isJournalConflict(error)) toast.error(apiErrorMessage(error, "Não foi possível salvar o diário."))
    }
    const unwrap = <T>(promise: Promise<{ data: ApiResponse<T> }>) => promise.then((response) => unwrapApi(response.data))
    const useWrite = <I, T>(fn: (input: I) => Promise<T>, success?: string) =>
        useMutation({
            mutationFn: fn,
            onSuccess: () => {
                if (success) toast.success(success)
            },
            onError: fail,
            onSettled: refresh,
        })
    const revision = (value: number) => ({ headers: { "If-Match": String(value) } })

    return {
        createEntry: useWrite((input: JournalEntryInput) => unwrap<JournalEntryDraftDto>(api.post(`${base}/entries`, input, { headers: { "X-Operation": operation() } })), "Entrada salva."),
        /** Várias de uma vez, a partir de um texto: quem chama dá um aviso só. */
        createQuietly: useWrite((input: JournalEntryInput) => unwrap<JournalEntryDraftDto>(api.post(`${base}/entries`, input, { headers: { "X-Operation": operation() } }))),
        updateEntry: useWrite(({ id, revision: value, input }: { id: string; revision: number; input: JournalEntryInput }) => unwrap<JournalEntryDraftDto>(api.patch(`${base}/entries/${id}`, input, revision(value))), "Entrada salva."),
        deleteEntry: useWrite(({ id, revision: value }: { id: string; revision: number }) => unwrap<{ id: string }>(api.delete(`${base}/entries/${id}`, revision(value))), "Entrada excluída."),
        restoreVersion: useWrite(({ id, version, revision: value }: { id: string; version: number; revision: number }) => unwrap<JournalEntryDraftDto>(api.post(`${base}/entries/${id}/versions/${version}/restore`, {}, revision(value))), "Versão restaurada."),
        saveState: useWrite(({ revision: value, input }: { revision: number; input: JournalStateInput }) => unwrap<JournalStateDto>(api.put(`${base}/state`, input, revision(value))), "Rascunho da situação salvo."),
        publishState: useWrite(({ revision: value }: { revision: number }) => unwrap<JournalStateDto>(api.post(`${base}/state/publish`, {}, revision(value))), "Situação publicada."),
        createNote: useWrite((input: JournalNoteInput) => unwrap<JournalNoteDto>(api.post(`${base}/notes`, input, { headers: { "X-Operation": operation() } })), "Nota salva."),
        updateNote: useWrite(({ id, revision: value, input }: { id: string; revision: number; input: JournalNoteInput }) => unwrap<JournalNoteDto>(api.patch(`${base}/notes/${id}`, input, revision(value))), "Nota salva."),
        deleteNote: useWrite(({ id, revision: value }: { id: string; revision: number }) => unwrap<{ id: string }>(api.delete(`${base}/notes/${id}`, revision(value))), "Nota excluída."),
    }
}
