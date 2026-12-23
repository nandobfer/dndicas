import { useSyncExternalStore } from "react"
import type { Point } from "../maps/geometry"
import { AREA_COLORS, AREA_LABELS } from "./constants"
import type { Area } from "./schema"

/** Áreas do encontro sobre o mapa. São do mestre: ficam só no navegador dele e nunca vão para a sala. */
export function drawAreas(ctx: CanvasRenderingContext2D, zoom: number, areas: readonly Pick<Area, "kind" | "name" | "at" | "width" | "height">[]) {
    ctx.save()
    ctx.font = `600 ${12 / zoom}px sans-serif`
    ctx.textAlign = "left"
    for (const { kind, name, at, width, height } of areas) {
        ctx.fillStyle = `${AREA_COLORS[kind]}33`
        ctx.strokeStyle = AREA_COLORS[kind]
        ctx.lineWidth = 2 / zoom
        ctx.setLineDash([8 / zoom, 5 / zoom])
        ctx.fillRect(at.x, at.y, width, height)
        ctx.strokeRect(at.x, at.y, width, height)
        ctx.fillStyle = "#fff"
        ctx.fillText(name || AREA_LABELS[kind], at.x + 5 / zoom, at.y + 15 / zoom)
    }
    ctx.restore()
}

/** O retângulo entre dois cantos, dentro do mapa. */
export function areaBetween(a: Point, b: Point, map: { width: number; height: number }) {
    const fit = (value: number, max: number) => Math.min(max, Math.max(0, value))
    const x = [fit(a.x, map.width), fit(b.x, map.width)].sort((m, n) => m - n),
        y = [fit(a.y, map.height), fit(b.y, map.height)].sort((m, n) => m - n)
    return { at: { x: x[0]!, y: y[0]! }, width: x[1]! - x[0]!, height: y[1]! - y[0]! }
}

export interface ShownAreas {
    campaignId: string
    blockId: string
    sceneId: string
    areas: readonly Area[]
}
let shown: ShownAreas | null = null
const listeners = new Set<() => void>()
/** O Escudo pede e o mapa da mesa desenha; nulo esconde. */
export function showAreas(next: ShownAreas | null) {
    if (shown === next) return
    shown = next
    listeners.forEach((notify) => notify())
}
const subscribe = (notify: () => void) => {
    listeners.add(notify)
    return () => void listeners.delete(notify)
}
export const useShownAreas = () => useSyncExternalStore(subscribe, () => shown, () => null)
