/**
 * Troca de identidades de uma cópia. Os ids internos são ObjectIds e UUIDs, únicos no banco inteiro: um só mapa serve para campos, links
 * no texto e chaves compostas (`<participante>:<vaga>`). O que não está no mapa, como uma magia do catálogo, fica como está. Módulo puro.
 */
const TOKEN = /(?<![0-9a-f])(?:[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}|[0-9a-f]{24})(?![0-9a-f])/gi

export type IdMap = Pick<ReadonlyMap<string, string>, "get">

/** Ids citados num texto, na ordem e em minúsculas. */
export const idsIn = (text: string): string[] => (text.match(TOKEN) ?? []).map((id) => id.toLowerCase())
export const swapText = (text: string, ids: IdMap): string => text.replace(TOKEN, (id) => ids.get(id.toLowerCase()) ?? id)

interface HexId {
    toHexString(): string
}
/** O ObjectId do driver, sem importar o driver neste módulo. */
const isHexId = (value: object): value is HexId => "toHexString" in value && typeof value.toHexString === "function"
/** Data, binário e afins passam inteiros: não têm id dentro. */
const isPlain = (value: object) => {
    const proto: unknown = Object.getPrototypeOf(value)
    return proto === Object.prototype || proto === null
}

/** O mesmo valor com os ids trocados, inclusive nas chaves. `hex` monta o ObjectId do destino. */
export function swapIds<T>(value: T, ids: IdMap, hex: (id: string) => unknown): T {
    const visit = (item: unknown): unknown => {
        if (typeof item === "string") return swapText(item, ids)
        if (!item || typeof item !== "object") return item
        if (isHexId(item)) {
            const next = ids.get(item.toHexString())
            return next ? hex(next) : item
        }
        if (Array.isArray(item)) return item.map(visit)
        if (!isPlain(item)) return item
        // O driver gravaria `undefined` como nulo.
        return Object.fromEntries(Object.entries(item).flatMap(([key, inner]) => (inner === undefined ? [] : [[swapText(key, ids), visit(inner)]])))
    }
    return visit(value) as T
}

/** Todos os ids que aparecem no valor, em campos, textos e chaves. */
export function idsOf(value: unknown): Set<string> {
    const found = new Set<string>()
    const visit = (item: unknown): void => {
        if (typeof item === "string") for (const id of idsIn(item)) found.add(id)
        if (!item || typeof item !== "object") return
        if (isHexId(item)) found.add(item.toHexString())
        else if (Array.isArray(item)) item.forEach(visit)
        else if (isPlain(item))
            for (const [key, inner] of Object.entries(item)) {
                for (const id of idsIn(key)) found.add(id)
                visit(inner)
            }
    }
    visit(value)
    return found
}

/** O que sobrou da origem num documento já trocado. Qualquer resultado impede a conclusão da cópia. */
export const leftovers = (value: unknown, origin: ReadonlySet<string>): string[] => [...idsOf(value)].filter((id) => origin.has(id))
