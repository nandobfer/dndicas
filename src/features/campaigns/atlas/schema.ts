import { z } from "zod"
import { journalVisibilitySchema } from "../journal/schema"
import { objectId } from "../scenes/schema"
import { ATLAS_LEVELS, ATLAS_LIMITS as L, JOURNEY_KINDS, MARK_MIN_POINTS, MARK_SHAPES } from "./constants"

/** Coordenadas em pixels da imagem do lugar. */
const coordinate = z.number().min(0).max(100_000)
const point = z.strictObject({ x: coordinate, y: coordinate })
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const visibility = journalVisibilitySchema.superRefine((value, ctx) => {
    if (value.mode === "members" && !value.memberIds.length) ctx.addIssue({ code: "custom", path: ["memberIds"], message: "Escolha ao menos um destinatário." })
})
const masterOnly = { mode: "master" as const, memberIds: [] }
const level = z.enum(ATLAS_LEVELS).nullable()
const map = z.strictObject({ mapId: objectId, versionId: objectId })

/** Um lugar novo: um local que já está no diário, ou um que nasce com este nome. */
export const placeInputSchema = z
    .strictObject({
        entryId: objectId.optional(),
        title: z.string().trim().min(1).max(L.name).optional(),
        parentId: objectId.nullable().default(null),
        level: level.default(null),
        map: map.nullable().default(null),
        /** O ponto do lugar no mapa de quem o contém. */
        point: point.nullable().default(null),
    })
    .refine((value) => !!value.entryId !== !!value.title, "Escolha um local do diário ou dê um nome ao novo.")
    .refine((value) => !value.point || value.parentId, "O ponto precisa de um mapa.")

export const placeChangesSchema = z
    .strictObject({
        /** O nome é o da entrada do diário: mudar aqui muda lá. */
        title: z.string().trim().min(1).max(L.name),
        parentId: objectId.nullable(),
        /** Posição entre os irmãos; ausente: no fim. */
        index: z.int().min(0).max(L.places),
        level,
        /** `adjust`: o mestre conferiu e aceitou levar as marcas para a imagem nova, em proporção. */
        map: map.extend({ adjust: z.boolean().default(false) }).nullable(),
        /** Ao tirar a imagem: quantos traçados a confirmação disse que seriam apagados. */
        traces: z.int().min(0),
        playerVersionId: objectId.nullable(),
        visibility,
        /** Só para desligar cenas; ligar passa por `placeSceneSchema`. */
        sceneIds: z.array(objectId).max(L.scenes),
    })
    .partial()

/** O que a confirmação de “Tirar do atlas” disse que seria apagado. */
export const placeLossSchema = z.strictObject({ marks: z.int().min(0).default(0), traces: z.int().min(0).default(0) })

export const placeSceneSchema = z.union([z.strictObject({ sceneId: objectId }), z.strictObject({ name: z.string().trim().min(1).max(120), mapId: objectId, versionId: objectId })])

/** Alguém ligado ao lugar, com o papel dele: "Dono". Fica na entrada do local. */
export const placePersonSchema = z.strictObject({ entryId: objectId, label: z.string().trim().max(80).default("") })

const markFields = {
    entryId: objectId.nullable(),
    label: z.string().trim().max(L.label),
    points: z.array(point).min(1).max(L.points),
    color,
    visibility,
}
export const markInputSchema = z
    .strictObject({ shape: z.enum(MARK_SHAPES), ...markFields, entryId: markFields.entryId.default(null), label: markFields.label.default(""), visibility: visibility.default(masterOnly) })
    .refine((value) => value.points.length >= MARK_MIN_POINTS[value.shape], "O desenho ainda não tem pontos suficientes.")
    .refine((value) => (value.shape !== "point" && value.shape !== "label") || value.points.length === 1, "Este item usa um só ponto.")
    .refine((value) => value.entryId || value.label || value.shape === "path" || value.shape === "area", "Dê um nome ou escolha um registro.")
export const markChangesSchema = z.strictObject(markFields).partial()

/** `plan`: veio do roteiro, no itinerário que a IA propôs (DND-155). */
export const STOP_SOURCES = ["manual", "entry", "play", "plan"] as const
const stop = z.strictObject({
    id: z.uuid(),
    entryId: objectId,
    /** De onde a parada veio. A chave é a da sugestão, para que ela não volte a ser oferecida. */
    source: z.strictObject({ kind: z.enum(STOP_SOURCES), key: z.string().max(200) }).default({ kind: "manual", key: "" }),
})
const trace = z.strictObject({ nodeId: objectId, from: z.uuid(), to: z.uuid(), points: z.array(point).min(1).max(L.points) })
const journeyFields = {
    kind: z.enum(JOURNEY_KINDS),
    name: z.string().trim().min(1).max(L.name),
    color,
    visibility,
    stops: z.array(stop).max(L.stops),
    traces: z.array(trace).max(L.traces),
    dismissed: z.array(z.string().max(200)).max(L.dismissed),
}
export const journeyInputSchema = z.strictObject({ ...journeyFields, visibility: visibility.default(masterOnly), stops: journeyFields.stops.default([]), traces: journeyFields.traces.default([]), dismissed: journeyFields.dismissed.default([]) })
export const journeyChangesSchema = z.strictObject(journeyFields).partial()

export type AtlasPoint = z.infer<typeof point>
export type PlaceInput = z.infer<typeof placeInputSchema>
export type PlaceChanges = z.infer<typeof placeChangesSchema>
export type PlaceLoss = z.infer<typeof placeLossSchema>
export type PlaceSceneInput = z.infer<typeof placeSceneSchema>
export type PlacePerson = z.infer<typeof placePersonSchema>
export type MarkInput = z.infer<typeof markInputSchema>
export type MarkChanges = z.infer<typeof markChangesSchema>
export type JourneyStop = z.infer<typeof stop>
export type JourneyTrace = z.infer<typeof trace>
export type JourneyInput = z.infer<typeof journeyInputSchema>
export type JourneyChanges = z.infer<typeof journeyChangesSchema>
export type AtlasVisibility = z.infer<typeof visibility>
