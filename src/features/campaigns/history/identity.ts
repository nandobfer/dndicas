import { nameScore, resolveTarget, type WikiRecord } from "../analysis/matching"
import { nameKey } from "../journal/aliases"

/**
 * Quem é quem nas fontes (DND-145). O servidor só decide com nome igual e sem rival; um apelido que a IA afirma, ou um nome
 * parecido, vira opção para o mestre. Módulo puro.
 */
export interface Named {
    /** `nameKey` do nome. */
    key: string
    name: string
    /** Registro da campanha que a IA apontou. */
    record: string | null
    /** Outro nome das fontes que a IA diz ser a mesma pessoa. */
    same: string | null
}
export interface Identity {
    target: string | null
    options: string[]
}

export const itemTarget = (id: string) => `item:${id}`
export const targetItem = (target: string | null) => (target?.startsWith("item:") ? target.slice(5) : null)

const size = (name: string) => nameKey(name).split(" ").length

export function settleIdentities(names: readonly Named[], records: readonly Pick<WikiRecord, "id" | "names">[]): Map<string, Identity> {
    const byKey = new Map(names.map((row) => [row.key, row]))
    const own = new Map(names.map((row) => [row.key, resolveTarget({ name: row.name, aliases: [], claimed: row.record }, records)]))
    const out = new Map<string, Identity>()
    for (const row of names) {
        const found = own.get(row.key)!
        // Já é um registro da campanha com este nome: outro nome das fontes é que se compara a ele.
        if (found.target && found.target !== "new") {
            out.set(row.key, { target: found.target, options: [] })
            continue
        }
        const other = row.same && row.same !== row.key ? byKey.get(row.same) : undefined
        // Os dois lados afirmados: pergunta uma vez só, no nome que vem depois.
        const mutual = other?.same === row.key && names.indexOf(row) < names.indexOf(other)
        // "Duque" ao lado de "Duque Varn": a pergunta fica no nome mais curto.
        const similar = names.filter((candidate) => {
            if (candidate.key === row.key) return false
            const score = nameScore(row.name, { names: [candidate.name] })
            if (!score) return false
            const [mine, theirs] = [size(row.name), size(candidate.name)]
            return mine < theirs || (mine === theirs && names.indexOf(row) > names.indexOf(candidate))
        })
        const near = [...(other && !mutual ? [other] : []), ...similar]
        const options = [
            ...found.options,
            ...near.map((candidate) => {
                const target = own.get(candidate.key)!.target
                return target && target !== "new" ? target : itemTarget(candidate.key)
            }),
        ]
        out.set(row.key, options.length ? { target: null, options: [...new Set(options)].slice(0, 6) } : { target: "new", options: [] })
    }
    return out
}
