import { nameKey } from "../journal/aliases"
import { SHEET_KINDS, type SheetKind } from "./constants"

/**
 * O que os materiais citam pelo nome e a proposta não usou (DND-161). Quem conta é o texto que ficou: a IA dizer que incorporou alguém
 * não basta. Módulo puro.
 */

export interface Entity {
    kind: SheetKind
    name: string
    /** Fatos que falam dele. */
    codes: ReadonlySet<string>
}
/** Texto de uma ficha ou de um marco: os trechos com os fatos que citam e o que não tem citação (etapas e recompensa). */
export interface Placed {
    id: string
    names: readonly string[]
    /** Só fichas respondem pelo próprio nome. */
    sheet: boolean
    cited: readonly { codes: readonly string[]; text: string }[]
    loose: string
}

/** Artigo na frente não faz outro nome. */
export const entityKey = (name: string) => nameKey(name).replace(/^(?:os?|as?|the) (?=\S)/, "")
/** Trecho que cita mais fatos do que isto é resumo: só conta para quem ele cita pelo nome. */
const PRECISE = 8

/** Todo fato com nome próprio de quem pode ter ficha, junto com quem a IA mandou incorporar. */
export function entitiesOf(facts: readonly { code: string; kind: string; name: string }[], minors: readonly { kind: SheetKind; name: string; facts: readonly string[] }[]): Entity[] {
    const out = new Map<string, { kind: SheetKind; name: string; codes: Set<string> }>()
    const add = (kind: SheetKind, name: string, codes: readonly string[]) => {
        const key = entityKey(name)
        if (!key) return
        const found = out.get(key) ?? { kind, name, codes: new Set<string>() }
        for (const code of codes) found.codes.add(code)
        out.set(key, found)
    }
    for (const fact of facts) if (fact.name && (SHEET_KINDS as readonly string[]).includes(fact.kind)) add(fact.kind as SheetKind, fact.name, [fact.code])
    for (const minor of minors) add(minor.kind, minor.name, minor.facts)
    return [...out.values()]
}

export interface Coverage {
    missing: Entity[]
    /** Quem ficou dentro de cada ficha ou marco, sem ficha própria. */
    holds: Map<string, string[]>
}

/** `settled`: nomes que o mestre já decidiu ou que continuam na proposta de qualquer jeito. */
export function coverageOf(entities: readonly Entity[], placed: readonly Placed[], settled: ReadonlySet<string>): Coverage {
    const own = new Set(placed.flatMap((row) => (row.sheet ? row.names.map(entityKey) : [])))
    const texts = placed.map((row) => ({ id: row.id, loose: nameKey(row.loose), cited: row.cited.map((cite) => ({ codes: cite.codes, text: nameKey(cite.text) })) }))
    const holds = new Map<string, string[]>()
    const missing = entities.filter((entity) => {
        const key = entityKey(entity.name)
        if (own.has(key) || settled.has(key)) return false
        const holders = texts.filter((row) => row.cited.some((cite) => cite.codes.some((code) => entity.codes.has(code)) && (cite.codes.length <= PRECISE || cite.text.includes(key))) || (key.length > 3 && row.loose.includes(key)))
        for (const { id } of holders) holds.set(id, [...(holds.get(id) ?? []), entity.name])
        return holders.length === 0
    })
    return { missing, holds }
}
