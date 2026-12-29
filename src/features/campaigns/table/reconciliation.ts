import type { QueryClient } from "@tanstack/react-query"
import type { acquireChannel } from "@/lib/pusher/client"
import { CAMPAIGN_EVENTS } from "../constants"
import type { Table } from "../scenes/schema"

export function latestTable(previous: Table | undefined, next: Table) {
    if (!previous || previous.version < next.version) return next
    if (previous.version > next.version) return previous
    // A mesma versão da mesa pode trocar de cena (o participante mudou de andar), de nome ou de imagem.
    const label = ({ activeScene: scene }: Table) => JSON.stringify([scene?.id, scene?.name, scene?.floor, scene?.imageRevision])
    return label(previous) === label(next) ? previous : next
}
export function bindTable(channel: ReturnType<typeof acquireChannel>, client: QueryClient, user: string) {
    const pending = new Map<string, number>()
    let disposed = false
    const scenes = ({ campaignId }: { campaignId: string }) => {
        for (const section of ["scenes", "places"]) void client.invalidateQueries({ queryKey: ["campaigns", user, campaignId, section] })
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
    /** Alguém mudou de andar ou de situação numa passagem: uma leitura anterior ao aviso não pode voltar ao andar antigo. */
    const floors = async ({ campaignId }: { campaignId: string }) => {
        for (const section of ["table", "floors"]) {
            const queryKey = ["campaigns", user, campaignId, section]
            await client.cancelQueries({ queryKey })
            if (disposed) return
            void client.invalidateQueries({ queryKey })
        }
    }
    channel.bind(CAMPAIGN_EVENTS.floors, floors)
    channel.bind(CAMPAIGN_EVENTS.scenes, scenes)
    channel.bind(CAMPAIGN_EVENTS.table, table)
    return () => {
        disposed = true
        pending.clear()
        channel.unbind(CAMPAIGN_EVENTS.floors, floors)
        channel.unbind(CAMPAIGN_EVENTS.scenes, scenes)
        channel.unbind(CAMPAIGN_EVENTS.table, table)
    }
}
