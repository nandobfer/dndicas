import { useEffect, useRef } from "react"
import { skipToken, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { api } from "@/lib/api"
import type { Campaign } from "../types"
import type { BrokenScene, Library, Scene, SceneInput } from "../scenes/schema"
import { useCampaignResource, denied } from "./useCampaignTable"
import { preparationOverviewKey } from "./useCampaignWorld"

export type Command = {
    operation: string
    scene?: Pick<Scene | BrokenScene, "id" | "revision">
    input?: SceneInput
    /** Versão da mesa que a tela mostrava. Obrigatória para o que chega à mesa. */
    version?: number
    /** O mestre confirmou que os jogadores podem ver um mapa “Só mestre”. */
    confirmed?: boolean
    /** O que a tela mostrou ao pedir a confirmação (`publicationOf`): o servidor recusa se algo mudou. */
    publication?: string
    /** `apply` e `discard-pending`: o que ficou guardado numa cena que está na mesa. Ativar é com `useActivateScene`. */
    action: "create" | "edit" | "duplicate" | "apply" | "discard-pending" | "delete"
}
export function useCampaignScenes(campaign: Campaign, paused: boolean, { active = true }: { active?: boolean } = {}) {
    const list = useCampaignResource<Library>(campaign, "scenes", { active }),
        client = useQueryClient()
    // Uma leitura atrasada da biblioteca não pode substituir a revisão confirmada pelo descarte.
    type Revisions = Record<string, number>
    const revisionKey = ["campaigns", campaign.me.userId, campaign.id, "scenes", "required-revisions"]
    const { data: requiredRevision = {} } = useQuery<Revisions>({ queryKey: revisionKey, queryFn: skipToken })
    function requireRevision(id: string, revision: number) {
        client.setQueryData<Revisions>(revisionKey, (prev) => ({ ...prev, [id]: Math.max(prev?.[id] ?? 0, revision) }))
    }
    function isCurrent(scene: Scene) {
        return scene.revision >= (client.getQueryData<Revisions>(revisionKey)?.[scene.id] ?? 0)
    }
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
        mutationFn: async ({ scene, action, operation, input, version, confirmed, publication }: Command) => {
            if (locked || controller.current || !navigator.onLine) throw Error("Salvamento pausado.")
            const abort = new AbortController()
            controller.current = abort
            try {
                await api.request({
                    method: action === "edit" ? "PATCH" : action === "delete" ? "DELETE" : "POST",
                    url:
                        `/campaigns/${campaign.id}/scenes` +
                        (scene ? `/${scene.id}` : "") +
                        (["duplicate", "apply", "discard-pending"].includes(action) ? `/${action}` : ""),
                    data: input,
                    signal: abort.signal,
                    headers: { "X-Operation": operation, "If-Match": scene?.revision, "X-Table-Version": version, ...(publication ? { "X-Publication": publication } : {}), ...(confirmed ? { "X-Confirm-Exposure": "true" } : {}) },
                })
            } finally {
                controller.current = null
            }
        },
        onSettled: (_, e, cmd) => {
            const key = ["campaigns", campaign.me.userId, campaign.id]
            if (denied(e)) void client.invalidateQueries({ queryKey: key, exact: true })
            void client.invalidateQueries({ queryKey: [...key, "scenes"] })
            void client.invalidateQueries({ queryKey: preparationOverviewKey(campaign.me.userId, campaign.id) })
            if (cmd.version !== undefined && cmd.action !== "duplicate") for (const part of ["table", "tokens"]) void client.invalidateQueries({ queryKey: [...key, part] })
        },
    })
    return { list, requiredRevision, requireRevision, isCurrent, locked: locked || mutation.isPending, busy: mutation.isPending, save: mutation.mutateAsync }
}
