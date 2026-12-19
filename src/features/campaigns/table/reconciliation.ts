import type { QueryClient } from "@tanstack/react-query"
import type { acquireChannel } from "@/lib/pusher/client"
import { CAMPAIGN_EVENTS } from "../constants"
import type { Table } from "../scenes/schema"

export function latestTable(previous: Table | undefined, next: Table) {
    return previous && previous.version >= next.version ? previous : next
}
export function bindTable(channel: ReturnType<typeof acquireChannel>, client: QueryClient, user: string) {
    const pending = new Map<string, number>()
    let disposed = false
    const scenes = ({ campaignId }: { campaignId: string }) => {
        void client.invalidateQueries({ queryKey: ["campaigns", user, campaignId, "scenes"] })
    }
    const table = ({ campaignId, version }: { campaignId: string; version: number }) => {
        const queryKey = ["campaigns", user, campaignId, "table"]
        if (version <= (client.getQueryData<Table>(queryKey)?.version ?? -1) || version <= (pending.get(campaignId) ?? -1)) return
        pending.set(campaignId, version)
        queueMicrotask(async () => {
            if (disposed || pending.get(campaignId) !== version) return
            await client.cancelQueries({ queryKey })
            if (!disposed && pending.get(campaignId) === version) await client.invalidateQueries({ queryKey })
            if (pending.get(campaignId) === version) pending.delete(campaignId)
        })
    }
    channel.bind(CAMPAIGN_EVENTS.scenes, scenes)
    channel.bind(CAMPAIGN_EVENTS.table, table)
    return () => {
        disposed = true
        pending.clear()
        channel.unbind(CAMPAIGN_EVENTS.scenes, scenes)
        channel.unbind(CAMPAIGN_EVENTS.table, table)
    }
}
