import type { Dimensions } from "../maps/schema"
import type { AtlasPoint } from "./schema"

/**
 * Centro e zoom de cada mapa, por pessoa e campanha, nesta aba (DND-140). O zoom é relativo ao mapa inteiro na tela: a mesma vista
 * vale depois de mudar o tamanho da janela ou de girar o celular.
 */
export interface AtlasView {
    center: AtlasPoint
    /** 1: o mapa inteiro cabe na tela. */
    zoom: number
}
const LIMIT = 100
const keyOf = (userId: string, campaignId: string) => `campaign-atlas:${userId}:${campaignId}`

function readAll(key: string): Record<string, AtlasView> {
    try {
        const saved: unknown = JSON.parse(sessionStorage.getItem(key) ?? "{}")
        return saved && typeof saved === "object" ? (saved as Record<string, AtlasView>) : {}
    } catch {
        return {}
    }
}

export function savedView(userId: string, campaignId: string, placeId: string): AtlasView | null {
    const view = readAll(keyOf(userId, campaignId))[placeId]
    return view && [view.zoom, view.center?.x, view.center?.y].every(Number.isFinite) && view.zoom > 0 ? view : null
}

export function saveView(userId: string, campaignId: string, placeId: string, view: AtlasView) {
    try {
        const key = keyOf(userId, campaignId)
        const { [placeId]: _, ...others } = readAll(key)
        // O mais recente fica no fim: os mais antigos saem primeiro.
        sessionStorage.setItem(key, JSON.stringify(Object.fromEntries([...Object.entries(others), [placeId, view] as const].slice(-LIMIT))))
    } catch {
        // Sem espaço ou sem permissão: a vista só não é lembrada.
    }
}

/** O ponto continua dentro da imagem, mesmo se ela mudou de medidas. */
export const clampCenter = ({ x, y }: AtlasPoint, { width, height }: Dimensions): AtlasPoint => ({ x: Math.min(width, Math.max(0, x)), y: Math.min(height, Math.max(0, y)) })

/** A partir daqui o mapa oferece entrar no lugar que está no meio da tela, ou voltar ao mapa de fora. Nunca troca sozinho. */
export const ZOOM_ENTER = 3
export const ZOOM_LEAVE = 0.7
