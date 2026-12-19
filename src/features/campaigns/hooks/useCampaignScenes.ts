import { useEffect, useRef } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api"
import type { Campaign } from "../types"
import type { Library, Scene, SceneInput } from "../scenes/schema"
import { useCampaignResource, denied } from "./useCampaignTable"

export type Command = {
    operation: string
    scene?: Scene
    input?: SceneInput
    version?: number
    action: "create" | "edit" | "duplicate" | "activate" | "delete"
}
export function useCampaignScenes(campaign: Campaign, paused: boolean) {
    const list = useCampaignResource<Library>(campaign, "scenes"),
        client = useQueryClient()
    const controller = useRef<AbortController | null>(null)
    const locked = paused || list.paused || !list.data || campaign.status !== "active"
    useEffect(() => () => controller.current?.abort(), [])
    useEffect(() => {
        if (list.lost) controller.current?.abort()
    }, [list.lost])
    const mutation = useMutation({
        gcTime: 0,
        networkMode: "always",
        retry: false,
        mutationFn: async ({ scene, action, operation, input, version }: Command) => {
            if (locked || controller.current || !navigator.onLine) throw Error("Salvamento pausado.")
            const abort = new AbortController()
            controller.current = abort
            try {
                await api.request({
                    method: action === "edit" ? "PATCH" : action === "delete" ? "DELETE" : "POST",
                    url:
                        `/campaigns/${campaign.id}/scenes` +
                        (scene ? `/${scene.id}` : "") +
                        (["duplicate", "activate"].includes(action) ? `/${action}` : ""),
                    data: input,
                    signal: abort.signal,
                    headers: { "X-Operation": operation, "If-Match": scene?.revision, "X-Table-Version": version },
                })
            } finally {
                controller.current = null
            }
        },
        onSettled: (_, e, cmd) => {
            const key = ["campaigns", campaign.me.userId, campaign.id]
            if (denied(e)) void client.invalidateQueries({ queryKey: key, exact: true })
            void client.invalidateQueries({ queryKey: [...key, "scenes"] })
            if (cmd.action === "activate" || cmd.action === "delete") void client.invalidateQueries({ queryKey: [...key, "table"] })
        },
    })
    return { list, locked: locked || mutation.isPending, busy: mutation.isPending, save: mutation.mutateAsync }
}
