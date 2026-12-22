import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { randomId } from "@/lib/random-id"
import type { Campaign } from "../types"
import type { AnalysisItem, SceneReference, SessionAnalysis, SessionsOverview } from "../analysis/types"
import type { WikiEdit } from "../analysis/wiki"
import type { JournalVisibilityMode } from "../journal/constants"
import type { Availability, ImageRequest } from "../media/schema"
import { campaignJournalKey } from "./useCampaignJournal"
import { preparationOverviewKey } from "./useCampaignWorld"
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

/** Uma versão do histórico, só para o mestre. */
export function useAnalysisVersion(c: Campaign, rid: string, version: number) {
    return useQuery<SessionAnalysis>({
        queryKey: [...key(c, rid), "version", version],
        retry: false,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<SessionAnalysis>>(`${root(c, rid)}?version=${version}`, { signal })).data),
    })
}

/** Aba Sessões do diário. */
export function useAnalyzedSessions(campaignId: string) {
    const { userId } = useAuth()
    return useQuery<SessionsOverview>({
        queryKey: ["campaigns", userId, campaignId, "analysis", "sessions"],
        retry: false,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<SessionsOverview>>(`/campaigns/${campaignId}/analysis`, { signal })).data),
    })
}

type ItemRef = { id: string; revision: number }
type One = { item: string; revision: number }
export type ReviewCommand =
    | ({ kind: "edit"; content: { title?: string; text?: string; about?: string; reason?: string } } & One)
    | ({ kind: "edit-proposal"; content: WikiEdit } & One)
    | ({ kind: "restore" } & One)
    | ({ kind: "apply"; entry: number | null; publish: boolean } & One)
    | { kind: "approve" | "reject" | "reopen"; items: ItemRef[] }
    | { kind: "visibility"; items: ItemRef[]; visibility: { mode: JournalVisibilityMode; memberIds: string[] } }
export function useAnalysisReview(c: Campaign, rid: string) {
    const client = useQueryClient()
    const mutation = useMutation({
        mutationFn: async (data: ReviewCommand & { operation: string }) => unwrapApi((await api.post<ApiResponse<{ warning: string | null }>>(`${root(c, rid)}/review`, data)).data),
        // A aprovação já foi gravada: o que falhou depois é aviso, não erro.
        onSuccess: ({ warning }) => void (warning && toast.warning(warning)),
        onError: (e) => toast.error(apiErrorMessage(e, "Não foi possível salvar a revisão.")),
        onSettled: (_data, _error, { kind }) => {
            void client.invalidateQueries({ queryKey: ["campaigns", c.me.userId, c.id, "analysis"] })
            void client.invalidateQueries({ queryKey: preparationOverviewKey(c.me.userId, c.id) })
            if (kind === "apply") void client.invalidateQueries({ queryKey: campaignJournalKey(c.me.userId, c.id) })
        },
    })
    return { pending: mutation.isPending, send: (command: ReviewCommand, done?: () => void) => mutation.mutate({ operation: randomId(), ...command }, { onSuccess: done }) }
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

export type AnalysisAction = "start" | "retry" | "reprocess" | "publish" | "unpublish"
export function useAnalysisCommand(c: Campaign, rid: string) {
    const client = useQueryClient()
    const mutation = useMutation({
        mutationFn: async ({ action, data }: { action: AnalysisAction; data: Record<string, unknown> }) => unwrapApi((await api.post<ApiResponse<{ revision: number }>>(`${root(c, rid)}/${action}`, data)).data),
        onError: (e) => toast.error(apiErrorMessage(e, "Não foi possível atualizar a análise.")),
        onSettled: () => Promise.all([client.invalidateQueries({ queryKey: ["campaigns", c.me.userId, c.id, "analysis"] }), client.invalidateQueries({ queryKey: preparationOverviewKey(c.me.userId, c.id) })]),
    })
    return {
        pending: mutation.isPending,
        send: (action: AnalysisAction, revision: number, fields: { stage?: string } = {}, done?: () => void) =>
            mutation.mutate({ action, data: { operation: randomId(), revision, ...fields } }, { onSuccess: done }),
    }
}
