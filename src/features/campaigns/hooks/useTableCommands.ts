import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useMemo } from "react"
import { toast } from "sonner"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { Campaign } from "../types"
import type { Group, Ref } from "../table/editor/schema"
import { postWithRecovery, UnconfirmedOperation, useRoom } from "../table/realtime/session"
import type { DrawingResult } from "./useCampaignDrawings"
import { syncHeaders } from "../telemetry-catalog"
import { MoveBlocked } from "../barriers/blocked"
import { moveOutcome } from "../table/realtime/outcome"
import { useMeasureEngine } from "./useTableEngine"
export function useTableCommands(c: Campaign, version: number, select: (refs: Ref[]) => void) {
    const client = useQueryClient(),
        room = useRoom(),
        base = `/campaigns/${c.id}/table`,
        settle = useMeasureEngine()?.movementUsage.settle
    const pendingPastes = useMemo(
        () => new Map<string, { operation: string; cmd: Group }>(),
        [c.id, c.me.id, version, c.accessVersion],
    )
    const reconcile = () =>
        Promise.all(
            ["tokens", "drawings"].map((kind) => client.invalidateQueries({ queryKey: ["campaigns", c.me.userId, c.id, kind, "table"] })),
        )
    const mutation = useMutation({
        gcTime: 0,
        networkMode: "always",
        retry: false,
        mutationFn: async (cmd: Group) => {
            const origins = cmd.action === "paste" ? JSON.stringify(cmd.targets.map((t) => [t.type, t.id, t.revision]).sort()) : undefined
            const retry = origins ? pendingPastes.get(origins) : undefined
            const operation = retry?.operation ?? crypto.randomUUID()
            // Uma nova tentativa pode ter outro deslocamento progressivo. Reenvie o corpo original.
            if (retry) cmd = retry.cmd
            const lookup = async (config?: { headers: Record<string, string> }) => {
                const found = (await api.get(`${base}/operations/${operation}`, config)).data.data.result
                return found?.kind === "group" ? (found as DrawingResult) : undefined
            }
            const send = async () =>
                unwrapApi(
                    (
                        await api.post<ApiResponse<DrawingResult>>(
                            base + "/commands",
                            { kind: "group", cmd },
                            { headers: { "If-Match": version, "X-Access-Version": c.accessVersion, "X-Scene": room?.sceneId, "X-Operation": operation } },
                        )
                    ).data,
                )
            try {
                const recovered =
                    retry &&
                    (await lookup({ headers: syncHeaders("fallback", room?.proof) }).catch(() => {
                        throw new UnconfirmedOperation()
                    }))
                if (retry && !recovered && room && !room.ready) throw new UnconfirmedOperation()
                const result =
                    recovered ?? (room ? await room.command("group", cmd, operation) : await postWithRecovery("group", send, () => lookup()))
                if (origins && pendingPastes.get(origins)?.operation === operation) pendingPastes.delete(origins)
                if (recovered || !room) await reconcile()
                return result
            } catch (e) {
                if (origins && e instanceof UnconfirmedOperation) pendingPastes.set(origins, { operation, cmd })
                else if (origins && pendingPastes.get(origins)?.operation === operation) pendingPastes.delete(origins)
                throw e
            }
        },
        onSuccess(result, cmd) {
            settle?.(cmd, "confirmed")
            if (result.created?.length) select(result.created)
            else if (cmd.action === "delete") select([])
        },
        async onError(error, cmd) {
            settle?.(cmd, moveOutcome(error))
            // Parede no caminho de uma seleção mista: volta à posição oficial em silêncio.
            if (error instanceof MoveBlocked) return void (await reconcile())
            toast.error(
                error instanceof UnconfirmedOperation
                    ? "Confirmação pendente. Confira a conexão e tente novamente."
                    : cmd.action === "paste"
                      ? "A origem mudou ou está indisponível. Copie novamente."
                      : "Não foi possível alterar a seleção. Confira a mesa e suas permissões.",
            )
            await reconcile()
        },
    })
    return mutation
}
