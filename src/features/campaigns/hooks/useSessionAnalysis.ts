import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { randomId } from "@/lib/random-id"
import type { Campaign } from "../types"
import type { AnalysisItem, SceneReference, SessionAnalysis } from "../analysis/types"
import type { Availability, ImageRequest } from "../media/schema"
import { base, readMedia } from "./useCampaignMedia"

/** Análise da sessão (DND-103). As chaves ficam sob `[..., "analysis"]`, invalidadas pelo `campaigns.analysis.changed`. */
const root = (c: Campaign, rid: string) => `/campaigns/${c.id}/analysis/${encodeURIComponent(rid)}`
const key = (c: Campaign, rid: string) => ["campaigns", c.me.userId, c.id, "analysis", c.me.id, rid]

export function useSessionAnalysis(c: Campaign, rid: string) {
    return useQuery<SessionAnalysis>({
        queryKey: key(c, rid),
        gcTime: 0,
        retry: false,
        refetchInterval: (q) => {
            if (!q.state.data) return false
            if (["queued", "running"].includes(q.state.data.status)) return 5000
            // As ilustrações seguem depois da análise; quem espera cota só muda pelo aviso.
            return q.state.data.stages?.some((s) => s.state === "pending" && s.code !== "quota") ? 5000 : false
        },
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<SessionAnalysis>>(root(c, rid), { signal })).data),
    })
}

/** Arquivo da ilustração, servido pela rota da análise: o jogador não depende de acesso à biblioteca. */
export const analysisImageUrl = (c: Campaign, rid: string, item: string, assetId: string, thumbnail = false) => `/api${root(c, rid)}/images/${item}/${assetId}${thumbnail ? "?thumbnail=1" : ""}`

export type SceneInput = { description: string; references: string[]; ratio: ImageRequest["ratio"] }
export type ImageAction = ({ kind: "generate" } & SceneInput) | { kind: "retry" } | { kind: "library"; assetId: string }
export function useAnalysisImage(c: Campaign, rid: string) {
    const client = useQueryClient()
    const mutation = useMutation({
        mutationFn: async (data: Record<string, unknown>) => unwrapApi((await api.post<ApiResponse<{ revision: number }>>(`${root(c, rid)}/image`, data)).data),
        onError: (e) => toast.error(apiErrorMessage(e, "Não foi possível atualizar a ilustração.")),
        onSettled: () => client.invalidateQueries({ queryKey: key(c, rid) }),
    })
    return {
        pending: mutation.isPending,
        send: (item: AnalysisItem, action: ImageAction, done?: () => void) => mutation.mutate({ operation: randomId(), item: item.id, revision: item.review?.revision, ...action }, { onSuccess: done }),
    }
}

/** Referências oferecidas e o que o gerador aceita agora; só quando o mestre abre o pedido. */
export function useSceneOptions(c: Campaign, rid: string) {
    const references = useQuery<SceneReference[]>({
        queryKey: [...key(c, rid), "references"],
        retry: false,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<SceneReference[]>>(`${root(c, rid)}/references`, { signal })).data),
    })
    const generator = useQuery<Availability>({
        queryKey: ["campaigns", c.me.userId, c.id, "scene-generator"],
        gcTime: 0,
        retry: false,
        queryFn: ({ signal }) => readMedia<Availability>(`${base(c)}/generator`, signal),
    })
    return { references: references.data ?? [], generator: generator.data, loading: generator.isLoading || references.isLoading, error: generator.isError }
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
