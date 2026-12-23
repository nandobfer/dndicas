import { z } from "zod"
import { objectId } from "../scenes/schema"

export const PASSAGE_KINDS = ["stairs", "ladder", "elevator", "trapdoor", "portal", "other"] as const
export const PASSAGE_LABELS: Record<(typeof PASSAGE_KINDS)[number], string> = {
    stairs: "Escada",
    ladder: "Escada de mão",
    elevator: "Elevador",
    trapdoor: "Alçapão",
    portal: "Portal",
    other: "Passagem",
}
export const MODES = ["free", "request", "master"] as const
export const MODE_LABELS: Record<(typeof MODES)[number], string> = {
    free: "Livre",
    request: "Pedir ao mestre",
    master: "Só o mestre",
}
export const DIRECTIONS = ["both", "forward"] as const
export const DIRECTION_LABELS: Record<(typeof DIRECTIONS)[number], string> = { both: "Ida e volta", forward: "Só de ida" }
export const FLOOR_LIMIT = 20
export const PASSAGE_LIMIT = 100
/** Alcance da passagem, em células, a partir da borda do token. */
export const PASSAGE_REACH = 1.5

const name = z.string().trim().min(1).max(80)
const elevation = z.number().min(-10000).max(10000)
export const placeInput = z.strictObject({
    name,
    unit: z.enum(["m", "ft"]),
    floors: z
        .array(z.strictObject({ sceneId: objectId, name, elevation }))
        .min(1)
        .max(FLOOR_LIMIT)
        .refine((f) => new Set(f.map((i) => i.sceneId)).size === f.length, "Cada cena entra uma vez."),
})
export type PlaceInput = z.infer<typeof placeInput>
const coordinate = z.number().min(0).max(1e6)
const end = z.strictObject({ sceneId: objectId, x: coordinate, y: coordinate })
export const passageInput = z
    .strictObject({
        kind: z.enum(PASSAGE_KINDS),
        name,
        mode: z.enum(MODES),
        direction: z.enum(DIRECTIONS),
        locked: z.boolean(),
        secret: z.boolean(),
        a: end,
        b: end,
    })
    .refine((p) => p.a.sceneId !== p.b.sceneId, "A passagem liga dois andares diferentes.")
export type PassageInput = z.infer<typeof passageInput>
export type Passage = PassageInput & { id: string; revision: number }
export type Place = PlaceInput & {
    id: string
    revision: number
    passages: Passage[]
    /** Personagens com token em mais de um andar: a troca deles seria recusada na chegada. */
    repeated: string[]
}

/** Passagem no andar de quem a vê. Nunca traz o destino: só se ela sobe ou desce. */
export type PassageView = {
    id: string
    kind: PassageInput["kind"]
    name: string
    x: number
    y: number
    toward: "up" | "down" | "level"
    mode: PassageInput["mode"]
    locked: boolean
    secret?: boolean
    /** Tokens do destinatário que alcançam a passagem. */
    reach: string[]
}

const operation = z.uuid()
const ref = z.strictObject({ id: objectId, revision: z.int().positive() })
const tokens = z
    .array(ref)
    .min(1)
    .max(20)
    .refine((a) => new Set(a.map((t) => t.id)).size === a.length)
export const transitionInput = z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("cross"), operation, passage: objectId, tokens }),
    z.strictObject({ action: z.enum(["approve", "refuse", "cancel", "return"]), operation, target: operation }),
    z.strictObject({
        action: z.literal("transfer"),
        operation,
        to: objectId,
        tokens,
        /** Ponto de chegada; sem ele, o mesmo lugar do mapa. */
        position: z.strictObject({ x: coordinate, y: coordinate }).optional(),
    }),
])
export type TransitionInput = z.infer<typeof transitionInput>
export type TransitionResult = {
    operation: string
    status: "pending" | "done" | "refused" | "cancelled" | "returned"
    repeated?: boolean
    /** Andar em que quem pediu está depois da operação. */
    sceneId: string
}
export type TransitionView = {
    operation: string
    status: TransitionResult["status"]
    memberId: string
    tokens: string[]
    passage?: string
    /** Só o mestre recebe os andares. */
    from?: string
    to?: string
    createdAt: string
}
export type FloorInfo = { id: string; name: string; elevation: number }
/** Situação do participante: o andar atual, os que ele pode abrir e os pedidos dele (ou de todos, para o mestre). */
export type FloorState = {
    version: number
    unit: "m" | "ft"
    current: string
    floors: (FloorInfo & { members?: string[] })[]
    requests: TransitionView[]
    /** Últimas trocas, só para o mestre desfazer com "Trazer de volta". */
    recent?: TransitionView[]
}
export const elevationLabel = (value: number, unit: "m" | "ft") =>
    `${value > 0 ? "+" : value < 0 ? "−" : ""}${Math.abs(value).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} ${unit === "ft" ? "pés" : "m"}`
