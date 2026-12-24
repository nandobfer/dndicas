import { nameKey } from "../journal/aliases"
import type { Dimensions } from "../maps/schema"
import { turnedArea } from "../scene-prep/edit"
import type { ImageEdit } from "../scene-prep/schema"
import type { LinkType } from "./assembly-schema"
import type { AtlasPoint } from "./schema"

/** Regras puras da montagem do atlas (DND-155): a IA sugere, e o que entra é decidido aqui. */

/** Uma ligação lida pela IA, com o trecho que a comprova. `map`: os dois foram vistos no mesmo mapa. */
export interface Claim {
    to: string
    type: LinkType
    quote: string
    map?: true
}
/** `unplaced`: nada diz onde ele fica, nem que é o nível mais alto. */
export type ParentReason = "ambiguous" | "uncertain" | "cycle" | "unplaced"
export interface ParentDecision {
    parent: string | null
    doubt: { reason: ParentReason; options: string[] } | null
}

export const foundIn = (text: string, quote: string) => nameKey(quote).length >= 4 && nameKey(text).includes(nameKey(quote))

/**
 * Quem contém cada lugar. Só vale uma ligação de contenção com o trecho encontrado no texto de um dos dois. Dois continentes possíveis, uma
 * dúvida ou um círculo deixam o lugar no topo, com as opções para o mestre. Sem continente, só quem está em `tops` tem a posição resolvida.
 */
export function decideParents(claims: ReadonlyMap<string, readonly Claim[]>, textOf: ReadonlyMap<string, string>, tops: ReadonlySet<string>): Map<string, ParentDecision> {
    const sure = new Map<string, Set<string>>()
    const maybe = new Map<string, Set<string>>()
    /** Visto no mapa de uma região: só vale para quem o texto não situa. */
    const seen = new Map<string, Set<string>>()
    const add = (map: Map<string, Set<string>>, id: string, parent: string) => map.set(id, (map.get(id) ?? new Set()).add(parent))
    for (const [id, list] of claims) {
        for (const { to, type, quote, map } of list) {
            if (to === id || !textOf.has(id) || !textOf.has(to) || (type !== "inside" && type !== "contains" && type !== "unsure")) continue
            const [child, parent] = type === "contains" ? [to, id] : [id, to]
            const founded = foundIn(textOf.get(id)!, quote) || foundIn(textOf.get(to)!, quote)
            add(map ? seen : founded && type !== "unsure" ? sure : maybe, child, parent)
        }
    }
    for (const [id, parents] of seen) if (!sure.has(id)) sure.set(id, parents)
    const above = (id: string) => {
        const found = new Set<string>()
        const visit = (at: string) => {
            for (const parent of sure.get(at) ?? []) {
                if (found.has(parent)) continue
                found.add(parent)
                visit(parent)
            }
        }
        visit(id)
        return found
    }
    const decisions = new Map<string, ParentDecision>()
    for (const id of textOf.keys()) {
        const options = [...(sure.get(id) ?? [])]
        const loose = [...(maybe.get(id) ?? [])].filter((option) => !options.includes(option))
        // Dizer que fica na cidade e na região da cidade não é uma contradição: vale o mais próximo.
        const nearest = options.filter((option) => !options.some((other) => other !== option && above(other).has(option)))
        if (options.length && nearest.length === 1) decisions.set(id, { parent: nearest[0]!, doubt: null })
        else if (options.length) decisions.set(id, { parent: null, doubt: { reason: nearest.length ? "ambiguous" : "cycle", options: nearest.length ? nearest : options } })
        else if (loose.length) decisions.set(id, { parent: null, doubt: { reason: "uncertain", options: loose } })
        else decisions.set(id, { parent: null, doubt: tops.has(id) ? null : { reason: "unplaced", options: [] } })
    }
    for (const id of textOf.keys()) {
        const ring: string[] = []
        for (let at: string | null = id; at && !ring.includes(at); at = decisions.get(at)?.parent ?? null) ring.push(at)
        if (decisions.get(ring[ring.length - 1]!)?.parent === id) for (const member of ring) decisions.set(member, { parent: null, doubt: { reason: "cycle", options: [decisions.get(member)!.parent!] } })
    }
    return decisions
}

/** O lugar mais próximo que está no atlas: quem o mestre tirou não segura os que ficariam nele. */
export function placedParent(id: string, decisions: ReadonlyMap<string, ParentDecision>, placed: (id: string) => boolean): string | null {
    const seen = new Set([id])
    for (let at = decisions.get(id)?.parent ?? null; at && !seen.has(at); at = decisions.get(at)?.parent ?? null) {
        if (placed(at)) return at
        seen.add(at)
    }
    return null
}

/** Um nome ou número lido no mapa. O ponto é uma fração da imagem lida. */
export interface MapLabel {
    text: string
    x: number
    y: number
    /** O texto foi lido com clareza. */
    sure: boolean
    /** A IA apontou o lugar no mapa. Sem isso, o ponto é só onde o nome está escrito, e nunca é gravado sozinho. */
    exact: boolean
}
export interface LabelTarget {
    id: string
    names: readonly string[]
    /** Número que o texto dá ao lugar no mapa. */
    number: string
    /** Fica dentro do lugar deste mapa: só para ele o número serve. */
    inside: boolean
}
export interface LabelMatch {
    label: MapLabel
    /** De quem é o nome. A posição é outra conta: `label.exact`. */
    certain: boolean
}

const bare = (text: string) => nameKey(text.replace(/^\s*[a-z]?\d{1,3}[a-z]?\s*[.:)–—-]\s*/i, ""))
const COMMON = new Set(["casa", "cidade", "vila", "templo", "torre", "castelo", "caverna", "ruinas", "estalagem", "taverna", "floresta", "monte", "porto", "ponte", "estrada", "cave", "castle", "ruins", "tower", "town", "village", "forest", "house", "hideout", "road", "hills", "mountains", "the"])
const wordsOf = (text: string) => bare(text).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 3 && !COMMON.has(word))

/** Quem cada rótulo indica. Certo só com o nome inteiro (ou o número da sala) uma única vez dos dois lados e lido com clareza. */
export function matchLabels(labels: readonly MapLabel[], targets: readonly LabelTarget[]): Map<string, LabelMatch> {
    const found = new Map<string, LabelMatch>()
    const taken = new Set<MapLabel>()
    const pass = (fits: (label: MapLabel, target: LabelTarget) => boolean, trusted: boolean) => {
        const free = targets.filter((target) => !found.has(target.id))
        const open = labels.filter((label) => !taken.has(label))
        for (const target of free) {
            const own = open.filter((label) => fits(label, target))
            if (!own.length) continue
            const label = own.find((item) => item.sure) ?? own[0]!
            const alone = own.length === 1 && free.filter((other) => fits(label, other)).length === 1
            // Um palpite fraco que serve a vários lugares não ajuda ninguém.
            if (!trusted && !alone) continue
            found.set(target.id, { label, certain: trusted && alone && label.sure })
            taken.add(label)
        }
    }
    pass((label, target) => !!bare(label.text) && target.names.some((name) => nameKey(name) === nameKey(label.text) || bare(name) === bare(label.text)), true)
    pass((label, target) => target.inside && !!target.number && nameKey(target.number) === nameKey(label.text).replace(/[.:)]$/, ""), true)
    pass((label, target) => { const words = new Set(wordsOf(label.text)); return target.names.some((name) => wordsOf(name).some((word) => words.has(word))) }, false)
    return found
}

/** Do ponto na página ao pixel da imagem guardada, depois do giro e do recorte. Nulo se ficou fora dela. */
export function toImage({ x, y }: { x: number; y: number }, { rotation, area }: Pick<ImageEdit, "rotation" | "area">, { width, height }: Dimensions): AtlasPoint | null {
    const seen = turnedArea({ x, y, w: 0, h: 0 }, rotation)
    const [px, py] = [(seen.x - area.x) / area.w, (seen.y - area.y) / area.h]
    if (!Number.isFinite(px) || !Number.isFinite(py) || px < 0 || py < 0 || px > 1 || py > 1) return null
    return { x: Math.round(px * width * 10) / 10, y: Math.round(py * height * 10) / 10 }
}
