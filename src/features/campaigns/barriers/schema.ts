import { z } from "zod"
import { ambient, visionCommand } from "../vision/schema"
import { point } from "../tokens/schema"
import { objectId } from "../scenes/schema"
import type { Point } from "../maps/geometry"

const id = z.uuid(),
    revision = z.int().nonnegative()
const vertex = point.extend({ id, revision })
/**
 * `void`: beirada de um vazio. `seeThrough`: parede invisível, como o contorno de um telhado (DND-162). As duas impedem a passagem sem
 * tapar a visão nem a luz. Sem nenhuma, a parede é comum.
 */
const wall = z
    .strictObject({ id, a: id, b: id, revision, void: z.literal(true).optional(), seeThrough: z.literal(true).optional() })
    .refine((w) => !(w.void && w.seeThrough))
const door = z.strictObject({
    id,
    wall: id,
    start: z.number().min(0),
    end: z.number().max(1),
    open: z.boolean(),
    locked: z.boolean(),
    secret: z.boolean(),
    revision,
})
export const graph = z.strictObject({
    ambient: ambient.optional(),
    vertices: z.array(vertex).max(2000),
    walls: z.array(wall).max(2000),
    doors: z.array(door).max(500),
    enabled: z.boolean(),
})
export type Graph = z.infer<typeof graph>
export type Door = z.infer<typeof door>
export type Wall = z.infer<typeof wall>
export type Segment = { a: Point; b: Point }
export type Portal = Segment &
    Pick<Door, "id" | "revision" | "open" | "locked"> & {
        /**
         * Só no quadro do jogador: tokens dele que alcançam a porta sem outra parede no caminho, calculados no
         * servidor com `canReachDoor` (DND-119). Ausente quando a projeção não traz os tokens.
         */
        reach?: string[]
    }
export type Projection = {
    stamp: string
    enabled: boolean
    doors: Portal[]
    graph?: Graph
    undo?: string
    redo?: string
    conflict?: boolean
    pendingMap?: boolean
    /** Só na preparação do mestre: a versão do mapa tem geometria salva pelo battlemap ainda não contida no rascunho. */
    battlemap?: boolean
    /** Só na mesa do mestre: a cena ativa tem preparação privada não publicada. */
    pending?: boolean
    /** Só na preparação do mestre com rascunho: o que o descarte perde, restaura e mantém (DND-117). */
    discard?: DiscardSummary
}
export type DiscardSummary = {
    /** Paredes e portas do rascunho que diferem da versão publicada e serão perdidas. */
    walls: number
    doors: number
    /** O que continua publicado na mesa depois do descarte. */
    published: { walls: number; doors: number }
    /** Entradas do histórico privado de desfazer/refazer que deixam de existir. */
    history: number
    /** Troca de mapa pendente: o mapa atual da cena e o que volta. */
    map?: { from: string; to: string }
    /** Configurações de iluminação e de interação que diferem da publicação e voltam ao valor publicado. */
    settings?: { label: string; from: string; to: string }[]
}
export const emptyGraph = (): Graph => ({ vertices: [], walls: [], doors: [], enabled: false })
export const barrierCommand = z.discriminatedUnion("action", [
    z.strictObject({
        action: z.literal("replace"),
        stamp: z.string().max(50),
        graph,
        /** Token selecionado por quem age. Só indica a autoria registrada na auditoria; o nome sai do servidor. */
        as: objectId.optional(),
    }),
    z.strictObject({
        action: z.literal("operate"),
        stamp: z.string().max(50),
        door: id,
        revision,
        token: z.strictObject({ id: objectId, revision }),
        open: z.boolean(),
    }),
])
export type BarrierCommand = z.infer<typeof barrierCommand>
export const draftCommand = z.union([
    visionCommand,
    barrierCommand,
    z.strictObject({ action: z.enum(["undo", "redo", "discard"]), stamp: z.string().max(50), operation: id.optional() }),
    z.strictObject({ action: z.literal("battlemap"), stamp: z.string().max(50) }),
])
export type DraftCommand = z.infer<typeof draftCommand>
