"use client"
import { useEffect, useState, useCallback } from "react"
import { useQueryClient } from "@tanstack/react-query"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { acquireChannel, releaseChannel, getPusherClient, isPusherClientAvailable } from "@/lib/pusher/client"
import { campaignsPresenceChannel, campaignsUserChannel } from "@/lib/pusher/channel-names"
import { campaignRoutes } from "../routes"
import { CAMPAIGN_EVENTS } from "../constants"
import type { Campaign } from "../types"

export function useCampaignRealtime(userId: string | null | undefined, id?: string) {
    const [revokedId, setRevokedId] = useState<string>()
    const client = useQueryClient(),
        router = useRouter()
    const revoke = useCallback(
        (campaignId: string) => {
            client.removeQueries({ queryKey: ["campaigns", userId, campaignId] })
            client.removeQueries({ queryKey: ["campaigns", userId, "list"], type: "inactive" })
            client.setQueryData<Campaign[]>(["campaigns", userId, "list"], (list) => list?.filter((item) => item.id !== campaignId))
            if (id === campaignId) {
                setRevokedId(campaignId)
                toast.info("Você não tem mais acesso a esta campanha.")
                router.replace(campaignRoutes.list())
            } else void client.invalidateQueries({ queryKey: ["campaigns", userId] })
        },
        [client, userId, id, router],
    )
    useEffect(() => {
        if (!userId || !isPusherClientAvailable()) return
        const name = campaignsUserChannel(userId),
            channel = acquireChannel(name)
        const refresh = () => {
            void client.invalidateQueries({ queryKey: ["campaigns", userId] })
        }
        const lost = ({ campaignId }: { campaignId: string }) => revoke(campaignId)
        const events = [CAMPAIGN_EVENTS.changed, CAMPAIGN_EVENTS.members, CAMPAIGN_EVENTS.color, "pusher:subscription_succeeded"]
        events.forEach((event) => channel.bind(event, refresh))
        channel.bind(CAMPAIGN_EVENTS.revoked, lost)
        return () => {
            events.forEach((event) => channel.unbind(event, refresh))
            channel.unbind(CAMPAIGN_EVENTS.revoked, lost)
            releaseChannel(name)
        }
    }, [userId, client, revoke])
    return { revoke, revoked: !!id && revokedId === id }
}

type Members = { each: (fn: (person: { id: string }) => void) => void }
export function useCampaignPresence(campaign?: Campaign) {
    const name = campaign ? campaignsPresenceChannel(campaign.id, campaign.accessVersion) : null
    const [online, setOnline] = useState<{ name: string; ids: Set<string> } | null>(null)
    useEffect(() => {
        if (!name || !isPusherClientAvailable()) return
        const connection = getPusherClient().connection,
            channel = acquireChannel(name)
        const unavailable = () => setOnline(null)
        const sync = (members: Members) => {
            const ids = new Set<string>()
            members.each((person) => ids.add(person.id))
            setOnline({ name, ids })
        }
        const update = (id: string, added: boolean) =>
            setOnline((previous) => {
                if (previous?.name !== name) return previous
                const ids = new Set(previous.ids)
                if (added) ids.add(id)
                else ids.delete(id)
                return { name, ids }
            })
        const add = ({ id }: { id: string }) => update(id, true),
            remove = ({ id }: { id: string }) => update(id, false)
        channel.bind("pusher:subscription_succeeded", sync)
        channel.bind("pusher:subscription_error", unavailable)
        channel.bind("pusher:member_added", add)
        channel.bind("pusher:member_removed", remove)
        connection.bind("state_change", unavailable)
        return () => {
            channel.unbind("pusher:subscription_succeeded", sync)
            channel.unbind("pusher:subscription_error", unavailable)
            channel.unbind("pusher:member_added", add)
            channel.unbind("pusher:member_removed", remove)
            connection.unbind("state_change", unavailable)
            releaseChannel(name)
        }
    }, [name])
    return online?.name === name ? online.ids : null
}
