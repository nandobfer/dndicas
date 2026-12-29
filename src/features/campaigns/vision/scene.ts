import { overlaps, spatialIndex } from "../barriers/collision"
import type { Segment } from "../barriers/schema"
import type { Drawing } from "../drawings/schema"
import type { Point } from "../maps/geometry"
import type { View } from "../tokens/schema"
import { ray } from "./geometry"
import { normal, type Ambient, type Light, type Sight, type Vision } from "./schema"

/** Parede ou porta fechada, só com as coordenadas: `[ax, ay, bx, by]`. Não informa quais são portas secretas. */
export type Wall = [number, number, number, number]
export type Eye = Pick<Sight, "range" | "dark" | "angle" | "direction">
export type Lamp = Omit<Light, "enabled">
/** O que ilumina ou enxerga pelo jogador. `key` é opaco; `id` só acompanha os tokens que ele já vê. */
export type SceneSource = {
    key: string
    id?: string
    /** Membro visível do grupo que conduz uma fonte oculta, e a distância dela até ele. */
    lead?: { id: string; offset: Point }
    position: Point
    rotation: number
    light?: Lamp
    sight?: Eye
}
/** Nova posição, durante um arraste, de uma fonte que o jogador não acompanha como token. */
export type SourceMove = { key: string; position: Point }
/** Token que entrou na visão durante um arraste. `lead`: ele acompanha um token do gesto do próprio jogador. */
export type Revealed = View & Pick<SceneSource, "lead">
/** O que só aparece enquanto houver um arraste em curso. Nada disto foi gravado. */
export type Glimpse = { items: Revealed[]; drawings: Drawing[] }
export type SceneView = { ambient: Pick<Ambient, "level" | "color" | "intensity">; sources: SceneSource[] }

type Emitter = { id: string; groupId?: string; position: Point; rotation: number; missing?: boolean; light?: Light; sight?: Sight }

export const encodeWalls = (segments: Segment[]) => segments.map(({ a, b }): Wall => [a.x, a.y, b.x, b.y])
export const decodeWalls = (walls: Wall[]) => walls.map(([ax, ay, bx, by]): Segment => ({ a: { x: ax, y: ay }, b: { x: bx, y: by } }))
/** Tudo o que impede a passagem do jogador. */
export const solidWalls = ({ walls = [], voids = [] }: Pick<Vision, "walls" | "voids">) => (voids.length ? [...walls, ...voids] : walls)
/** Informa se a linha reta entre dois pontos encosta em alguma parede. */
export const wallTest = (walls: Wall[]) => segmentTest(spatialIndex(decodeWalls(walls)))
export function segmentTest(tree: ReturnType<typeof spatialIndex>) {
    return (a: Point, b: Point) => {
        const dx = b.x - a.x,
            dy = b.y - a.y,
            distance = Math.hypot(dx, dy)
        if (!distance) return false
        const bounds = { left: Math.min(a.x, b.x), right: Math.max(a.x, b.x), top: Math.min(a.y, b.y), bottom: Math.max(a.y, b.y) }
        return overlaps(tree, bounds, (s) => ray(a, dx / distance, dy / distance, s) <= distance)
    }
}

/** Luz acesa do token. Fonte apagada, sem intensidade ou de ficha ausente não existe para o jogador. */
export const litLamp = (t: Pick<Emitter, "light" | "missing">) => (t.light?.enabled && t.light.intensity && !t.missing ? t.light : undefined)

/** Cena de um destinatário: todas as luzes acesas, porque o observador pode chegar a qualquer uma, e os olhos dele. */
export function sceneView(
    items: Emitter[],
    { level, color, intensity }: Ambient,
    ids: ReadonlySet<string>,
    observes: (id: string) => boolean,
    keyOf: (id: string) => string,
): SceneView {
    const sources = items.flatMap((t): SceneSource[] => {
        const lit = litLamp(t),
            eye = observes(t.id) ? (t.sight ?? normal) : undefined
        if (!lit && !eye) return []
        const seen = ids.has(t.id),
            lead = seen || !t.groupId ? undefined : items.find((other) => other.groupId === t.groupId && ids.has(other.id))
        return [
            {
                key: keyOf(t.id),
                ...(seen ? { id: t.id } : {}),
                ...(lead ? { lead: { id: lead.id, offset: { x: t.position.x - lead.position.x, y: t.position.y - lead.position.y } } } : {}),
                position: t.position,
                rotation: t.rotation,
                ...(lit
                    ? { light: { bright: lit.bright, dim: lit.dim, color: lit.color, intensity: lit.intensity, direction: lit.direction, angle: lit.angle } }
                    : {}),
                ...(eye ? { sight: { range: eye.range, dark: eye.dark, angle: eye.angle, direction: eye.direction } } : {}),
            },
        ]
    })
    // Ordem fixa: a leitura do banco não pode provocar reenvio.
    sources.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    return { ambient: { level, color, intensity }, sources }
}

type Parts = Pick<Vision, "scene" | "walls" | "voids">
/** Só os campos que mudaram desde o último envio. */
export function sceneDelta(before: Parts | undefined, next: Parts): Parts {
    const changed = (key: keyof Parts) => !before?.[key] || JSON.stringify(before[key]) !== JSON.stringify(next[key])
    return { scene: changed("scene") ? next.scene : undefined, walls: changed("walls") ? next.walls : undefined, voids: changed("voids") ? next.voids : undefined }
}
/** Campo ausente no lote é campo sem mudança: conserva o objeto anterior. */
export function mergeScene(before: Parts | undefined, next: Parts | undefined): Parts {
    return { scene: next?.scene ?? before?.scene, walls: next?.walls ?? before?.walls, voids: next?.voids ?? before?.voids }
}
