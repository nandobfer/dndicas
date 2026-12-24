import { z } from "zod"
import { objectId } from "../scenes/schema"
import { CANDIDATE_SOURCES, EXPOSURES, FINDING_KINDS, PLACE_KINDS, PLACE_LIMITS as L } from "./constants"

/** Frações da imagem inteira já girada: valem em qualquer resolução. */
const part = z.number().min(0).max(1)
export const rectSchema = z
    .strictObject({ x: part, y: part, w: part, h: part })
    .refine((r) => r.w > 0 && r.h > 0 && r.x + r.w <= 1.000001 && r.y + r.h <= 1.000001, "A área passa da borda da imagem.")
export type Rect = z.infer<typeof rectSchema>
export const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 }

export const COVER_MODES = ["fill", "blur"] as const
export const coverSchema = z.strictObject({ area: rectSchema, mode: z.enum(COVER_MODES) })
export type Cover = z.infer<typeof coverSchema>

export const ROTATIONS = [0, 90, 180, 270] as const
export const imageEditSchema = z.strictObject({
    rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
    area: rectSchema,
    covers: z.array(coverSchema).max(L.covers),
})
export type ImageEdit = z.infer<typeof imageEditSchema>
export const NO_EDIT: ImageEdit = { rotation: 0, area: FULL, covers: [] }

const page = z.int().min(1).max(100000)
/** De onde a imagem sai. O mapa e o material apontam para uma versão, que não muda. */
export const sourceSchema = z.discriminatedUnion("source", [
    z.strictObject({ source: z.literal(CANDIDATE_SOURCES[0]), id: objectId, versionId: objectId }),
    z.strictObject({ source: z.literal(CANDIDATE_SOURCES[1]), id: z.uuid(), version: page, page }),
    z.strictObject({ source: z.literal(CANDIDATE_SOURCES[2]), id: objectId }),
])
export type PlaceSource = z.infer<typeof sourceSchema>

/** `area`: na imagem original, sem giro nem recorte. */
export const findingSchema = z.strictObject({ kind: z.enum(FINDING_KINDS), text: z.string().trim().max(200), area: rectSchema.nullable() })
export type Finding = z.infer<typeof findingSchema>

const scenes = z
    .array(z.uuid())
    .min(1)
    .max(L.batch)
    .refine((ids) => new Set(ids).size === ids.length, "A mesma cena aparece duas vezes.")
export const estimateSchema = z.strictObject({ scenes })
/** `limitUsd` nulo: só a busca, sem nenhuma chamada paga. */
export const startSchema = z.strictObject({ sessionId: z.uuid(), scenes, limitUsd: z.number().positive().max(L.maxUsd).nullable() })
export type PlaceStartInput = z.infer<typeof startSchema>

const name = z.string().trim().min(1).max(120)
/** Escolha da origem com o recorte. `kind: none` encerra a preparação sem nenhum recurso. */
export const chooseSchema = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal(PLACE_KINDS[3]) }),
    z.strictObject({ kind: z.enum(["map", "ambience", "both"]), source: sourceSchema, edit: imageEditSchema, name }),
])
export type ChooseInput = z.infer<typeof chooseSchema>

export const reviewSchema = z.strictObject({ exposure: z.enum(EXPOSURES), findings: z.array(findingSchema).max(L.findings) })
export type ReviewInput = z.infer<typeof reviewSchema>
export const inspectSchema = z.strictObject({ limitUsd: z.number().positive().max(L.maxUsd), source: sourceSchema })
export type InspectInput = z.infer<typeof inspectSchema>
export const exposureSchema = z.strictObject({ target: z.enum(["map", "image"]), id: objectId, versionId: objectId.optional(), exposure: z.enum(EXPOSURES).nullable() })
export type ExposureInput = z.infer<typeof exposureSchema>
/** Corrige a imagem de um mapa que já existe. `scenes`: cenas privadas que passam a usar a versão nova. */
export const correctSchema = z.strictObject({
    versionId: objectId,
    edit: imageEditSchema,
    exposure: z.enum(EXPOSURES).nullable(),
    scenes: z.array(objectId).max(50),
    /** Uma das cenas está na mesa e a imagem nova fica “Só mestre”: o mestre confirmou que o grupo a verá (DND-159). */
    confirmed: z.boolean().default(false),
})
export type CorrectInput = z.infer<typeof correctSchema>
/** `seen`: o que o roteiro ligava quando o mestre pediu. Uma confirmação de troca só vale para aquela cena. */
export const linkSchema = z.strictObject({ name, replace: z.boolean().default(false), seen: z.strictObject({ sceneId: z.string().max(100).nullable(), planRevision: z.int().min(0) }),
    /** A cena está na mesa e o mapa novo é “Só mestre”: o mestre confirmou que o grupo o verá (DND-159). */
    confirmed: z.boolean().default(false),
})
export type LinkInput = z.infer<typeof linkSchema>
/** A cena vista por um jogador, pelo personagem dele ou por um ponto que não é gravado. */
export const previewSchema = z.union([
    z.strictObject({ memberId: objectId }),
    z.strictObject({ x: z.coerce.number().min(0).max(100000), y: z.coerce.number().min(0).max(100000) }),
])
export type PreviewInput = z.infer<typeof previewSchema>
