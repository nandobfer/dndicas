/** Hierarquia dos lugares do atlas (DND-140): regras puras, iguais no servidor e na tela. */
interface Placed {
    id: string
    parentId: string | null
}

/** Do pai à raiz. Um ciclo ou um pai que não existe encerra a subida. */
export function ancestorsOf<T extends Placed>(places: ReadonlyMap<string, T>, id: string): T[] {
    const found: T[] = []
    const seen = new Set([id])
    for (let parent = places.get(id)?.parentId; parent && !seen.has(parent); parent = places.get(parent)?.parentId) {
        const place = places.get(parent)
        if (!place) break
        seen.add(parent)
        found.push(place)
    }
    return found
}

/** Pôr `id` dentro de `parentId` fecharia um círculo. */
export const makesCycle = (places: ReadonlyMap<string, Placed>, id: string, parentId: string | null) => !!parentId && (parentId === id || ancestorsOf(places, parentId).some((place) => place.id === id))

/** Trilha da raiz até o lugar, com ele no fim. */
export function trailOf<T extends Placed>(places: ReadonlyMap<string, T>, id: string | null): T[] {
    const place = id ? places.get(id) : undefined
    return place ? [...ancestorsOf(places, place.id).reverse(), place] : []
}

/** Lugares em ordem de leitura: cada um antes dos que estão nele. `depth` conta a partir da raiz. */
export function outline<T extends Placed>(places: readonly T[]): (T & { depth: number })[] {
    const ids = new Set(places.map((place) => place.id))
    const children = new Map<string | null, T[]>()
    for (const place of places) {
        const parent = place.parentId && ids.has(place.parentId) ? place.parentId : null
        children.set(parent, [...(children.get(parent) ?? []), place])
    }
    const rows: (T & { depth: number })[] = []
    const seen = new Set<string>()
    const visit = (parent: string | null, depth: number) => {
        for (const place of children.get(parent) ?? []) {
            if (seen.has(place.id)) continue
            seen.add(place.id)
            rows.push({ ...place, depth })
            visit(place.id, depth + 1)
        }
    }
    visit(null, 0)
    return rows
}

/**
 * Só os lugares visíveis: quem perdeu o pai sobe para o ancestral visível mais próximo, na posição em que o pai estava, sem
 * nada que indique a falta.
 */
export function visibleTree<T extends Placed>(places: readonly T[], visible: (place: T) => boolean): T[] {
    const byId = new Map(places.map((place) => [place.id, place]))
    return outline(places).flatMap(({ id }) => {
        const place = byId.get(id)!
        return visible(place) ? [{ ...place, parentId: ancestorsOf(byId, id).find(visible)?.id ?? null }] : []
    })
}
