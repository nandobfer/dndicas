"use client"

import { lazy, Suspense } from "react"
import { useQuery } from "@tanstack/react-query"
import { ConfirmDialog } from "@/components/ui/opex/confirm-dialog"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import { useCampaignMaps } from "../../../hooks/useCampaignMaps"
import { useCampaignScenes } from "../../../hooks/useCampaignScenes"
import type { MapItem } from "../../../maps/schema"
import type { Campaign } from "../../../types"
import { OpeningStatus } from "../../maps/CampaignMaps"

const MapEditor = lazy(() => import("../../maps/MapEditorWindow"))
const SceneEditor = lazy(() => import("../../scenes/SceneEditorWindow").then((module) => ({ default: module.SceneEditorWindow })))

interface HostProps {
    campaign: Campaign
    id: string
    close: () => void
}
const Failed = ({ title, error, retry, close }: { title: string; error: unknown; retry: () => void; close: () => void }) => <ConfirmDialog open onOpenChange={(open) => !open && close()} title={title} description={apiErrorMessage(error, "Verifique a conexão e tente de novo.")} confirmLabel="Tentar de novo" onConfirm={retry} />

/** O editor de mapas de sempre, aberto direto num mapa. */
export function MapEditorHost({ campaign, id, close }: HostProps) {
    const lib = useCampaignMaps(campaign, false)
    const map = useQuery({
        queryKey: ["campaigns", campaign.me.userId, campaign.id, "maps", "open", id],
        gcTime: 0,
        // O editor guarda a versão com que abriu: ele mesmo avisa quando outra é salva.
        staleTime: Infinity,
        refetchOnMount: "always",
        retry: false,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<MapItem>>(`/campaigns/${campaign.id}/maps/${id}`, { signal })).data),
    })
    if (map.isError && !map.data) return <Failed title="Não foi possível abrir o mapa." error={map.error} retry={() => void map.refetch()} close={close} />
    if (!map.data) return <OpeningStatus label="Abrindo o mapa" />
    return (
        <Suspense fallback={<OpeningStatus label="Abrindo o mapa" />}>
            <MapEditor map={map.data} view={false} save={lib.save} reload={lib.reload} busy={lib.busy} paused={lib.list.isError} close={close} />
        </Suspense>
    )
}

/** O editor de cenas de sempre: paredes, portas, visão, luz e tokens, em rascunho privado. */
export function SceneEditorHost({ campaign, id, close, maps, missing = "Ligue outra cena ao roteiro em Conferir." }: HostProps & { maps: () => void; /** O que fazer quando a cena não existe mais. */ missing?: string }) {
    const { list, locked, busy, save, requireRevision, isCurrent } = useCampaignScenes(campaign, false)
    const scene = list.data?.items.find((row) => row.id === id)
    if (list.data && !scene) return <ConfirmDialog open onOpenChange={(open) => !open && close()} title="Esta cena não existe mais." description={missing} confirmLabel="Entendi" onConfirm={close} />
    if (!scene) return list.isError ? <Failed title="Não foi possível abrir a cena." error={list.error} retry={() => void list.refetch()} close={close} /> : <OpeningStatus label="Abrindo a cena" />
    return (
        <Suspense fallback={<OpeningStatus label="Abrindo a cena" />}>
            <SceneEditor
                campaign={campaign}
                initial={scene}
                visible
                maps={maps}
                close={close}
                save={save}
                locked={locked}
                busy={busy}
                onDiscarded={requireRevision}
                reload={async () => {
                    const result = await list.refetch()
                    return result.isError ? undefined : result.data?.items.find((row) => row.id === id && isCurrent(row))
                }}
            />
        </Suspense>
    )
}
