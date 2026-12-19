import { useMutation, useQueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { toast } from "sonner"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { Campaign } from "../types"
import type { Group, Ref } from "../table/editor/schema"
import { useRoom } from "../table/realtime/session"
import type { DrawingResult } from "./useCampaignDrawings"
export function useTableCommands(c: Campaign, version: number, select: (refs: Ref[]) => void) {
    const client = useQueryClient(),
        room = useRoom(),
        base = `/campaigns/${c.id}/table`
    const reconcile = () =>
        Promise.all(
            ["tokens", "drawings"].map((kind) => client.invalidateQueries({ queryKey: ["campaigns", c.me.userId, c.id, kind, "table"] })),
        )
    const mutation = useMutation({
        gcTime: 0,
        networkMode: "always",
        retry: false,
        mutationFn: async (cmd: Group) => {
            const operation = crypto.randomUUID()
            if (room) return room.command("group", cmd, operation)
            const send = async () =>
                unwrapApi(
                    (
                        await api.post<ApiResponse<DrawingResult>>(
                            base + "/commands",
                            { kind: "group", cmd },
                            { headers: { "If-Match": version, "X-Access-Version": c.accessVersion, "X-Operation": operation } },
                        )
                    ).data,
                )
            let result: DrawingResult
            try {
                result = await send()
            } catch (e) {
                if (isAxiosError(e) && e.response && e.response.status < 500) throw e
                const found = (await api.get(`${base}/operations/${operation}`)).data.data.result
                result = found?.kind === "group" ? found : await send()
            }
            await reconcile()
            return result
        },
        onSuccess(result, cmd) {
            if (result.created?.length) select(result.created)
            else if (cmd.action === "delete") select([])
        },
        async onError(_, cmd) {
            toast.error(
                cmd.action === "paste"
                    ? "A origem mudou ou está indisponível. Copie novamente."
                    : "Não foi possível alterar a seleção. Confira a mesa e suas permissões.",
            )
            await reconcile()
        },
    })
    return mutation
}
