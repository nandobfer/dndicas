"use client"
import { useEffect, useRef, useState } from "react"
import { keepPreviousData, useQuery, useQueryClient, useMutation } from "@tanstack/react-query"
import axios, { isAxiosError } from "axios"
import { api, apiErrorMessage, unwrapApi } from "@/lib/api"
import type { ApiResponse } from "@/lib/types/api"
import type { Campaign } from "../types"
import { useRefreshOnShow } from "./useRefreshOnShow"
import { VIDEO_TYPES, type Grid, type MapItem, type VideoReservation } from "../maps/schema"
type Page = { items: MapItem[]; total: number; page: number }
export type Change = {
    map?: MapItem
    action: "create" | "edit" | "duplicate" | "archive" | "restore" | "replace"
    operation: string
    name?: string
    grid?: Grid
    file?: File
    reuse?: boolean
    /** Instante do vídeo, em milissegundos, que vira a imagem estática. */
    poster?: number
    progress?: (p: number) => void
}
export type SaveMap = (change: Change) => Promise<MapItem>
export const isVideo = (file?: File) => !!file && VIDEO_TYPES.some((type) => type === file.type)
export class MapConflict extends Error {}
const denied = (e: unknown) => isAxiosError(e) && [401, 403, 404].includes(e.response?.status ?? 0)
/** `active: false` (aba oculta) desliga o polling; busca, filtro e página mantêm a grade anterior até a resposta nova. */
export function useCampaignMaps(campaign: Campaign, paused: boolean, { active = true }: { active?: boolean } = {}) {
    const [q, search] = useState(""),
        [status, filter] = useState<MapItem["status"]>("active"),
        [page, go] = useState(1),
        [lost, revoke] = useState(false)
    const client = useQueryClient(),
        key = ["campaigns", campaign.me.userId, campaign.id, "maps"],
        path = `/campaigns/${campaign.id}/maps`,
        controller = useRef<AbortController | null>(null),
        /** Vídeo já entregue ao armazenamento: tentar de novo não envia outra vez. */
        sent = useRef<{ file: File; id: string }>(undefined)
    const list = useQuery({
        queryKey: [...key, status, page, q],
        gcTime: 0,
        retry: false,
        refetchInterval: active ? 15000 : false,
        refetchOnMount: active,
        placeholderData: keepPreviousData,
        enabled: !lost,
        queryFn: async ({ signal }) => {
            try {
                return unwrapApi((await api.get<ApiResponse<Page>>(path, { params: { status, q, page }, signal })).data)
            } catch (e) {
                if (!signal.aborted && denied(e)) revoke(true)
                throw e
            }
        },
    })
    useRefreshOnShow(active && !lost, () => list.refetch())
    const forbidden = lost || denied(list.error)
    useEffect(() => () => controller.current?.abort(), [])
    useEffect(() => {
        if (forbidden) {
            controller.current?.abort()
            client.removeQueries({ queryKey: ["campaigns", campaign.me.userId, campaign.id, "maps"] })
            void client.invalidateQueries({ queryKey: ["campaigns", campaign.me.userId, campaign.id], exact: true })
        }
    }, [forbidden, client, campaign.me.userId, campaign.id])
    const mutation = useMutation({
        gcTime: 0,
        mutationFn: async ({ map, action, operation, name, file, reuse, grid, poster, progress }: Change) => {
            if (controller.current || paused || list.isError || forbidden || campaign.status !== "active")
                throw Error("Salvamento pausado. Aguarde a atualização da campanha.")
            const abort = new AbortController()
            controller.current = abort
            try {
                const moving = isVideo(file) ? file! : undefined
                if (moving && sent.current?.file !== moving) {
                    const { size, type } = moving,
                        reservation = unwrapApi(
                            (await api.post<ApiResponse<VideoReservation>>(`${path}/videos`, { size, type }, { signal: abort.signal })).data,
                        )
                    // Direto ao armazenamento: o arquivo passa do limite de corpo das rotas.
                    await axios.put(reservation.url, moving, {
                        headers: reservation.headers,
                        signal: abort.signal,
                        onUploadProgress: ({ loaded }) => progress?.(Math.min(99, Math.round((loaded / size) * 100))),
                    })
                    sent.current = { file: moving, id: reservation.id }
                }
                const res = await api.request<ApiResponse<MapItem>>({
                    url: path + (map ? `/${map.id}` : "") + (["create", "edit"].includes(action) ? "" : `/${action}`),
                    method: action === "edit" ? "PATCH" : "POST",
                    signal: abort.signal,
                    headers: {
                        "X-Operation": operation,
                        "If-Match": map?.revision,
                        "X-Map-Name": encodeURIComponent(name ?? ""),
                        "X-Reuse-Grid": String(!!reuse),
                        ...(moving ? { "X-Map-Video": sent.current!.id, "X-Map-Poster": String(Math.round(poster ?? 0)) } : {}),
                        "Content-Type": (!moving && file?.type) || "application/json",
                    },
                    data: (moving ? {} : file) ?? (action === "edit" ? { ...(grid ? { grid } : {}), ...(name !== undefined ? { name } : {}) } : {}),
                    onUploadProgress: (e) => progress?.(moving ? 100 : Math.round((e.progress ?? 0) * 100)),
                })
                if (moving) sent.current = undefined
                return unwrapApi(res.data)
            } catch (e) {
                const answer = isAxiosError(e) ? e.response : undefined,
                    code = (answer?.data as { code?: string } | undefined)?.code
                // Recusado, o servidor já apagou o envio. Falha dele ou processamento em curso preservam o arquivo.
                if (answer && answer.status < 500 && code !== "MAP_VIDEO_BUSY") sent.current = undefined
                if (denied(e) && !code?.startsWith("MAP_VIDEO")) revoke(true)
                if (action === "edit" && isAxiosError(e) && e.response?.status === 409)
                    throw new MapConflict("Outra versão foi salva. Seu rascunho foi preservado.")
                throw Error(apiErrorMessage(e, "Falha ao salvar. Tente novamente."))
            } finally {
                controller.current = null
                void client.invalidateQueries({ queryKey: key })
            }
        },
    })
    return {
        list,
        forbidden,
        /** A grade mostrada é a da consulta anterior enquanto a nova carrega. */
        refreshing: list.isPlaceholderData,
        q,
        status,
        page,
        go,
        search: (v: string) => {
            search(v)
            go(1)
        },
        filter: (v: MapItem["status"]) => {
            filter(v)
            go(1)
        },
        save: mutation.mutateAsync,
        async reload(id: string) {
            try {
                return unwrapApi((await api.get<ApiResponse<MapItem>>(`${path}/${id}`)).data)
            } catch (e) {
                if (denied(e)) revoke(true)
                throw Error(apiErrorMessage(e, "Falha ao recarregar o mapa. Tente novamente."))
            }
        },
        busy: mutation.isPending,
        cancel: () => controller.current?.abort(),
    }
}

/** Um mapa da biblioteca, sempre com a versão atual. */
export function useMapItem(campaign: Campaign, id: string) {
    return useQuery({
        queryKey: ["campaigns", campaign.me.userId, campaign.id, "maps", "item", id],
        gcTime: 0,
        refetchOnMount: "always",
        retry: false,
        queryFn: async ({ signal }) => unwrapApi((await api.get<ApiResponse<MapItem>>(`/campaigns/${campaign.id}/maps/${id}`, { signal })).data),
    })
}
