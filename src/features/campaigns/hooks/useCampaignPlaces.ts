import { useRef } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { api, unwrapApi } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { ApiResponse } from "@/lib/types/api"
import type { PassageInput, Place, PlaceInput } from "../floors/schema"
import type { Campaign } from "../types"

type Target = { id: string; revision: number }
export type PlaceCommand =
    | { kind: "place"; target?: Target; input?: PlaceInput }
    | { kind: "passage"; place: string; target?: Target; input?: PassageInput }
type Saved = { id: string; place: Place | null }

/** Lugares da campanha. Sem `input`, a mutação exclui; sem `target`, cria. */
export function useCampaignPlaces(campaign: Campaign, active: boolean) {
    const client = useQueryClient(),
        path = `/campaigns/${campaign.id}/places`,
        scenes = ["campaigns", campaign.me.userId, campaign.id, "scenes"],
        key = [...scenes, "places"]
    const list = useQuery({
        queryKey: key,
        enabled: active,
        gcTime: 0,
        retry: false,
        refetchOnReconnect: "always",
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<Place[]>>(path, { signal })).data),
    })
    // A mesma tentativa repetida reaproveita o identificador, para não criar o lugar duas vezes.
    const sent = useRef<{ key: string; operation: string }>(undefined)
    const mutation = useMutation({
        retry: false,
        mutationFn: async (cmd: PlaceCommand) => {
            const signature = JSON.stringify(cmd)
            if (sent.current?.key !== signature) sent.current = { key: signature, operation: randomId() }
            const base = cmd.kind === "place" ? path : `${path}/${cmd.place}/passages`
            const { data } = await api.request<ApiResponse<Saved>>({
                method: !cmd.input ? "DELETE" : cmd.target ? "PATCH" : "POST",
                url: cmd.target ? `${base}/${cmd.target.id}` : base,
                data: cmd.input,
                headers: { "X-Operation": sent.current.operation, "If-Match": cmd.target?.revision },
            })
            return unwrapApi(data)
        },
        onSuccess: ({ id, place }, cmd) => {
            sent.current = undefined
            // A janela aberta edita a revisão recém-gravada, sem esperar a releitura.
            client.setQueryData<Place[]>(key, (prev) => {
                if (!prev) return prev
                if (!place) return cmd.kind === "place" ? prev.filter((p) => p.id !== id) : prev
                return prev.some((p) => p.id === place.id) ? prev.map((p) => (p.id === place.id ? place : p)) : [...prev, place]
            })
        },
        onError: (e) => {
            if (isAxiosError(e) && e.response && e.response.status < 500) sent.current = undefined
        },
        onSettled: () => client.invalidateQueries({ queryKey: scenes }),
    })
    return {
        items: list.data ?? [],
        ready: !!list.data,
        failed: list.isError && !list.data,
        refetch: list.refetch,
        busy: mutation.isPending,
        save: mutation.mutateAsync,
    }
}
export type CampaignPlaces = ReturnType<typeof useCampaignPlaces>
