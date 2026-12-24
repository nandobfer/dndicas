import { z } from "zod"
import { environment, type Environment } from "../battlemaps/environment"
import { BLANK_SETUP, setup } from "../battlemaps/schema"

/** Descrição espacial do lugar de uma cena (DND-154): o que a planta e a arte do Battlemaps usam. Só o mestre lê. */
export const DESCRIPTION_LIMITS = { text: 4000, outside: 10, outsideText: 120 } as const

const amount = z.number().min(0).max(1e6)
/** O pedido enquanto o mestre escreve: pode estar incompleto. Ao criar o mapa, vale o `setup`. */
export const placeRequest = z.strictObject({
    name: z.string().max(120),
    description: z.string().max(DESCRIPTION_LIMITS.text),
    style: z.string().max(800),
    environment,
    controlled: z.boolean().optional(),
    columns: amount,
    rows: amount,
    distance: amount,
    unit: setup.shape.unit,
})
export type PlaceRequest = z.infer<typeof placeRequest>

export type PlaceSize = Pick<PlaceRequest, "columns" | "rows">
export type PlaceScale = Pick<PlaceRequest, "distance" | "unit">
/** Colunas e linhas só dizem um tamanho junto da escala em que foram pensadas. */
export const suggestedSize = setup.pick({ columns: true, rows: true, distance: true, unit: true })
export type SuggestedSize = z.infer<typeof suggestedSize>
export interface PlaceSuggestion {
    description: string
    environment: Environment
    /** Citado na cena, mas fora deste lugar: o mestre confere se faz sentido. */
    outside: string[]
    /** `null`: a resposta veio sem um tamanho válido, ou é anterior ao DND-156. */
    size: SuggestedSize | null
}

export const DESCRIPTION_FAILURES = {
    unavailable: "A geração da descrição está desligada ou sem conexão. Escreva à mão ou peça a quem administra o Dndicas para ver a etapa Planta em Integrações › Agentes › Battlemaps.",
    limit: "O provedor de IA recusou por limite de uso. Tente mais tarde ou escreva a descrição à mão.",
    answer: "A IA não devolveu uma descrição válida. Tente de novo ou escreva à mão.",
    interrupted: "A geração foi interrompida depois de enviada e pode ter sido cobrada. Peça de novo só se quiser pagar outra chamada.",
    lost: "A geração foi interrompida antes de ser enviada. Tente de novo.",
    stopped: "A geração foi parada depois de enviada e pode ter sido cobrada.",
    access: "O acesso à campanha ou a cena mudou durante a geração.",
    failed: "Não foi possível gerar a descrição. Tente de novo ou escreva à mão.",
} as const
export type DescriptionFailure = keyof typeof DESCRIPTION_FAILURES

export interface PlaceDescriptionDto {
    sceneId: string
    /** Revisão do pedido; 0 antes do primeiro salvamento. */
    revision: number
    canEdit: boolean
    /** O que o roteiro conta, sem links, para consulta. */
    source: { title: string; summary: string }
    request: PlaceRequest
    suggestion: PlaceSuggestion | null
    /** As colunas e linhas salvas são do mestre: a IA nunca as troca sozinha. */
    manualSize: boolean
    /** A cena mudou depois da última descrição gerada. */
    changed: boolean
    generating: boolean
    /** Qual geração está em curso: parar vale só para ela. */
    generation: string | null
    failure: string | null
}

/** O texto atual foi escrito ou mudado pelo mestre? */
export const isManual = (description: string, suggestion: PlaceSuggestion | null) => !!description.trim() && description.trim() !== suggestion?.description

/** O tamanho do formulário em branco, que ninguém escolheu. */
export const BLANK_SIZE: PlaceSize = { columns: BLANK_SETUP.columns, rows: BLANK_SETUP.rows }
export const sameSize = (a: PlaceSize, b: PlaceSize) => a.columns === b.columns && a.rows === b.rows
export const sameScale = (a: PlaceScale, b: PlaceScale) => a.distance === b.distance && a.unit === b.unit
export const orientationOf = ({ columns, rows }: PlaceSize) => (columns === rows ? "square" : columns > rows ? "horizontal" : "vertical")

/** Tira links, marcação e identificadores, mantendo os parágrafos. */
export const plainText = (text: string) =>
    text
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/<[^>]*>/g, " ")
        .replace(/\bhttps?:\/\/\S+/gi, "")
        .replace(/\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{24})\b/gi, "")
        .replace(/^[ \t]*(?:#{1,6}|>)[ \t]+/gm, "")
        .replace(/\*\*|__|`/g, "")
        .replace(/[ \t]+/g, " ")
        .replace(/ *\n */g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim()

const answer = z.object({ environment, description: z.string(), outside: z.array(z.unknown()).catch([]).default([]), columns: z.unknown().optional(), rows: z.unknown().optional() })
/** `null` quando a resposta não serve. Um tamanho inválido não a descarta, porque ela já foi paga, e nunca é ajustado aqui. `scale`: a que a IA recebeu. */
export function readSuggestion(json: unknown, scale: PlaceScale): PlaceSuggestion | null {
    const read = answer.safeParse(json).data
    const description = read ? plainText(read.description).slice(0, DESCRIPTION_LIMITS.text).trim() : ""
    if (!read || !description) return null
    const outside = read.outside.flatMap((row) => (typeof row === "string" ? (plainText(row).replace(/\s+/g, " ").slice(0, DESCRIPTION_LIMITS.outsideText).trim() || []) : []))
    return { environment: read.environment, description, outside: [...new Set(outside)].slice(0, DESCRIPTION_LIMITS.outside), size: suggestedSize.safeParse({ columns: read.columns, rows: read.rows, ...scale }).data ?? null }
}
