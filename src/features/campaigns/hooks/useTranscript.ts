import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { randomId } from "@/lib/random-id"
import type { Campaign } from "../types"
import type { LineHistory, LinesPage, SearchHit, Transcript } from "../recordings/transcript-types"

/**
 * Transcrição da sessão (DND-101). As chaves ficam sob `[..., "recordings", "history", ...]`: o aviso `recordingHistory`
 * invalida a transcrição e o `recordingRevoked` a reseta (sessão tornada privada).
 */
const root = (c: Campaign, rid: string) => `/campaigns/${c.id}/recordings/${encodeURIComponent(rid)}/transcript`
const key = (c: Campaign, rid: string, ...rest: unknown[]) => ["campaigns", c.me.userId, c.id, "recordings", "history", c.me.id, "transcript", rid, ...rest]
const get = async <T>(url: string, signal?: AbortSignal) => unwrapApi((await api.get<ApiResponse<T>>(url, { signal })).data)

export function useTranscript(c: Campaign, rid: string) {
    return useQuery<Transcript>({
        queryKey: key(c, rid, "status"),
        gcTime: 0,
        retry: false,
        refetchInterval: (q) => (q.state.data && ["queued", "running"].includes(q.state.data.status) ? 5000 : false),
        queryFn: ({ signal }) => get<Transcript>(root(c, rid), signal),
    })
}

type Param = { around?: string; at?: string; after?: string; before?: string }
/** Ponto de partida da janela de linhas: uma ocorrência da busca ou o tempo do player ("Acompanhar reprodução"). */
export type LinesAnchor = { line: string } | { at: number } | null
/** Linhas em páginas pelo cursor `(at, id)`; com `anchor`, a janela começa em volta da linha ou do horário. */
export function useTranscriptLines(c: Campaign, rid: string, anchor: LinesAnchor, enabled: boolean) {
    return useInfiniteQuery({
        queryKey: key(c, rid, "lines", anchor ? ("line" in anchor ? `line:${anchor.line}` : `at:${anchor.at}`) : ""),
        gcTime: 0,
        retry: false,
        enabled,
        initialPageParam: (anchor ? ("line" in anchor ? { around: anchor.line } : { at: String(Math.round(anchor.at)) }) : {}) as Param,
        queryFn: ({ pageParam, signal }) => get<LinesPage>(`${root(c, rid)}/lines?${new URLSearchParams({ ...pageParam, limit: "200" })}`, signal),
        getNextPageParam: (last): Param | undefined => (last.next ? { after: last.next } : undefined),
        getPreviousPageParam: (first): Param | undefined => (first.previous ? { before: first.previous } : undefined),
    })
}

export function useTranscriptSearch(c: Campaign, rid: string, term: string) {
    const q = term.trim()
    return useQuery({
        queryKey: key(c, rid, "search", q),
        gcTime: 0,
        retry: false,
        enabled: q.length >= 2,
        queryFn: ({ signal }) => get<SearchHit[]>(`${root(c, rid)}/lines?${new URLSearchParams({ q })}`, signal),
    })
}

export function useLineHistory(c: Campaign, rid: string, line: string | null) {
    return useQuery({
        queryKey: key(c, rid, "history", line),
        gcTime: 0,
        retry: false,
        enabled: !!line,
        queryFn: ({ signal }) => get<LineHistory>(`${root(c, rid)}/lines/${encodeURIComponent(line!)}/history`, signal),
    })
}

export function useTranscriptCommand(c: Campaign, rid: string) {
    const client = useQueryClient()
    const mutation = useMutation({
        mutationFn: async ({ path, method, data }: { path: string; method: "POST" | "PATCH"; data: Record<string, unknown> }) =>
            unwrapApi((await api.request<ApiResponse<unknown>>({ url: root(c, rid) + path, method, data })).data),
        onError: (e) => toast.error(apiErrorMessage(e, "Não foi possível atualizar a transcrição.")),
        onSettled: () => client.invalidateQueries({ queryKey: key(c, rid) }),
    })
    return {
        pending: mutation.isPending,
        send: (path: string, method: "POST" | "PATCH", fields: Record<string, unknown>, done?: () => void) =>
            mutation.mutate({ path, method, data: { operation: randomId(), ...fields } }, { onSuccess: done }),
    }
}
