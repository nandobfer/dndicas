import { locateQuote } from "../materials/text"
import type { StructureOrigin } from "./constants"
import { STRUCTURE_LIMITS as L } from "./constants"
import type { Segment, SourceRef } from "./types"

/**
 * Origem de cada trecho (DND-128). A IA diz o que cita, mas quem decide é o servidor: sem uma citação encontrada na fonte, o
 * trecho é sugestão. Módulo puro.
 */

/** Texto entregue à IA na leitura. Notas, ideia e regras da casa são do mestre; as duas últimas não têm material. */
export interface Passage {
    text: string
    master: boolean
    ref: { materialId: string; version: number; part: number; /** Onde o texto entregue começa dentro da parte. */ offset: number } | null
}

/** Fato que as próximas etapas podem citar pelo código. */
export interface SourceFact {
    origin: StructureOrigin
    sources: SourceRef[]
}

/** Confere a citação na passagem de onde ela diz ter saído. */
export function verifyQuote(passage: Passage | undefined, quote: string): SourceFact {
    const range = passage && locateQuote(passage.text, quote)
    if (!passage || !range) return { origin: "ai", sources: [] }
    const origin = passage.master ? "master" : "material"
    if (!passage.ref) return { origin, sources: [] }
    const { offset, ...place } = passage.ref
    return { origin, sources: [{ ...place, start: offset + range.start, end: offset + range.end, quote: passage.text.slice(range.start, range.end).replace(/\s+/g, " ").slice(0, L.quote) }] }
}

/** O texto da própria fonte em volta da citação: é com ele, e não com o resumo da IA, que o modo Fiel confere cada trecho. */
export function evidenceOf(passage: Passage, source: SourceRef | undefined): string {
    const start = (source?.start ?? 0) - (passage.ref?.offset ?? 0)
    return passage.text.slice(Math.max(0, start - L.evidence), (source?.end ?? 0) - (passage.ref?.offset ?? 0) + L.evidence).trim()
}

export const sourceKey = (ref: SourceRef) => `${ref.materialId}:${ref.version}:${ref.part}:${ref.start ?? ""}-${ref.end ?? ""}`
export const uniqueSources = (sources: readonly SourceRef[], max: number = L.refs) => [...new Map(sources.map((ref) => [sourceKey(ref), ref])).values()].slice(0, max)

/**
 * Trecho com a origem decidida pelos fatos que ele cita. `invented` é a própria IA dizendo que completou: vale sempre. Material
 * prevalece sobre o que é do mestre para que o selo leve à página citada. Que o fato diga mesmo aquilo só é conferido no modo Fiel.
 */
export function settleSegment(input: { text: string; cites: readonly string[]; invented?: boolean }, facts: ReadonlyMap<string, SourceFact>): Segment {
    const cited = input.invented ? [] : input.cites.flatMap((code) => facts.get(code.trim().toUpperCase()) ?? []).filter((fact) => fact.origin !== "ai")
    if (!cited.length) return { text: input.text, origin: "ai", sources: [] }
    return { text: input.text, origin: cited.some((fact) => fact.origin === "material") ? "material" : "master", sources: uniqueSources(cited.flatMap((fact) => fact.sources)) }
}

/** O que o mestre reescreve passa a ser dele; o link para a fonte continua, para ele poder conferir. */
export const editedSegment = (before: Segment | undefined, text: string): Segment => (before && before.text === text ? before : { text, origin: "master", sources: before?.sources ?? [] })
