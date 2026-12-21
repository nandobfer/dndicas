import { useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { isAxiosError } from "axios"
import { api, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { Campaign } from "../types"
import type { Table, Library } from "../scenes/schema"
import { latestTable } from "../table/reconciliation"
import { useRefreshOnShow } from "./useRefreshOnShow"

export function denied(e: unknown) {
    return isAxiosError(e) && [401, 403, 404].includes(e.response?.status ?? 0)
}
export function useCampaignResource<T extends Table | Library>(
    campaign: Campaign,
    section: "table" | "scenes",
    { active = true }: { active?: boolean } = {},
) {
    const client = useQueryClient(),
        key = ["campaigns", campaign.me.userId, campaign.id]
    const [offline, setOffline] = useState(false)
    const query = useQuery({
        queryKey: [...key, section],
        gcTime: 0,
        retry: false,
        refetchInterval: active ? 15000 : false,
        refetchOnMount: active,
        refetchOnReconnect: "always",
        refetchOnWindowFocus: active ? "always" : false,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<T>>(`/campaigns/${campaign.id}/${section}`, { signal })).data),
        structuralSharing: section === "table" ? (prev, next) => latestTable(prev as Table | undefined, next as Table) : true,
    })
    const lost = denied(query.error)
    useRefreshOnShow(active && !lost, () => query.refetch())
    useEffect(() => {
        if (lost || query.isError) void client.invalidateQueries({ queryKey: ["campaigns", campaign.me.userId, campaign.id], exact: true })
    }, [client, lost, query.isError, campaign.id, campaign.me.userId])
    useEffect(() => {
        const pause = () => setOffline(true)
        const resume = async () => {
            await client.refetchQueries({ queryKey: ["campaigns", campaign.me.userId, campaign.id], type: "active" })
            setOffline(false)
        }
        window.addEventListener("offline", pause)
        window.addEventListener("online", resume)
        return () => {
            window.removeEventListener("offline", pause)
            window.removeEventListener("online", resume)
        }
    }, [client, campaign.id, campaign.me.userId])
    return { ...query, data: lost ? undefined : query.data, lost, paused: offline || query.isPaused || query.isError }
}
