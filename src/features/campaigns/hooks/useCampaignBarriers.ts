import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { Campaign } from "../types"
import type { DraftCommand, Projection } from "../barriers/schema"
import { useRoom } from "../table/realtime/session"

export type BarrierSaved = (from: number, to: number, discarded?: boolean) => void | Promise<void>

/**
 * Preparação privada pendente na cena ativa, só para o mestre na mesa publicada (DND-117). A chave fica sob "scenes":
 * o evento privado de cenas do dono (enviado em toda escrita na preparação, descarte e ativação) a invalida, sem
 * republicar a mesa e sem nada chegar aos jogadores.
 */
export function usePendingPreparation(c: Campaign, sceneId: string, enabled: boolean) {
    const { data } = useQuery({
        queryKey: ["campaigns", c.me.userId, c.id, "scenes", "pending", sceneId],
        enabled,
        retry: false,
        queryFn: async () => {
            const res = await api.get<{ data: Projection }>(`/campaigns/${c.id}/table/barriers`, { headers: { "X-Scene": sceneId } })
            return { pending: !!res.data.data.pending, stamp: res.data.data.stamp }
        },
    })
    return enabled ? data : undefined
}

export function useCampaignBarriers(c: Campaign, id: string, draft: boolean, version: number, saved?: BarrierSaved) {
    const room = useRoom(),
        client = useQueryClient()
    return useMutation({
        gcTime: 0,
        retry: false,
        networkMode: "always",
        mutationFn: async (cmd: DraftCommand) => {
            const operation = randomId()
            if (room && !draft) return void (await room.command(cmd.action === "ambient" ? "vision" : "barriers", cmd, operation))
            const path = draft ? `scenes/${id}/barriers` : "table"
            const res = await api.post(`/campaigns/${c.id}/${path}/commands`, draft ? cmd : { kind: "barriers", cmd }, {
                headers: { "If-Match": version, "X-Operation": operation, "X-Access-Version": c.accessVersion, ...(draft ? {} : { "X-Scene": id }) },
            })
            if (draft) await saved?.(version, res.data.data.sceneRevision, cmd.action === "discard")
        },
        onError: (e) => {
            toast.error(apiErrorMessage(e, "A cena mudou. Confira a mesa e tente outra vez."))
        },
        onSettled: async (_, error) => {
            if (room && !draft && !error) return
            await Promise.all(
                (draft ? ["tokens", "scenes"] : ["tokens"]).map((key) =>
                    client.invalidateQueries({ queryKey: ["campaigns", c.me.userId, c.id, key] }),
                ),
            )
        },
    })
}
