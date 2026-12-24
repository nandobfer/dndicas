import { nameKey } from "../journal/aliases"
import type { PlanNode } from "../plan/types"
import type { PrepRef } from "./schema"
import type { PrepBlock } from "./types"

/** O que a mesa já tem para cada cena (DND-130): só confere e sugere pelo nome. Nada é criado, ativado nem mostrado a ninguém. Módulo puro. */

/** `linked`: pronto e ligado; `available`: existe, falta ligar ou completar; `pending`: ainda não existe; `none`: a cena não pede. */
export const RESOURCE_STATES = ["linked", "available", "pending", "none"] as const
export type ResourceState = (typeof RESOURCE_STATES)[number]
export const RESOURCE_STATE_LABELS: Record<ResourceState, string> = { linked: "Ligado", available: "Disponível", pending: "Falta", none: "Não se aplica" }
export type ResourceKind = "scene" | "image" | "npc" | "creature" | "document"
export const RESOURCE_KIND_LABELS: Record<ResourceKind, string> = { scene: "Cena da mesa", image: "Imagem", npc: "NPC", creature: "Criatura", document: "Item ou documento" }

export interface PrepResource {
    key: string
    kind: ResourceKind
    label: string
    state: ResourceState
    note: string
    /** Cenas ou imagens com nome parecido, para ligar com um toque. */
    options: { id: string; name: string }[]
}
export interface TableStock {
    scenes: readonly { id: string; name: string }[]
    images: readonly { id: string; name: string }[]
    /** Registros da campanha; `sheet`: há personagem ou NPC da mesa por trás dele; `files`: tem anexo. */
    entries: ReadonlyMap<string, { sheet: boolean; files: boolean }>
    /** Quem o elenco da sessão já preparou (`trecho:linha`): grupos têm ficha sem ter registro. */
    cast?: ReadonlySet<string>
}

/** Palavras que não dizem de que lugar se fala. */
const COMMON = new Set(["a", "o", "as", "os", "de", "da", "do", "das", "dos", "e", "em", "na", "no", "para", "com", "um", "uma", "cena", "mapa", "the", "of"])
const wordsOf = (name: string) => nameKey(name).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2 && !COMMON.has(word))
/** Os de nome mais parecido, até três. */
export function similar(title: string, rows: readonly { id: string; name: string }[]): { id: string; name: string }[] {
    const wanted = new Set(wordsOf(title))
    if (!wanted.size) return []
    return rows
        .map((row) => ({ row, hits: wordsOf(row.name).filter((word) => wanted.has(word)).length }))
        .filter(({ hits }) => hits > 0 && hits >= Math.min(2, wanted.size))
        .sort((a, b) => b.hits - a.hits)
        .slice(0, 3)
        .map(({ row }) => ({ id: row.id, name: row.name }))
}

export function resourcesOf(scene: Pick<PlanNode, "id" | "title" | "sceneId" | "imageId">, blocks: readonly PrepBlock[], stock: TableStock): PrepResource[] {
    const own = blocks.filter((block) => block.sceneId === scene.id && !block.removed)
    const passage = own.some((block) => block.content.kind === "pace" && block.content.type === "transition")
    const visual = (kind: "scene" | "image", id: string | null, rows: TableStock["scenes"]): PrepResource => {
        const linked = rows.find((row) => row.id === id)
        const options = linked ? [] : similar(scene.title, rows)
        const state = linked ? "linked" : options.length ? "available" : passage ? "none" : "pending"
        return { key: kind, kind, label: linked?.name ?? RESOURCE_KIND_LABELS[kind], state, note: "", options }
    }
    const out = new Map<string, PrepResource>()
    const person = (name: string, ref: PrepRef | null, place: string) => {
        const entry = ref?.type === "entry" ? stock.entries.get(ref.id) : undefined
        const kind = ref?.type === "catalog" ? "creature" : "npc"
        const [state, note]: [ResourceState, string] = entry?.sheet || stock.cast?.has(place) ? ["linked", ""] : entry ? ["available", "Tem registro, sem ficha na mesa"] : ref?.type === "catalog" ? ["available", "Está no catálogo"] : ["pending", "Ainda não está no mundo"]
        const key = `${kind}:${ref?.id ?? nameKey(name)}`
        if (name && !out.has(key)) out.set(key, { key, kind, label: name, state, note, options: [] })
    }
    for (const { id, content } of own) {
        if (content.kind === "npc") person(content.title, content.ref, `${id}:`)
        if (content.kind === "encounter") for (const row of content.participants) person(row.name, row.ref, `${id}:${row.id}`)
        if (content.kind === "reward")
            for (const { id: rowId, name, ref, type } of content.items) {
                // O prêmio narrativo é só contado: não há o que preparar.
                if (type === "narrative") continue
                const entry = ref?.type === "entry" ? stock.entries.get(ref.id) : undefined
                const [state, note]: [ResourceState, string] = entry?.files || (entry && type === "document") ? ["linked", ""] : entry ? ["available", "Tem registro, sem arquivo"] : ref?.type === "catalog" ? ["available", "Está no catálogo"] : ["pending", "Ainda não está no mundo"]
                const key = `document:${ref?.id ?? (type === "document" ? rowId : nameKey(name))}`
                if (!out.has(key)) out.set(key, { key, kind: "document", label: name, state, note, options: [] })
            }
    }
    return [visual("scene", scene.sceneId, stock.scenes), visual("image", scene.imageId, stock.images), ...out.values()]
}

/** "Mesa: 2 de 5 recursos". O que não se aplica não conta. */
export function readiness(resources: readonly PrepResource[]): { ready: number; total: number } {
    const wanted = resources.filter((row) => row.state !== "none")
    return { ready: wanted.filter((row) => row.state === "linked").length, total: wanted.length }
}
