import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query"
import { api, unwrapApi, apiErrorMessage } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { randomId } from "@/lib/random-id"
import { toast } from "sonner"
import type { Campaign } from "../types"
import { preparationOverviewKey } from "./useCampaignWorld"
const root = (c: Campaign) => `/campaigns/${c.id}/recordings`
const key = (c: Campaign) => ["campaigns", c.me.userId, c.id, "recordings"]
export function useRecordings<T>(c: Campaign, path: string) {
    return useQuery({
        queryKey: [...key(c), path === "/current" ? "current" : "history", c.me.id, path],
        gcTime: 0,
        retry: false,
        refetchInterval: 10000,
        refetchOnWindowFocus: "always",
        refetchOnReconnect: "always",
        queryFn: async ({ signal }) => ({
            value: unwrapApi((await api.get<ApiResponse<T>>(root(c) + path, { signal })).data),
            received: performance.now(),
        }),
    })
}
export function useCommand(c: Campaign) {
    const client = useQueryClient()
    const mutation = useMutation({
        mutationFn: async ({ path, data }: { path: string; data: Record<string, unknown> }) => {
            await api.request({
                url: root(c) + path,
                method: path.endsWith("/audio") ? "DELETE" : path.endsWith("/visibility") ? "PATCH" : "POST",
                data,
            })
        },
        retry: 1,
        onError: (e) => toast.error(apiErrorMessage(e, "Não foi possível atualizar a gravação.")),
        onSettled: () => Promise.all([client.invalidateQueries({ queryKey: key(c) }), client.invalidateQueries({ queryKey: preparationOverviewKey(c.me.userId, c.id) })]),
    })
    return {
        pending: mutation.isPending,
        send: (path: string, revision: number, fields: Record<string, unknown> = {}, done?: () => void) =>
            mutation.mutate({ path, data: { revision, operation: randomId(), ...fields } }, { onSuccess: done }),
    }
}
