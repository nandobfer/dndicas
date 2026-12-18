"use client"

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { ExternalAppDto, ExternalAppWithSecret, PublicExternalApp } from "../server/apps-service"

/** Consultas e mutações dos apps externos (DND-82). A credencial nunca entra no cache das consultas. */

export const EXTERNAL_APPS_QUERY_KEY = "external-apps"

export interface ExternalAppsListDto {
    apps: ExternalAppDto[]
    vaultConfigured: boolean
}

export interface ExternalAppFormInput {
    clientId: string
    name: string
    allowedOrigins: string[]
}

export interface ExternalAppPatchInput {
    id: string
    version: number
    name?: string
    allowedOrigins?: string[]
    active?: boolean
}

const unwrap = <T,>(data: ApiResponse<T>) => unwrapApi(data)

export function useExternalApps() {
    return useQuery({ queryKey: [EXTERNAL_APPS_QUERY_KEY], queryFn: async () => unwrap((await api.get<ApiResponse<ExternalAppsListDto>>("/external-apps/admin")).data) })
}

function useAppsMutation<I, O>(run: (input: I) => Promise<O>, success?: string) {
    const queryClient = useQueryClient()
    return useMutation({
        mutationFn: run,
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: [EXTERNAL_APPS_QUERY_KEY] })
            if (success) toast.success(success)
        },
        onError: (error) => toast.error(apiErrorMessage(error)),
    })
}

export const useCreateExternalApp = () =>
    useAppsMutation<ExternalAppFormInput, ExternalAppWithSecret>(async (input) => unwrap((await api.post<ApiResponse<ExternalAppWithSecret>>("/external-apps/admin", input)).data), "App cadastrado")

export const useUpdateExternalApp = () =>
    useAppsMutation<ExternalAppPatchInput, ExternalAppDto>(async ({ id, ...body }) => unwrap((await api.patch<ApiResponse<ExternalAppDto>>(`/external-apps/admin/${id}`, body)).data), "App atualizado")

export const useRegenerateExternalAppSecret = () =>
    useAppsMutation<string, ExternalAppWithSecret>(async (id) => unwrap((await api.post<ApiResponse<ExternalAppWithSecret>>(`/external-apps/admin/${id}/secret`, {})).data), "Credencial regenerada")

export const useRevealExternalAppSecret = () =>
    useAppsMutation<string, ExternalAppWithSecret>(async (id) => unwrap((await api.post<ApiResponse<ExternalAppWithSecret>>(`/external-apps/admin/${id}/secret/reveal`, {})).data))

export type { ExternalAppDto, ExternalAppWithSecret, PublicExternalApp }
