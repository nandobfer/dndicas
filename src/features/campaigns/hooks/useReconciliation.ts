"use client"

import { useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import type { z } from "zod"
import { useAuth } from "@/core/hooks/useAuth"
import { api, apiErrorCode, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { ReconcileDto } from "../reconcile/dto"
import type { anotherSchema, applySchema, DecideInput, proposeSchema, ReuseInput, undoSchema } from "../reconcile/schema"

/** Ajustes da preparação futura (DND-134), só do mestre. `campaigns.reconcile.changed` e tudo o que refaz a comparação invalidam a chave. */
export const campaignReconcileKey = (userId: string | null | undefined, campaignId: string) => ["campaigns", userId, campaignId, "reconcile"] as const
const pathOf = (campaignId: string) => `/campaigns/${campaignId}/reconcile`
const REFRESH_MS = 4000

/** Enquanto a IA escreve, a tela também se atualiza sozinha: o tempo real pode estar fora do ar. */
export function useReconciliation(campaignId: string) {
    const { userId } = useAuth()
    return useQuery({
        queryKey: campaignReconcileKey(userId, campaignId),
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<ReconcileDto>>(pathOf(campaignId), { signal })).data),
        retry: false,
        refetchInterval: (query) => (query.state.data?.run.state === "running" ? REFRESH_MS : false),
    })
}

type Action =
    | { path: "propose"; body: z.input<typeof proposeSchema> }
    | { path: "another"; body: z.input<typeof anotherSchema> }
    | { path: "decide"; body: DecideInput }
    | { path: "apply"; body: z.input<typeof applySchema> }
    | { path: `undo/${string}`; body: z.input<typeof undoSchema> }
    | { path: "reuse"; body: ReuseInput }

/** Toda ação leva o que o mestre viu e devolve a tela refeita. */
export function useReconcileActions(campaignId: string) {
    const { userId } = useAuth()
    const client = useQueryClient()
    const key = campaignReconcileKey(userId, campaignId)
    /** O pedido que ficou sem resposta: repeti-lo leva a mesma identidade, e o servidor não faz de novo. */
    const lost = useRef<{ request: string; operation: string } | null>(null)
    const { mutateAsync, isPending } = useMutation({
        mutationFn: async ({ path, body }: Action) => {
            const request = JSON.stringify([path, body])
            const operation = lost.current?.request === request ? lost.current.operation : randomId()
            lost.current = { request, operation }
            const revision = client.getQueryData<ReconcileDto>(key)?.run.revision ?? 0
            const data = unwrapApi((await api.post<ApiResponse<ReconcileDto>>(`${pathOf(campaignId)}/${path}`, body, { headers: { "If-Match": String(revision), "X-Operation": operation } })).data)
            lost.current = null
            return data
        },
        onSuccess: async (data) => {
            await client.cancelQueries({ queryKey: key })
            client.setQueryData(key, data)
        },
        onError: (error) => {
            // Recusado pelo servidor: um novo pedido é outro pedido.
            if (apiErrorCode(error)) lost.current = null
            toast.error(apiErrorMessage(error, "Não foi possível concluir. Verifique a conexão e tente de novo."))
            void client.invalidateQueries({ queryKey: key })
        },
    })
    /** A tela como ficou; `null`: nada foi gravado. */
    const run = (action: Action) => mutateAsync(action).then(
        (data) => data,
        () => null,
    )
    return { run, pending: isPending }
}
export type ReconcileActions = ReturnType<typeof useReconcileActions>
