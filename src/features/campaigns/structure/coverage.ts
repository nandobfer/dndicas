import { nameKey } from "../journal/aliases"
import { isSheet, SHEET_KINDS, type SheetKind, type StructureKind } from "./constants"
import type { Segment, StructureContent } from "./types"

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

/** Relação que liga a continuação de uma ficha grande à primeira página. */
export const CONTINUES = "continuação de"

/** Artigo na frente não faz outro nome. */
export const entityKey = (name: string) => nameKey(name).replace(/^(?:os?|as?|the) (?=\S)/, "")
/** O nome aparece como palavra inteira. Os dois já normalizados. */
function says(text: string, key: string): boolean {
    for (let at = text.indexOf(key); at >= 0; at = text.indexOf(key, at + 1)) if (![text[at - 1], text[at + key.length]].some((char) => char && /[\p{L}\p{N}]/u.test(char))) return true
    return false
}

/** O que um item diz agora. `codesOf`: os fatos por trás de cada trecho. */
export function placedOf({ id, kind, content }: { id: string; kind: StructureKind; content: StructureContent }, codesOf: (segment: Segment) => readonly string[]): Placed {
    const { title, aliases, segments, motivation, conditions, choices, consequences, steps, reward } = content
    // A continuação de uma ficha grande pode trazer só apelidos.
    const filled = segments.length > 0 || Boolean(motivation) || steps.length > 0 || content.relations.some((row) => row.label === CONTINUES)
    return {
        id,
        names: [title, ...aliases],
        sheet: isSheet(kind) && filled,
        cited: [...segments, ...(motivation ? [motivation] : []), ...conditions, ...choices, ...consequences].map((segment) => ({ codes: codesOf(segment), text: segment.text })),
        loose: [...steps, reward].join("\n"),
    }
}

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

/** Conta quem o trecho cita pelo nome e pelo fato: um código citado de passagem não prova nada. `settled`: nomes que o mestre já decidiu ou que continuam na proposta de qualquer jeito. */
export function coverageOf(entities: readonly Entity[], placed: readonly Placed[], settled: ReadonlySet<string>): Coverage {
    const own = new Set(placed.flatMap((row) => (row.sheet ? row.names.map(entityKey) : [])))
    const texts = placed.map((row) => ({ id: row.id, loose: nameKey(row.loose), cited: row.cited.map((cite) => ({ codes: cite.codes, text: nameKey(cite.text) })) }))
    const holds = new Map<string, string[]>()
    const missing = entities.filter((entity) => {
        const key = entityKey(entity.name)
        if (own.has(key) || settled.has(key)) return false
        const holders = texts.filter((row) => row.cited.some((cite) => cite.codes.some((code) => entity.codes.has(code)) && says(cite.text, key)) || (key.length > 3 && says(row.loose, key)))
        for (const { id } of holders) holds.set(id, [...(holds.get(id) ?? []), entity.name])
        return holders.length === 0
    })
    return { missing, holds }
}
