import { useMutation, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, apiErrorMessage } from "@/lib/api"
import { randomId } from "@/lib/random-id"
import type { Campaign } from "../types"
import type { DraftCommand } from "../barriers/schema"
import { useRoom } from "../table/realtime/session"

export function useCampaignBarriers(c: Campaign, id: string, draft: boolean, version: number, saved?: (from: number, to: number) => void) {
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
                headers: { "If-Match": version, "X-Operation": operation, "X-Access-Version": c.accessVersion },
            })
            if (draft) saved?.(version, res.data.data.sceneRevision)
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
