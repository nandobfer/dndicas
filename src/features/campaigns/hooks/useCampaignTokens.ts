import { useCallback } from "react"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { toast } from "sonner"
import { api, unwrapApi, apiErrorMessage } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { randomId } from "@/lib/random-id"
import type { Board, Command } from "../tokens/schema"
import { latestBoard, pendingBoard } from "../tokens/reconciliation"
import type { Campaign } from "../types"
import { denied } from "./useCampaignTable"
import { useTokenRealtime } from "./useTokenRealtime"
export function useCampaignTokens(
    c: Campaign,
    sceneId: string,
    draft: boolean,
    publication: number,
    paused: boolean,
    saved?: (from: number, to: number) => void,
) {
    const section = draft ? `scenes/${sceneId}` : "table",
        url = `/campaigns/${c.id}/${section}/tokens`,
        client = useQueryClient(),
        user = c.me.userId,
        id = c.id
    const key = ["campaigns", user, id, "tokens", section, sceneId, publication]
    const refresh = useCallback(() => {
        void client.invalidateQueries({ queryKey: ["campaigns", user, id, "tokens"] })
    }, [client, user, id])
    const query = useQuery({
        queryKey: key,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<Board>>(url, { signal })).data),
        gcTime: 0,
        refetchInterval: 15000,
        refetchOnReconnect: "always",
        refetchOnWindowFocus: "always",
        retry: false,
        structuralSharing: (a, b) => latestBoard(a as Board | undefined, b as Board),
    })
    const outdated = !!query.data && query.data.version !== publication
    const data = denied(query.error) || outdated ? undefined : query.data
    const version = publication
    const realtime = useTokenRealtime(c, sceneId, version, draft, refresh)
    const mutation = useMutation({
        gcTime: 0,
        networkMode: "always",
        retry: false,
        mutationFn: async (cmd: Command) => {
            const result = unwrapApi(
                (
                    await api.post<ApiResponse<{ synced: boolean; sceneRevision?: number }>>(url + "/commands", cmd, {
                        headers: { "X-Operation": randomId(), "If-Match": version },
                    })
                ).data,
            )
            if (result.sceneRevision) saved?.(version, result.sceneRevision)
            if (!result.synced) toast.warning("Salvo. A sincronização da mesa pode demorar.")
        },
        onError: (e) => {
            toast.error(apiErrorMessage(e, "Não foi possível aplicar a alteração. Confira a mesa."))
        },
        onSettled: async () => {
            await client.invalidateQueries({ queryKey: key })
            if (draft) await client.invalidateQueries({ queryKey: ["campaigns", user, id, "scenes"] })
        },
    })
    const blocked = paused || !data || query.isError || mutation.isPending
    return {
        data: pendingBoard(data, mutation.isPending ? mutation.variables : undefined),
        realtime,
        blocked,
        outdated,
        error: query.isError,
        commit: (cmd: Command) => {
            if (!blocked) mutation.mutate(cmd)
        },
    }
}
