import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { randomId } from "@/lib/random-id"
import type { Campaign } from "../types"
import type { SessionAnalysis } from "../analysis/types"

/** Análise da sessão (DND-103). As chaves ficam sob `[..., "analysis"]`, invalidadas pelo `campaigns.analysis.changed`. */
const root = (c: Campaign, rid: string) => `/campaigns/${c.id}/analysis/${encodeURIComponent(rid)}`
const key = (c: Campaign, rid: string) => ["campaigns", c.me.userId, c.id, "analysis", c.me.id, rid]

export function useSessionAnalysis(c: Campaign, rid: string) {
    return useQuery<SessionAnalysis>({
        queryKey: key(c, rid),
        gcTime: 0,
        retry: false,
        refetchInterval: (q) => (q.state.data && ["queued", "running"].includes(q.state.data.status) ? 5000 : false),
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<SessionAnalysis>>(root(c, rid), { signal })).data),
    })
}

export type AnalysisAction = "start" | "retry" | "reprocess"
export function useAnalysisCommand(c: Campaign, rid: string) {
    const client = useQueryClient()
    const mutation = useMutation({
        mutationFn: async ({ action, data }: { action: AnalysisAction; data: Record<string, unknown> }) => unwrapApi((await api.post<ApiResponse<{ revision: number }>>(`${root(c, rid)}/${action}`, data)).data),
        onError: (e) => toast.error(apiErrorMessage(e, "Não foi possível atualizar a análise.")),
        onSettled: () => client.invalidateQueries({ queryKey: key(c, rid) }),
    })
    return {
        pending: mutation.isPending,
        send: (action: AnalysisAction, revision: number, fields: { stage?: string } = {}, done?: () => void) =>
            mutation.mutate({ action, data: { operation: randomId(), revision, ...fields } }, { onSuccess: done }),
    }
}
