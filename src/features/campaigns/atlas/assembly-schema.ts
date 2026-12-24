import { z } from "zod"
import { objectId } from "../scenes/schema"
import type { PlaceFailure } from "../scene-prep/constants"
import { ATLAS_LEVELS } from "./constants"

/** Montagem do atlas pela IA (DND-155): o que ela lê, o que devolve e o que o mestre decide na revisão. */

export const ASSEMBLY_STAGES = ["places", "maps", "reading", "itinerary"] as const
export type AssemblyStage = (typeof ASSEMBLY_STAGES)[number]
export const ASSEMBLY_STAGE_LABELS: Record<AssemblyStage, string> = { places: "Organizando os lugares", maps: "Procurando os mapas dos materiais", reading: "Lendo os mapas", itinerary: "Montando o itinerário" }

export const ASSEMBLY_TRIGGERS = ["structure", "chapter", "session", "master"] as const
export type AssemblyTrigger = (typeof ASSEMBLY_TRIGGERS)[number]

export const ASSEMBLY_LIMITS = {
    /** Lugares, cenas e páginas por pedido de texto. */
    places: 25,
    scenes: 40,
    pages: 40,
    /** Mapas lidos sozinhos por montagem; os demais esperam o mestre continuar. */
    maps: 12,
    text: 1200,
    relations: 20,
    quote: 200,
    labels: 200,
    options: 6,
} as const

/** `inside`: este lugar fica dentro do outro; `contains`: o contrário. Só os dois dizem onde ele está: os demais são ligações. */
export const LINK_TYPES = ["inside", "contains", "path", "portal", "near", "unsure"] as const
export type LinkType = (typeof LINK_TYPES)[number]

const code = z.string().trim().max(12)
const short = (max: number) => z.string().trim().transform((value) => value.slice(0, max))
const level = z.enum(ATLAS_LEVELS).nullish().catch(null).transform((value) => value ?? null)
/** Um item fora do formato é descartado; a resposta sem nenhuma lista é inválida. */
const rows = <T extends z.ZodType>(item: T) => z.array(z.unknown()).transform((list) => list.flatMap((value) => { const read = item.safeParse(value); return read.success ? [read.data] : [] }))

export const placesAnswerSchema = z.object({
    places: rows(z.object({ code, level, number: short(12).nullish().transform((value) => value ?? ""), top: short(ASSEMBLY_LIMITS.quote).nullish().transform((value) => value ?? ""), links: rows(z.object({ to: code, type: z.enum(LINK_TYPES).catch("unsure"), quote: short(ASSEMBLY_LIMITS.quote) })).default([]) })),
    scenes: rows(z.object({ code, place: code.nullish().transform((value) => value ?? null), quote: short(ASSEMBLY_LIMITS.quote).nullish().transform((value) => value ?? "") })).default([]),
})
export const pagesAnswerSchema = z.object({
    pages: rows(z.object({ code, place: code.nullish().transform((value) => value ?? null), name: short(120).nullish().transform((value) => value ?? ""), level, sure: z.boolean().catch(false) })),
})

const n = z.number().min(-50).max(1050)
/** Fora da página não há ponto: ele não é levado para a borda. */
const inPage = z.number().min(0).max(1000)
const box = z.tuple([n, n, n, n])
export const readingAnswerSchema = z.object({
    map: box.nullish().catch(null),
    labels: rows(z.object({ text: short(120), area: box.nullish().catch(null), point: z.tuple([inPage, inPage]).nullish().catch(null), sure: z.boolean().catch(false) })),
})

/** `estimate`: a referência da estimativa que o mestre viu; nula quando não deu para calculá-la, e ele aceitou assim mesmo. */
export const startInputSchema = z.strictObject({ estimate: z.string().min(1).max(100).nullable() })

const point = z.strictObject({ x: z.number().min(0).max(100_000), y: z.number().min(0).max(100_000) })
/** Por que um mapa não foi lido, dito a quem está no atlas. */
export const READING_FAILURES: Partial<Record<PlaceFailure, string>> = {
    missing: "O material não está mais disponível.",
    "too-large": "A imagem passa do limite de tamanho.",
    unreadable: "Não foi possível abrir esta página.",
    storage: "O armazenamento não respondeu.",
    unavailable: "A leitura de mapas está desligada ou sem conexão.",
    interrupted: "A leitura foi interrompida depois de enviada e pode ter sido cobrada.",
    answer: "A IA não devolveu uma leitura válida.",
}
export const readingFailure = (code: PlaceFailure | undefined) => (code && READING_FAILURES[code]) || "Algo deu errado na leitura deste mapa."
/** Falhas de uma chamada que já saiu: outra tentativa é outra cobrança. */
export const PAID_FAILURES: readonly PlaceFailure[] = ["interrupted", "answer"]

/** `target`: a entrada escolhida (de quem contém, ou do lugar do mapa); nulo deixa o lugar no topo. */
export const reviewInputSchema = z.strictObject({ id: z.string().min(1).max(200), action: z.enum(["accept", "dismiss", "retry"]), target: objectId.nullable().optional(), point: point.optional() })
export type ReviewDecision = z.infer<typeof reviewInputSchema>
