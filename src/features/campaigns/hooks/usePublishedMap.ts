import { useMemo } from "react"
import { useQueryClient } from "@tanstack/react-query"
import type { PublishedMap } from "@/features/desktop/map-cache"
import type { Table } from "../scenes/schema"
import type { Campaign } from "../types"

/** Identidade do mapa na mesa. Só muda com a pessoa, o acesso ou o arquivo: um objeto novo reabre o mapa. */
export function usePublishedMap({ id, accessVersion, me }: Campaign, scene: Table["activeScene"] | undefined): PublishedMap | undefined {
    const client = useQueryClient()
    const at = scene?.id,
        revision = scene?.imageRevision
    return useMemo(
        () =>
            at && revision !== undefined
                ? {
                      account: me.userId,
                      campaign: id,
                      member: me.id,
                      role: me.role,
                      access: accessVersion,
                      scene: at,
                      revision,
                      outdated: () => void client.invalidateQueries({ queryKey: ["campaigns", me.userId, id, "table"] }),
                  }
                : undefined,
        [client, id, me.userId, me.id, me.role, accessVersion, at, revision],
    )
}
