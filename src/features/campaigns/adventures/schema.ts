import { z } from "zod"
import { DIFFICULTIES } from "../encounters/constants"
import { campaignDefaultsSchema, campaignFormatSchema } from "../format/schema"
import { COPY_LIMITS as L, COPY_VERSIONS } from "./constants"

const objectId = z.string().regex(/^[a-f0-9]{24}$/i, "Identificador inválido.").toLowerCase()
const name = z.string().trim().min(1, "Dê um nome.").max(L.name, `Use até ${L.name} caracteres.`)
const ids = z.array(objectId).max(L.picks).default([])

/** Grupo que o mestre espera, enquanto não há fichas de jogadores. */
export const expectedPartySchema = z.strictObject({
    size: z.number().int().min(1).max(L.party),
    level: z.number().int().min(1).max(20),
    difficulty: z.enum(DIFFICULTIES),
})
export type ExpectedParty = z.infer<typeof expectedPartySchema>

/** `all` leva a preparação inteira; sem ele, vale só o que foi escolhido, e capítulos e sessões trazem o que têm dentro. */
export const copySelectionSchema = z.strictObject({
    all: z.boolean(),
    nodes: z.array(z.uuid()).max(L.picks).default([]),
    entries: ids,
    scenes: ids,
    maps: ids,
    materials: z.array(z.uuid()).max(L.picks).default([]),
    /** Escolhidos pelo conjunto que o mestre decidiu deixar de fora: as citações viram texto. */
    without: z.array(z.string().max(40)).max(L.picks).default([]),
})
export const hasPicks = ({ all, nodes, entries, scenes, maps, materials }: z.infer<typeof copySelectionSchema>) => all || [nodes, entries, scenes, maps, materials].some((rows) => rows.length > 0)
export type CopySelection = z.infer<typeof copySelectionSchema>

export const copyTargetSchema = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("adventure"), name }),
    z.strictObject({ kind: z.literal("campaign"), name, party: expectedPartySchema.nullable().default(null), format: campaignFormatSchema.optional(), defaults: campaignDefaultsSchema.optional() }),
    z.strictObject({ kind: z.literal("existing"), campaignId: objectId }),
])
export type CopyTarget = z.infer<typeof copyTargetSchema>

export const copyRequestSchema = z.strictObject({
    sourceId: objectId,
    version: z.enum(COPY_VERSIONS),
    selection: copySelectionSchema.refine(hasPicks, "Escolha o que levar."),
    target: copyTargetSchema,
    /** Entradas em que o mestre preferiu o texto de agora, e não o de antes do jogo. */
    current: ids,
})
export type CopyRequest = z.infer<typeof copyRequestSchema>
