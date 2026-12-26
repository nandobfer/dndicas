import type { CopySelection } from "./schema"

/**
 * O que vai numa cópia de preparação (DND-146): do que o mestre escolheu, tudo o que é preciso para funcionar vai junto; o que só é citado
 * aparece como recomendado ou vira texto. Módulo puro.
 */
export type CopyItemType = "node" | "encounter" | "entry" | "npc" | "scene" | "place" | "map" | "map-version" | "map-asset" | "battlemap" | "media" | "token-asset" | "material" | "sound" | "pregen"
/** O mestre escolhe e dispensa estes. Os outros só existem por causa deles. */
export const PICKABLE = ["node", "encounter", "entry", "scene", "map", "material", "pregen"] as const satisfies readonly CopyItemType[]
export type PickableType = (typeof PICKABLE)[number]
const pickable: ReadonlySet<CopyItemType> = new Set(PICKABLE)

export interface CopyItem {
    id: string
    type: CopyItemType
    /** Sem isto, o item não funciona ou perde o que foi preparado nele. */
    needs: readonly string[]
    /** Citado no texto ou nas relações. */
    cites: readonly string[]
    /** Plano: onde o item está. */
    parentId?: string | null
    /** Nasceu de uma partida: só vai se o mestre pedir. */
    born?: boolean
    /** Não vai sozinho, nem ao levar tudo: só quando algo o usa. */
    aside?: boolean
}
export interface CopyChoice {
    going: ReadonlySet<string>
    /** Itens do plano que só dão lugar a quem está dentro deles. */
    shells: ReadonlySet<string>
    /** Vão porque algo escolhido precisa deles. */
    needed: readonly string[]
    /** Citados pelo roteiro ou pelo plano, e não vão. */
    recommended: readonly string[]
    /** Citados só por outros registros, e não vão: a citação vira texto. */
    asText: readonly string[]
}

const isPlan = (item: CopyItem) => item.type === "node" || item.type === "encounter"

export function chooseItems(items: ReadonlyMap<string, CopyItem>, selection: CopySelection): CopyChoice {
    const without = new Set(selection.without)
    const picked = new Set([...selection.nodes, ...selection.entries, ...selection.scenes, ...selection.maps, ...selection.materials, ...(selection.pregens ?? [])].filter((id) => items.has(id) && !without.has(id)))
    const inside = new Map<string, CopyItem[]>()
    for (const item of items.values()) if (isPlan(item) && item.parentId) inside.set(item.parentId, [...(inside.get(item.parentId) ?? []), item])

    const going = new Set<string>()
    const queue: string[] = []
    const take = (id: string) => {
        const item = items.get(id)
        if (!item || going.has(id) || (without.has(id) && pickable.has(item.type))) return
        going.add(id)
        queue.push(id)
    }
    /** Um capítulo, uma sessão ou uma cena leva o que tem dentro. */
    const takeTree = (id: string) => {
        if (without.has(id)) return
        take(id)
        for (const child of inside.get(id) ?? []) takeTree(child.id)
    }
    if (selection.all)
        for (const item of items.values()) {
            if (item.born || item.aside) continue
            if (!isPlan(item)) take(item.id)
            else if (!item.parentId) takeTree(item.id)
        }
    for (const id of picked) {
        if (isPlan(items.get(id)!)) takeTree(id)
        else take(id)
    }
    const chosen = new Set(going)

    const shells = new Set<string>()
    for (const id of chosen) {
        if (!isPlan(items.get(id)!)) continue
        for (let parent = items.get(id)!.parentId; parent && !going.has(parent); parent = items.get(parent)?.parentId) {
            shells.add(parent)
            // Fora da fila: o que está escrito num item que só dá lugar não puxa nada.
            going.add(parent)
        }
    }
    for (const id of queue) for (const need of items.get(id)!.needs) if (!items.get(need)?.born) take(need)

    const recommended = new Set<string>()
    const asText = new Set<string>()
    for (const id of queue) {
        const item = items.get(id)!
        for (const other of [...item.needs, ...item.cites]) {
            const target = items.get(other)
            if (target && !going.has(other) && pickable.has(target.type) && !isPlan(target)) (isPlan(item) ? recommended : asText).add(other)
        }
    }
    for (const id of recommended) asText.delete(id)
    return { going, shells, needed: [...going].filter((id) => !chosen.has(id) && !shells.has(id)), recommended: [...recommended], asText: [...asText] }
}
