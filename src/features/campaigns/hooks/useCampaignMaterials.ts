"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { ACTIVE_VERSIONS, MATERIAL_LIMITS, type ConflictDecision } from "../materials/constants"
import type { LinkInput, MaterialPatch, TextInput } from "../materials/schema"
import type { ConflictDto, EstimateDto, MaterialDetailDto, MaterialDto, MaterialsDto, PartDto, SearchDto, UploadResultDto, VersionDetailDto } from "../materials/types"

/** Materiais do mestre (DND-127). `campaigns.materials.changed` invalida a chave inteira (`useCampaignRealtime`). */
export const campaignMaterialsKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "materials"] as const
export const materialsPath = (campaignId: string) => `/campaigns/${campaignId}/materials`
/** Arquivo original, pela rota autenticada (`download` baixa em vez de exibir). */
export const materialFile = (campaignId: string, id: string, version: number, download = false) => `/api${materialsPath(campaignId)}/${id}/versions/${version}/file${download ? "?download=1" : ""}`

const REFRESH_MS = 10000
export const isReading = ({ current, next }: Pick<MaterialDto, "current" | "next">) => ACTIVE_VERSIONS.includes(current.state) || (!!next && ACTIVE_VERSIONS.includes(next.state))

function useRead<T>(campaignId: string, key: readonly unknown[], suffix: string, enabled: boolean, params?: Record<string, string | number>, interval?: (data: T | undefined) => number | false) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: [...campaignMaterialsKey(userId, campaignId), ...key],
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<T>>(`${materialsPath(campaignId)}${suffix}`, { signal, params })).data),
        enabled,
        retry: false,
        refetchInterval: interval && ((query) => interval(query.state.data as T | undefined)),
    })
}

/** Enquanto algo é lido, a lista também se atualiza sozinha: o tempo real pode estar fora do ar. */
export const useMaterials = (campaignId: string, enabled = true) => useRead<MaterialsDto>(campaignId, ["list"], "", enabled, undefined, (data) => (data?.items.some(isReading) ? REFRESH_MS : false))
export const useMaterial = (campaignId: string, id: string) => useRead<MaterialDetailDto>(campaignId, ["material", id], `/${id}`, true)
export const useMaterialVersion = (campaignId: string, id: string, version: number | null) => useRead<VersionDetailDto>(campaignId, ["version", id, version], `/${id}/versions/${version}`, version !== null)
export const useMaterialPart = (campaignId: string, id: string, version: number | null, part: number | null) => useRead<PartDto>(campaignId, ["part", id, version, part], `/${id}/versions/${version}/parts/${part}`, version !== null && part !== null)
export const useMaterialConflicts = (campaignId: string, enabled: boolean) => useRead<ConflictDto[]>(campaignId, ["conflicts"], "/conflicts", enabled)
export const useMaterialEstimate = (campaignId: string, versions: string[], enabled: boolean) => useRead<EstimateDto>(campaignId, ["estimate", versions], "/estimate", enabled && versions.length > 0, { versions: versions.join(",") })
export function useMaterialSearch(campaignId: string, term: string, { material, version, category, enabled = true }: { material?: string; version?: number; category?: string; enabled?: boolean } = {}) {
    const q = term.trim()
    return useRead<SearchDto>(campaignId, ["search", q, material ?? null, version ?? null, category ?? null], "/search", enabled && q.length >= MATERIAL_LIMITS.queryMin, { q, ...(material ? { material } : {}), ...(version ? { version } : {}), ...(category ? { category } : {}) })
}

const match = (revision: number) => ({ headers: { "If-Match": String(revision) } })
type Target = Pick<MaterialDto, "id" | "revision">

export function useMaterialActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const path = materialsPath(campaignId)
    const refresh = () => client.invalidateQueries({ queryKey: campaignMaterialsKey(userId, campaignId) })
    const options = (failure: string) => ({ onError: (error: unknown) => void toast.error(apiErrorMessage(error, failure)), onSettled: refresh })
    const added = ({ status, material }: UploadResultDto) => void (status === "duplicate" ? toast.info(`Este conteúdo já está em “${material.title}”.`) : toast.success("Material adicionado."))
    const text = useMutation({ mutationFn: async (input: TextInput) => unwrapApi((await api.post<ApiResponse<UploadResultDto>>(`${path}/texts`, input)).data), onSuccess: added, ...options("Não foi possível guardar o texto.") })
    const link = useMutation({ mutationFn: async (input: LinkInput) => unwrapApi((await api.post<ApiResponse<UploadResultDto>>(`${path}/links`, input)).data), onSuccess: added, ...options("Não foi possível guardar o link.") })
    const patch = useMutation({ mutationFn: ({ id, revision, ...body }: Target & MaterialPatch) => api.patch(`${path}/${id}`, body, match(revision)), ...options("Não foi possível salvar o material.") })
    const remove = useMutation({ mutationFn: ({ id, revision }: Target) => api.delete(`${path}/${id}`, match(revision)), ...options("Não foi possível excluir o material.") })
    const removeVersion = useMutation({ mutationFn: ({ id, revision, version }: Target & { version: number }) => api.delete(`${path}/${id}/versions/${version}`, match(revision)), ...options("Não foi possível excluir a versão.") })
    const retry = useMutation({ mutationFn: ({ id, version }: { id: string; version: number }) => api.post(`${path}/${id}/versions/${version}/retry`), ...options("Não foi possível tentar de novo.") })
    const read = useMutation({ mutationFn: (versions: string[]) => api.post(`${path}/read`, { versions }), ...options("Não foi possível começar a leitura.") })
    const join = useMutation({ mutationFn: ({ id, revision, target }: Target & { target: string }) => api.post(`${path}/${id}/join`, { target }, match(revision)), onSuccess: () => void toast.success("Juntado como nova versão."), ...options("Não foi possível juntar os materiais.") })
    const decide = useMutation({ mutationFn: ({ id, revision, decision }: { id: string; revision: number; decision: ConflictDecision | null }) => api.patch(`${path}/conflicts/${id}`, { decision }, match(revision)), ...options("Não foi possível guardar a decisão.") })
    return { text, link, patch, remove, removeVersion, retry, read, join, decide }
}
export type MaterialActions = ReturnType<typeof useMaterialActions>
