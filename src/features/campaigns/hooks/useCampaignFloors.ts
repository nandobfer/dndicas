import { useCallback, useEffect, useRef, useState } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { toast } from "sonner"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { FloorState, TransitionInput, TransitionResult } from "../floors/schema"
import type { Table } from "../scenes/schema"
import type { Campaign } from "../types"

type Action = TransitionInput extends infer T ? (T extends unknown ? Omit<T, "operation"> : never) : never
const LOST = "Não foi possível confirmar com a mesa. Confira a posição atual e tente novamente."
const messages: Partial<Record<TransitionInput["action"], string>> = {
    refuse: "Pedido recusado.",
    cancel: "Pedido cancelado.",
    return: "Personagens de volta ao andar anterior.",
}

/** Andares da mesa: situação do participante, troca do andar mostrado e travessias. Parado na mesa de uma cena só. */
export function useCampaignFloors(campaign: Campaign, table: Table | undefined, paused: boolean) {
    const client = useQueryClient(),
        { id, accessVersion } = campaign,
        user = campaign.me.userId,
        sceneId = table?.activeScene?.id,
        enabled = !!table?.activeScene?.floor
    const state = useQuery({
        queryKey: ["campaigns", user, id, "floors"],
        enabled,
        gcTime: 0,
        retry: false,
        refetchInterval: 15000,
        refetchOnReconnect: "always",
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<FloorState | null>>(`/campaigns/${id}/table/floor`, { signal })).data),
    })
    const refresh = useCallback(async () => {
        await Promise.all(["table", "floors"].map((section) => client.invalidateQueries({ queryKey: ["campaigns", user, id, section] })))
    }, [client, user, id])
    const visit = useMutation({
        retry: false,
        mutationFn: async (sceneId: string) => api.post(`/campaigns/${id}/table/floor`, { sceneId }),
        onError: (e) => toast.error(apiErrorMessage(e, "Não foi possível trocar de andar.")),
        onSettled: refresh,
    })
    // Uma resposta perdida repete o mesmo pedido: o servidor devolve o resultado guardado.
    const sent = useRef<{ key: string; operation: string }>(undefined)
    const cross = useMutation({
        retry: false,
        mutationFn: async (action: Action) => {
            const key = JSON.stringify([sceneId, table?.version, action])
            if (sent.current?.key !== key) sent.current = { key, operation: randomId() }
            const { data } = await api.post<ApiResponse<TransitionResult>>(
                `/campaigns/${id}/table/transitions`,
                { ...action, operation: sent.current.operation },
                { headers: { "If-Match": table?.version, "X-Access-Version": accessVersion, "X-Scene": sceneId } },
            )
            return unwrapApi(data)
        },
        onSuccess: (result, { action }) => {
            sent.current = undefined
            const message = result.status === "pending" ? "Pedido enviado ao mestre." : messages[action]
            if (message) toast.success(message)
        },
        onError: (e) => {
            if (isAxiosError(e) && e.response && e.response.status < 500) sent.current = undefined
            toast.error(apiErrorMessage(e, LOST))
        },
        onSettled: refresh,
    })
    return {
        state: enabled ? (state.data ?? undefined) : undefined,
        busy: paused || visit.isPending || cross.isPending,
        visit: visit.mutate,
        send: cross.mutate,
    }
}
export type CampaignFloors = ReturnType<typeof useCampaignFloors>

/** Andar recém-aberto, para a cortina da troca. Republicar a mesa não conta como troca. */
export function useFloorChange(table: Table | undefined, ms: number) {
    const scene = table?.activeScene,
        version = table?.version,
        [last, remember] = useState({ id: scene?.id, version }),
        [shown, show] = useState<{ id: string; name: string }>()
    if (scene?.id !== last.id || version !== last.version) {
        remember({ id: scene?.id, version })
        const moved = !!scene?.floor && !!last.id && scene.id !== last.id && version === last.version
        show(moved ? { id: scene.id, name: scene.floor!.name } : undefined)
    }
    useEffect(() => {
        if (!shown) return
        const timer = setTimeout(() => show(undefined), ms)
        return () => clearTimeout(timer)
    }, [shown, ms])
    return shown
}
