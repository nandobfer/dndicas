import { nameKey } from "../journal/aliases"
import { similar } from "../session-prep/resources"
import { PLACE_LIMITS as L, type CandidateSource, type Exposure } from "./constants"
import type { PlaceSource } from "./schema"

/** Onde achar a imagem de uma cena (DND-136), sem IA: pelo nome, pela descrição da página e pelo que o roteiro cita. Módulo puro. */

export interface Candidate {
    key: string
    source: PlaceSource
    name: string
    /** Material e página, ou versão do mapa. */
    detail: string
    /** Por que apareceu. */
    reason: string
    map: boolean
    exposure: Exposure | null
}
export interface CandidateStock {
    maps: readonly { id: string; versionId: string; version: number; name: string; exposure: Exposure | null }[]
    pages: readonly { materialId: string; version: number; page: number; title: string; label: string; description: string; map: boolean; high: boolean }[]
    media: readonly { id: string; name: string; exposure: Exposure | null }[]
}
export interface CandidateScene {
    title: string
    summary: string
    /** Páginas que os trechos da cena citam. */
    cited: readonly { materialId: string; version: number; part: number }[]
    /** Imagem que o mestre já ligou à cena. */
    imageId: string | null
}

export const sourceKey = (source: PlaceSource) =>
    source.source === "map" ? `map:${source.id}:${source.versionId}` : source.source === "material" ? `material:${source.id}:${source.version}:${source.page}` : `media:${source.id}`

const ORDER: Record<CandidateSource, number> = { map: 0, material: 1, media: 2 }
const words = (text: string) => new Set(nameKey(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 3))

export function candidatesOf(scene: CandidateScene, stock: CandidateStock): Candidate[] {
    const found: (Candidate & { score: number })[] = []
    const add = (source: PlaceSource, row: Omit<Candidate, "key" | "source">, score: number) => found.push({ key: sourceKey(source), source, ...row, score })

    const maps = new Map(similar(scene.title, stock.maps).map((row, i) => [row.id, i]))
    for (const map of stock.maps)
        if (maps.has(map.id)) add({ source: "map", id: map.id, versionId: map.versionId }, { name: map.name, detail: `Versão ${map.version}`, reason: "O nome lembra o da cena", map: true, exposure: map.exposure }, 10 - maps.get(map.id)!)

    const wanted = words(`${scene.title} ${scene.summary}`)
    const title = words(scene.title)
    for (const page of stock.pages) {
        const cited = scene.cited.some((ref) => ref.materialId === page.materialId && ref.version === page.version && ref.part === page.page)
        const near = !cited && scene.cited.some((ref) => ref.materialId === page.materialId && ref.version === page.version && Math.abs(ref.part - page.page) === 1)
        const text = words(`${page.label} ${page.description}`)
        const hits = [...wanted].filter((word) => text.has(word)).length
        const named = [...title].some((word) => text.has(word))
        // Duas palavras do resumo, ou uma do próprio nome: menos que isso é coincidência.
        if (!cited && !near && hits < 2 && !named) continue
        const reason = cited ? "O roteiro da cena cita esta página" : near ? "Fica ao lado de uma página citada no roteiro" : "A descrição da página combina com a cena"
        add({ source: "material", id: page.materialId, version: page.version, page: page.page }, { name: page.title, detail: page.label, reason, map: page.map, exposure: null }, (page.map ? 20 : 0) + (cited ? 10 : near ? 5 : 0) + (page.high ? 2 : 0) + Math.min(5, hits))
    }

    const linked = stock.media.find((row) => row.id === scene.imageId)
    if (linked) add({ source: "media", id: linked.id }, { name: linked.name, detail: "", reason: "Já está ligada à cena", map: false, exposure: linked.exposure }, 20)
    const images = similar(scene.title, stock.media)
    for (const [i, { id }] of images.entries()) {
        if (id === linked?.id) continue
        const row = stock.media.find((item) => item.id === id)!
        add({ source: "media", id }, { name: row.name, detail: "", reason: "O nome lembra o da cena", map: false, exposure: row.exposure }, 10 - i)
    }

    const ranked = found.sort((a, b) => ORDER[a.source.source] - ORDER[b.source.source] || b.score - a.score)
    // Um tipo de fonte nunca esconde os outros.
    const share = Math.ceil(L.candidates / 2)
    const count: Record<CandidateSource, number> = { map: 0, material: 0, media: 0 }
    return ranked
        .filter(({ source }) => ++count[source.source] <= share)
        .slice(0, L.candidates)
        .map(({ score: _score, ...row }) => row)
}
