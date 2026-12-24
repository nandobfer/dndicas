import { useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { randomId } from "@/lib/random-id"
import type { Campaign } from "../types"
import type { AnalysisItem, BatchResult, SceneReference, SessionAnalysis, SessionsOverview } from "../analysis/types"
import type { PlanOutcome } from "../analysis/plan-review"
import type { WikiEdit } from "../analysis/wiki"
import type { JournalEntryKind, JournalVisibilityMode } from "../journal/constants"
import type { Availability, ImageRequest } from "../media/schema"
import { campaignJournalKey } from "./useCampaignJournal"
import { campaignPlanKey } from "./useCampaignPlan"
import { campaignPlaysKey } from "./useCampaignPlay"
import { preparationOverviewKey } from "./useCampaignWorld"
import { base, readMedia } from "./useCampaignMedia"
import { useViewAs, viewAsKey, viewAsParams } from "./useViewAs"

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
            // As ilustrações seguem depois da análise.
            return q.state.data.stages?.some((s) => s.state === "pending") ? 5000 : false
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
    const as = useViewAs()
    return useQuery<SessionsOverview>({
        queryKey: ["campaigns", userId, campaignId, "analysis", "sessions", ...viewAsKey(as)],
        retry: false,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<SessionsOverview>>(`/campaigns/${campaignId}/analysis`, { signal, params: viewAsParams(as) })).data),
    })
}

type ItemRef = { id: string; revision: number }
type One = { item: string; revision: number }
/** O que fazer com o trecho que o mestre mudou no diário depois de aprovar. */
export type OnChanged = "keep" | "append"
export type ReviewCommand =
    | ({ kind: "edit"; content: { title?: string; text?: string; about?: string; reason?: string } } & One)
    | ({ kind: "edit-proposal"; content: WikiEdit } & One)
    | ({ kind: "restore" } & One)
    | ({ kind: "apply"; entry: number | null; changed?: OnChanged } & One)
    | ({ kind: "edit-plan"; content: { title: string; text: string; outcome: PlanOutcome } } & One)
    /** `entry`: uma entrada do diário, uma nova (`new`) ou só a partida (`none`). */
    | ({ kind: "apply-plan"; entry: string; changed?: OnChanged } & One)
    | { kind: "apply-state"; items: ItemRef[]; state: number }
    | ({ kind: "withdraw"; changed?: OnChanged } & One)
    | ({ kind: "happened"; title: string } & One)
    | { kind: "approve" | "reject" | "reopen"; items: ItemRef[] }
    | { kind: "visibility"; items: ItemRef[]; visibility: { mode: JournalVisibilityMode; memberIds: string[] } }
/** O que a revisão grava na campanha aparece no diário, no roteiro, nas partidas e na visão geral. */
function useReviewRefresh(c: Campaign) {
    const client = useQueryClient()
    return (written: boolean) => {
        const { userId } = c.me
        const keys: (readonly unknown[])[] = [["campaigns", userId, c.id, "analysis"], preparationOverviewKey(userId, c.id)]
        if (written) keys.push(campaignJournalKey(userId, c.id), campaignPlanKey(userId, c.id), campaignPlaysKey(userId, c.id))
        for (const queryKey of keys) void client.invalidateQueries({ queryKey })
    }
}
const WRITES: ReviewCommand["kind"][] = ["apply", "apply-plan", "apply-state", "withdraw"]
type Changed = Extract<ReviewCommand, { changed?: OnChanged }>
/** Recusas que pedem a escolha do mestre sobre o trecho. */
const CHOICES = ["TEXT_CHANGED", "TEXT_UNKNOWN"]
const asksChoice = (error: unknown) => CHOICES.includes(apiErrorCode(error) ?? "")

export function useAnalysisReview(c: Campaign, rid: string) {
    const refresh = useReviewRefresh(c)
    /** Comando recusado porque o mestre mudou o trecho no diário, ou pode tê-lo escrito (`unknown`): espera ele escolher o que fazer. */
    const [conflict, setConflict] = useState<{ command: Changed; unknown: boolean; done?: () => void } | null>(null)
    const mutation = useMutation({
        mutationFn: async (data: ReviewCommand & { operation: string }) => unwrapApi((await api.post<ApiResponse<{ warning: string | null }>>(`${root(c, rid)}/review`, data)).data),
        // A aprovação já foi gravada: o que falhou depois é aviso, não erro.
        onSuccess: ({ warning }) => void (warning && toast.warning(warning)),
        onError: (e) => void (!asksChoice(e) && toast.error(apiErrorMessage(e, "Não foi possível salvar a revisão."))),
        onSettled: (_data, _error, { kind }) => refresh(WRITES.includes(kind)),
    })
    const send = (command: ReviewCommand, done?: () => void) =>
        mutation.mutate(
            { operation: randomId(), ...command },
            {
                onSuccess: () => {
                    setConflict(null)
                    done?.()
                },
                onError: (e) => {
                    if (asksChoice(e)) setConflict({ command: command as Changed, unknown: apiErrorCode(e) === "TEXT_UNKNOWN", done })
                },
            },
        )
    return { pending: mutation.isPending, send, conflict, resolve: (changed: OnChanged | null) => (changed && conflict ? send({ ...conflict.command, changed }, conflict.done) : setConflict(null)) }
}

/** Aprovação em conjunto: devolve o que entrou e o que ficou, com o motivo. */
export function useBatchApply(c: Campaign, rid: string) {
    const refresh = useReviewRefresh(c)
    return useMutation({
        mutationFn: async (data: { operation: string; items: { id: string; revision: number; entry: number | null }[] }) => unwrapApi((await api.post<ApiResponse<BatchResult>>(`${root(c, rid)}/batch`, data)).data),
        onError: (e) => toast.error(apiErrorMessage(e, "Não foi possível aprovar. Tente de novo.")),
        onSettled: () => refresh(true),
    })
}

/** Fato que nenhuma fonte trouxe: vira uma proposta para o diário. */
export function useFact(c: Campaign, rid: string) {
    const refresh = useReviewRefresh(c)
    return useMutation({
        mutationFn: async (data: { operation: string; title: string; text: string; kind: JournalEntryKind }) => unwrapApi((await api.post<ApiResponse<{ item: string }>>(`${root(c, rid)}/fact`, data)).data),
        onError: (e) => toast.error(apiErrorMessage(e, "Não foi possível registrar o fato.")),
        onSettled: () => refresh(false),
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
