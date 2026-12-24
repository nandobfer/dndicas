import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { isAxiosError } from "axios"
import { api, apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { Campaign } from "../types"
import { mergeGraph } from "../barriers/merge"
import type { DraftCommand, Graph, Projection } from "../barriers/schema"
import type { Board } from "../tokens/schema"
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

export function useCampaignBarriers(c: Campaign, id: string, draft: boolean, version: number, saved?: BarrierSaved, /** Versão da mesa quando a cena do editor está nela. */ live?: number) {
    const room = useRoom(),
        client = useQueryClient()
    /** Grava na cena da mesa. Se as paredes mudaram em outro ponto, junta as duas edições e tenta uma vez mais. */
    async function write(cmd: DraftCommand) {
        const post = (cmd: DraftCommand) =>
            api.post(`/campaigns/${c.id}/table/commands`, { kind: cmd.action === "ambient" ? "vision" : "barriers", cmd }, {
                headers: { "If-Match": live ?? version, "X-Operation": randomId(), "X-Access-Version": c.accessVersion, "X-Scene": id },
            })
        // O desenho de onde a edição partiu, antes que uma leitura nova o troque.
        const base =
            cmd.action === "replace" &&
            client
                .getQueriesData<Board>({ queryKey: ["campaigns", c.me.userId, c.id, "tokens"] })
                .map(([, board]) => board?.barriers)
                .find((view) => view?.graph && view.stamp === cmd.stamp)?.graph
        try {
            await post(cmd)
        } catch (error) {
            const merged = base && isAxiosError(error) && error.response?.status === 409 && (await rebase(base, cmd.graph))
            if (!merged) throw error
            await post({ action: "replace", ...merged })
        }
    }
    async function rebase(base: Graph, next: Graph) {
        try {
            const now = (await api.get<{ data: Projection }>(`/campaigns/${c.id}/table/barriers`, { headers: { "X-Scene": id } })).data.data
            return now.graph ? { stamp: now.stamp, graph: mergeGraph(base, next, now.graph) } : undefined
        } catch {
            // As duas edições mexeram no mesmo ponto, ou a leitura falhou: vale o conflito original.
            return undefined
        }
    }
    return useMutation({
        gcTime: 0,
        retry: false,
        networkMode: "always",
        mutationFn: async (cmd: DraftCommand) => {
            const operation = randomId()
            if (room && !draft) return void (await room.command(cmd.action === "ambient" ? "vision" : "barriers", cmd, operation))
            // Só a preparação conhece as paredes do battlemap: esse pedido vai por ela mesmo com a cena na mesa.
            if (!draft || (live !== undefined && cmd.action !== "battlemap")) return write(cmd)
            const res = await api.post(`/campaigns/${c.id}/scenes/${id}/barriers/commands`, cmd, {
                headers: { "If-Match": live ?? version, "X-Operation": operation, "X-Access-Version": c.accessVersion },
            })
            await saved?.(version, res.data.data.sceneRevision, cmd.action === "discard")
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
