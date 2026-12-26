import { z } from "zod"
import { DIFFICULTIES } from "../encounters/constants"
import { campaignDefaultsSchema, campaignFormatSchema } from "../format/schema"
import { COPY_LIMITS as L, COPY_VERSIONS, TEXT_USES } from "./constants"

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
    /** Personagens preparados. Ausente nas cópias de antes da DND-179. */
    pregens: z.array(objectId).max(L.picks).optional(),
    /** Escolhidos pelo conjunto que o mestre decidiu deixar de fora: as citações viram texto. */
    without: z.array(z.string().max(40)).max(L.picks).default([]),
})
export const hasPicks = ({ all, nodes, entries, scenes, maps, materials, pregens = [] }: z.infer<typeof copySelectionSchema>) => all || [nodes, entries, scenes, maps, materials, pregens].some((rows) => rows.length > 0)
export type CopySelection = z.infer<typeof copySelectionSchema>

export const copyTargetSchema = z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("adventure"), name }),
    z.strictObject({ kind: z.literal("campaign"), name, party: expectedPartySchema.nullable().default(null), format: campaignFormatSchema.optional(), defaults: campaignDefaultsSchema.optional() }),
    z.strictObject({ kind: z.literal("existing"), campaignId: objectId }),
])
export type CopyTarget = z.infer<typeof copyTargetSchema>

/** `key`: o lugar do texto. `print`: como ele estava quando o mestre o conferiu. */
const textDecision = z.strictObject({ key: z.string().min(1).max(400), print: z.string().max(40), use: z.enum(TEXT_USES) })

/** Arquivos ausentes, pelo `id` com que foram mostrados, sem os quais o mestre aceitou seguir. Outro que falte pede outro aceite. */
const accepted = z.array(z.string().max(40)).max(L.files)

export const copyRequestSchema = z
    .strictObject({
        sourceId: objectId,
        version: z.enum(COPY_VERSIONS),
        selection: copySelectionSchema.refine(hasPicks, "Escolha o que levar."),
        target: copyTargetSchema,
        /** Entradas em que o mestre preferiu o texto de agora, e não o de antes do jogo. */
        current: ids,
        /** "Jogar novamente com outro grupo" (DND-179). */
        replay: z.literal(true).optional(),
        /** Textos conferidos pelo mestre. O que falta aqui, ou mudou desde então, para a cópia antes de publicar. */
        review: z.array(textDecision).max(L.texts).optional(),
        accepted: accepted.optional(),
    })
    .refine(({ replay, target }) => !replay || target.kind === "campaign", "Jogar novamente cria uma campanha nova.")
export type TextDecision = z.infer<typeof textDecision>
export const copyRetrySchema = z.strictObject({ accepted: accepted.default([]), review: z.array(textDecision).max(L.texts).default([]) })
export type CopyRetry = z.infer<typeof copyRetrySchema>
export type CopyRequest = z.infer<typeof copyRequestSchema>
