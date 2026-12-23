import { nameKey } from "../journal/aliases"

/** Quem apareceu pouco nos últimos acontecimentos que os jogadores leem (DND-130): conta simples, sem IA. Módulo puro. */

export interface SpotlightCharacter {
    id: string
    name: string
    /** Entrada do diário, se houver. */
    entryId: string | null
}
export interface SpotlightFact {
    title: string
    excerpt: string
    refs: readonly string[]
}

const RECENT = 12
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const cites = (text: string, name: string) => name.length > 2 && new RegExp(`(?<![\\p{L}\\p{N}])${escaped(name)}(?![\\p{L}\\p{N}])`, "iu").test(text)

/** Aparições nos últimos fatos, do que menos apareceu para o que mais apareceu. Sem fatos ainda, ninguém está atrás. */
export function spotlightOf(characters: readonly SpotlightCharacter[], facts: readonly SpotlightFact[]): { id: string; name: string; seen: number; low: boolean }[] {
    const recent = facts.slice(-RECENT).map((fact) => ({ refs: fact.refs, text: nameKey(`${fact.title} ${fact.excerpt}`) }))
    const rows = characters.map(({ id, name, entryId }) => {
        const [full, first] = [nameKey(name), nameKey(name.trim().split(/\s+/)[0] ?? "")]
        // O primeiro nome só identifica quando nenhum outro personagem o divide.
        const alone = characters.filter((other) => nameKey(other.name.trim().split(/\s+/)[0] ?? "") === first).length === 1
        return { id, name, seen: recent.filter((fact) => (entryId && fact.refs.includes(entryId)) || cites(fact.text, full) || (alone && cites(fact.text, first))).length }
    })
    const average = rows.reduce((sum, row) => sum + row.seen, 0) / (rows.length || 1)
    return rows.map((row) => ({ ...row, low: recent.length > 0 && rows.length > 1 && row.seen < average * 0.6 })).sort((a, b) => a.seen - b.seen)
}
