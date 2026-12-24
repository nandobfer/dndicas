import { z } from "zod"
import { light, sight, type Vision } from "../vision/schema"
import { objectId } from "../scenes/schema"
export const layers = ["decoration", "objects", "creatures", "master"] as const
const coordinate = z.number().min(-1e8).max(1e8)
export const point = z.strictObject({ x: coordinate, y: coordinate })
const side = z.number().min(0.1).max(100)
export const framing = z.strictObject({
    offsetX: z.number().min(-5).max(5),
    offsetY: z.number().min(-5).max(5),
    scale: z.number().min(1).max(10),
})
const name = z.string().trim().min(1).max(120)
const props = z.strictObject({
    light: light.optional(),
    sight: sight.optional(),
    name,
    layer: z.enum(layers),
    hidden: z.boolean(),
    locked: z.boolean(),
    size: z.strictObject({ width: side, height: side }),
    rotation: z.number().min(-360).max(360),
    flipX: z.boolean(),
    circle: z.boolean(),
    ring: z.number().min(0).max(12),
    /** Altura em relação ao chão do andar, na unidade do mapa. Só exibição: não muda visão, colisão nem distância. */
    elevation: z.number().min(-1000).max(1000).optional(),
})
export const origin = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("character"), characterId: objectId, name }),
    z.strictObject({ kind: z.literal("npc"), npcId: objectId, name, sight: sight.optional() }),
    z.strictObject({ kind: z.literal("image"), assetId: objectId, name, framing: framing.optional() }),
    z.strictObject({ kind: z.literal("pseudo"), name, light: light.optional() }),
])
export type Origin = z.infer<typeof origin>
export type Shape = z.infer<typeof props> & {
    id: string
    position: z.infer<typeof point>
    order: number
    revision: number
    /** Grupo que se move junto; o jogador só o recebe quando vê dois ou mais membros. */
    groupId?: string
    framing: z.infer<typeof framing>
    kind: Origin["kind"]
}
export type Token = Shape & Origin
export type View = Shape & {
    self?: boolean
    responsible?: string
    color: string
    canMove: boolean
    canFrame: boolean
    image?: string
    missing?: boolean
    gif?: boolean
}
export type Board = {
    vision?: Vision
    barriers?: import("../barriers/schema").Projection
    sequence?: number
    items: View[]
    /** Passagens do andar que o destinatário conhece; ausente na mesa de uma cena só. */
    passages?: import("../floors/schema").PassageView[]
    revision: number
    version: number
    undo?: string
    redo?: string
    conflicts: string[]
}
const ref = z.strictObject({ id: objectId, revision: z.int().positive() })
/** Alvos aceitos num só comando. */
export const TARGET_LIMIT = 100
const targets = z
    .array(ref)
    .min(1)
    .max(TARGET_LIMIT)
    .refine((a) => new Set(a.map((t) => t.id)).size === a.length)
export const trajectory = { stamp: z.string().max(50).optional(), path: z.array(point).max(900).optional() }
export const move = z.strictObject({ action: z.literal("move"), targets, position: point, free: z.boolean(), ...trajectory })
/** Prévia de tamanho e ângulo durante o gesto das alças: só tempo real, nunca comando. */
export const transform = z.strictObject({
    action: z.literal("transform"),
    target: ref,
    position: point,
    size: props.shape.size,
    rotation: props.shape.rotation,
})
export type Transform = z.infer<typeof transform>
// A posição só entra na edição de um único alvo (alça de tamanho com o canto oposto parado).
const edit = z
    .strictObject({ action: z.literal("edit"), targets, patch: props.extend({ position: point }).partial() })
    .refine((c) => !c.patch.position || c.targets.length === 1)
/**
 * `selection` nunca expande grupos. `group` leva só os membros elegíveis em `targets` e, em `group`, o token que abriu
 * o menu e a composição inteira, com os que ficam de fora: excluir um deles não muda a revisão dos outros.
 */
const visibility = z
    .strictObject({
        action: z.literal("visibility"),
        scope: z.enum(["single", "selection", "group"]),
        hidden: z.boolean(),
        targets,
        group: z.strictObject({ from: ref, members: z.array(objectId).min(2).max(TARGET_LIMIT) }).optional(),
    })
    .refine((c) => (c.scope !== "single" || c.targets.length === 1) && (c.scope === "group") === !!c.group)
export const command = z.discriminatedUnion("action", [
    move,
    z.strictObject({ action: z.literal("create"), origin, position: point, free: z.boolean() }),
    /** Várias fichas de uma vez, juntas em volta de um ponto (DND-135). Só no rascunho da cena. */
    z.strictObject({
        action: z.literal("place"),
        position: point,
        items: z.array(z.strictObject({ npcId: objectId, name, side: z.number().min(0.1).max(100), hidden: z.boolean() })).min(1).max(100),
    }),
    edit,
    visibility,
    z.strictObject({ action: z.literal("replaceImage"), target: ref, assetId: objectId, framing: framing.optional() }),
    z.strictObject({ action: z.literal("frame"), target: ref, framing }),
    z.strictObject({ action: z.enum(["delete", "duplicate", "discard", "group", "ungroup"]), targets }),
    z.strictObject({ action: z.literal("order"), target: ref, direction: z.enum(["front", "back", "up", "down"]) }),
    z.strictObject({ action: z.enum(["undo", "redo"]), operation: z.uuid(), stamp: trajectory.stamp }),
])
export type Command = z.infer<typeof command>
export const initialFrame = { scale: 1, offsetX: 0, offsetY: 0 }
export const references = (items: Shape[]) => items.map(({ id, revision }) => ({ id, revision }))
export function newToken(origin: Origin, id: string, revision: number, position: Shape["position"], order: number): Token {
    const pseudo = origin.kind === "pseudo"
    return {
        ...origin,
        id,
        position,
        revision,
        order,
        layer: pseudo ? "master" : "creatures",
        hidden: pseudo,
        locked: false,
        rotation: 0,
        flipX: false,
        circle: origin.kind !== "image",
        ring: 3,
        size: { width: 1, height: 1 },
        framing: origin.kind === "image" && origin.framing ? origin.framing : initialFrame,
    }
}
