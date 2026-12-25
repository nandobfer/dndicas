import { z } from "zod"
import { setWallKind, wallKind, wallsOf, type WallKind } from "./geometry"
import { contoursOf } from "./graph"
import type { Graph, Segment } from "./schema"

/**
 * Revisão das paredes por IA (DND-162). A IA só aponta trechos que já existem e o tipo que eles deveriam ter: nada aqui cria, move ou
 * apaga geometria. Beirada de vazio fica fora.
 */

/** O que a IA analisou (geometria, planta ou roteiro) mudou: a proposta não se aplica mais. */
export const WALL_REVIEW_STALE = "WALL_REVIEW_STALE"
export const WALL_REVIEW_FAILURES = {
    unavailable: "A revisão está desligada ou sem conexão. Peça a quem administra o Dndicas para ver a etapa Detecção e conferência em Integrações › Agentes › Battlemaps.",
    limit: "O provedor de IA recusou por limite de uso. Tente mais tarde ou troque o tipo das paredes à mão.",
    answer: "A IA não devolveu uma resposta válida. Tente de novo ou troque o tipo das paredes à mão.",
    changed: "As paredes, o mapa ou a descrição do lugar mudaram antes do envio. Nada foi cobrado. Peça a revisão de novo.",
    interrupted: "A revisão foi interrompida depois de enviada e pode ter sido cobrada. Peça de novo só se quiser pagar outra chamada.",
    lost: "A revisão foi interrompida antes de ser enviada. Tente de novo.",
    stopped: "A revisão foi parada depois de enviada e pode ter sido cobrada.",
    access: "O acesso à campanha ou à cena mudou durante a revisão.",
    failed: "Não foi possível revisar as paredes. A chamada pode ter sido cobrada. Tente de novo.",
} as const
export type WallReviewFailure = keyof typeof WALL_REVIEW_FAILURES

/** Por que um trecho vem desmarcado, para o mestre conferir. */
export const WALL_CHECKS = {
    doubt: "A IA não tem certeza",
    door: "Há uma porta neste trecho",
    room: "A planta tem um cômodo ao lado",
} as const
export type WallCheck = keyof typeof WALL_CHECKS

export type EditableKind = Exclude<WallKind, "edge">
export const KIND_LABELS: Record<WallKind, string> = { solid: "Comum", clear: "Invisível", edge: "Beirada de vazio" }

export type WallGroup = { name: string; reason: string; to: EditableKind; walls: { id: string; check?: WallCheck }[] }
export interface WallReviewDto {
    sceneId: string
    /** Por que não dá para pedir a revisão agora. */
    blocked: string | null
    /** A análise em andamento: parar vale só para ela. */
    running: string | null
    failure: string | null
    /** `stale`: as paredes, as portas, o mapa, a planta ou o roteiro mudaram desde a análise. `onTable`: aplicar aparece para o grupo na hora. */
    proposal: { id: string; groups: WallGroup[]; stale: boolean; onTable: boolean } | null
}

export const applySchema = z.strictObject({ review: z.uuid(), walls: z.array(z.uuid()).min(1).max(2000), onTable: z.boolean() })
export const dismissSchema = z.strictObject({ review: z.uuid() })
export type ApplyWalls = z.infer<typeof applySchema>

export type NamedWall = { label: string; id: string; line: Segment; kind: EditableKind; door: boolean }
export type NamedContour = { label: string; walls: NamedWall[] }
/** Contornos com o nome que a IA usa: `c3` é o contorno inteiro e `c3-2`, o segundo trecho dele. */
export function nameContours(g: Graph): NamedContour[] {
    const lines = wallsOf(g),
        kinds = new Map(g.walls.map((w) => [w.id, wallKind(w)])),
        doors = new Set(g.doors.map((d) => d.wall))
    return contoursOf(g)
        .filter(([first]) => kinds.get(first!) !== "edge")
        .map((ids, i) => ({
            label: `c${i + 1}`,
            walls: ids.map((id, n) => ({ label: `c${i + 1}-${n + 1}`, id, line: lines.get(id)!, kind: kinds.get(id) as EditableKind, door: doors.has(id) })),
        }))
}

const change = z.object({
    walls: z.array(z.string().max(20)).max(2000),
    to: z.enum(["invisible", "common"]),
    building: z.string().trim().max(200).catch(""),
    reason: z.string().trim().max(1000).catch(""),
    sure: z.boolean().catch(false),
})
/**
 * O que a IA respondeu, já sem trecho desconhecido, repetido ou que tem o tipo proposto. `null` quando a resposta não tem o formato pedido.
 * `beside`: a planta tem um cômodo em que se entra ao lado do trecho.
 */
export function readReview(answer: unknown, contours: NamedContour[], beside: (line: Segment) => boolean = () => false): WallGroup[] | null {
    const list = z.object({ changes: z.array(z.unknown()).max(500) }).safeParse(answer).data?.changes
    if (!list) return null
    const rows = list.flatMap((row) => change.safeParse(row).data ?? [])
    if (list.length && !rows.length) return null
    const named = new Map<string, NamedWall[]>()
    for (const { label, walls } of contours) {
        named.set(label, walls)
        for (const wall of walls) named.set(wall.label, [wall])
    }
    const used = new Set<string>()
    return rows.flatMap(({ walls, to: wanted, building, reason, sure }) => {
        const to = wanted === "invisible" ? "clear" : "solid"
        const found = walls
            .flatMap((label) => named.get(label.trim().toLowerCase()) ?? [])
            .filter(({ id, kind }) => kind !== to && !used.has(id) && !!used.add(id))
            .map(({ id, door, line }) => {
                const check: WallCheck | undefined = !sure ? "doubt" : door ? "door" : to === "clear" && beside(line) ? "room" : undefined
                return { id, ...(check ? { check } : {}) }
            })
        return found.length ? [{ name: building.slice(0, 80) || "Construção", reason: reason.slice(0, 300), to, walls: found }] : []
    })
}

/** O grafo com o tipo novo nos trechos aceitos. Posições, portas e o resto ficam como estão. */
export function retype(g: Graph, kinds: ReadonlyMap<string, EditableKind>): Graph {
    const next = structuredClone(g)
    for (const w of next.walls) {
        const kind = kinds.get(w.id)
        if (kind && !w.void) setWallKind(w, kind)
    }
    return next
}

/**
 * O que a análise viu: mapa, pontos, paredes com o tipo e a posição das portas. Abrir, trancar ou esconder uma porta e mudar a luz não
 * entram, porque não mudam o que a IA avaliou.
 */
export function geometryText(mapVersionId: string, g: Graph): string {
    const sorted = (rows: (string | number)[][]) => rows.sort((a, b) => (a[0]! < b[0]! ? -1 : 1))
    return JSON.stringify([
        mapVersionId,
        sorted(g.vertices.map((v) => [v.id, v.x, v.y])),
        sorted(g.walls.map((w) => [w.id, w.a, w.b, wallKind(w)])),
        sorted(g.doors.map((d) => [d.id, d.wall, d.start, d.end])),
    ])
}
