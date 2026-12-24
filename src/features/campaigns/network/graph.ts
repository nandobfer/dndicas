import { JOURNAL_ENTRY_KINDS, type JournalEntryKind } from "../journal/constants"
import type { RelationType } from "../journal/relations"
import type { NetworkDto, NetworkLinkDto, NetworkNodeDto } from "./types"

/** Contas da rede (DND-139) sobre o grafo que o leitor recebeu: nada aqui conhece o que o servidor deixou de fora. Módulo puro. */

/** Fora destes, o tipo só aparece quando a pessoa pede no filtro. */
export const NETWORK_DEFAULT_KINDS = ["character", "npc", "faction", "location", "quest", "item", "event"] as const satisfies readonly JournalEntryKind[]
export const NETWORK_KINDS: readonly JournalEntryKind[] = [...NETWORK_DEFAULT_KINDS, ...JOURNAL_ENTRY_KINDS.filter((kind) => !(NETWORK_DEFAULT_KINDS as readonly string[]).includes(kind))]

/** `none`: sem natureza definida; `detail`: o que veio de um campo da ficha. */
export type NatureFilter = RelationType | "none" | "detail"
export const natureOf = (link: Pick<NetworkLinkDto, "type" | "detail">): NatureFilter => (link.detail ? "detail" : (link.type ?? "none"))

export interface NetworkFilters {
    /** Vazio: os tipos padrão. */
    kinds: readonly JournalEntryKind[]
    /** Vazio: todas. */
    natures: readonly NatureFilter[]
    ended: boolean
}

/** Todas as ligações entre duas entradas: uma linha só no mapa. */
export interface NetworkPair {
    key: string
    /** Em ordem de id. */
    a: string
    b: string
    /** As que valem primeiro; a primeira dá a cor e o texto da linha. */
    links: NetworkLinkDto[]
}
export interface Neighbor {
    id: string
    pair: NetworkPair
}
export interface NetworkGraph {
    nodes: ReadonlyMap<string, NetworkNodeDto>
    pairs: ReadonlyMap<string, NetworkPair>
    /** Vizinhos de cada nó, dos mais ligados aos menos. */
    around: ReadonlyMap<string, readonly Neighbor[]>
}

export const pairKey = (a: string, b: string) => (a < b ? `${a}-${b}` : `${b}-${a}`)
const weight = (link: NetworkLinkDto) => (link.ended ? 4 : 0) + (link.doubtful ? 2 : 0) + (link.type || link.detail ? 0 : 1)

/** `keep`: entradas que ficam mesmo fora do filtro de tipo (o foco e o destino do caminho). */
export function buildGraph({ nodes, links }: Pick<NetworkDto, "nodes" | "links">, filters: NetworkFilters, keep: readonly (string | null)[] = []): NetworkGraph {
    const kinds = new Set<string>(filters.kinds.length ? filters.kinds : NETWORK_DEFAULT_KINDS)
    const natures = new Set<string>(filters.natures)
    const shown = new Map(nodes.filter((node) => kinds.has(node.kind) || keep.includes(node.id)).map((node) => [node.id, node]))
    const pairs = new Map<string, NetworkPair>()
    for (const link of links) {
        if (link.from === link.to || !shown.has(link.from) || !shown.has(link.to)) continue
        if ((link.ended && !filters.ended) || (natures.size && !natures.has(natureOf(link)))) continue
        const key = pairKey(link.from, link.to)
        const pair = pairs.get(key)
        if (pair) pair.links.push(link)
        else pairs.set(key, { key, a: link.from < link.to ? link.from : link.to, b: link.from < link.to ? link.to : link.from, links: [link] })
    }
    const around = new Map<string, Neighbor[]>()
    const join = (id: string, neighbor: Neighbor) => around.set(id, [...(around.get(id) ?? []), neighbor])
    for (const pair of pairs.values()) {
        pair.links.sort((x, y) => weight(x) - weight(y) || (x.id < y.id ? -1 : 1))
        join(pair.a, { id: pair.b, pair })
        join(pair.b, { id: pair.a, pair })
    }
    const degree = (id: string) => around.get(id)?.length ?? 0
    const title = (id: string) => shown.get(id)!.title
    // Os pesos são lidos antes de ordenar, e a mesma rede dá sempre a mesma ordem.
    for (const list of around.values()) list.sort((x, y) => weight(x.pair.links[0]!) - weight(y.pair.links[0]!) || degree(y.id) - degree(x.id) || title(x.id).localeCompare(title(y.id), "pt-BR") || (x.id < y.id ? -1 : 1))
    return { nodes: shown, pairs, around }
}

/** As entradas mais ligadas, para começar a explorar. */
export function mostLinked({ nodes, around }: NetworkGraph, limit: number): NetworkNodeDto[] {
    return [...around]
        .sort(([a, x], [b, y]) => y.length - x.length || (a < b ? -1 : 1))
        .slice(0, limit)
        .map(([id]) => nodes.get(id)!)
}

export const FIRST_BATCH = 12
export const NEXT_BATCH = 8

/** Um nó à mostra e o nó de onde ele foi aberto. */
export interface ShownNode {
    id: string
    parent: string | null
}
/** O foco, os vizinhos dele e o que cada expansão trouxe, na ordem em que apareceu. Expandir outra vez o mesmo nó traz o lote seguinte. */
export function shownNodes(graph: NetworkGraph, focus: string, expansions: readonly string[], path: readonly string[] = []): ShownNode[] {
    const shown = new Map<string, ShownNode>()
    const add = (id: string, parent: string | null) => void (graph.nodes.has(id) && !shown.has(id) && shown.set(id, { id, parent }))
    add(focus, null)
    // O caminho vem antes dos vizinhos: ele nunca fica de fora do mapa.
    path.forEach((id, i) => add(id, path[i - 1] ?? null))
    const open = (id: string, batch: number) => {
        if (!shown.has(id)) return
        for (const neighbor of (graph.around.get(id) ?? []).filter((other) => !shown.has(other.id)).slice(0, batch)) add(neighbor.id, id)
    }
    open(focus, FIRST_BATCH)
    for (const id of expansions) open(id, NEXT_BATCH)
    return [...shown.values()]
}
/** Quantos vizinhos deste nó ainda não estão no mapa. */
export const hiddenAround = (graph: NetworkGraph, id: string, shown: ReadonlySet<string>) => (graph.around.get(id) ?? []).filter((neighbor) => !shown.has(neighbor.id)).length

export interface NetworkPath {
    nodes: string[]
    /** O caminho só existe por uma ligação não confirmada. */
    doubtful: boolean
}
/** O menor caminho entre duas entradas. As ligações encerradas nunca servem; as não confirmadas, só com `doubtful`. */
export function shortestPath(graph: NetworkGraph, from: string, to: string, { doubtful }: { doubtful: boolean }): NetworkPath | null {
    if (!graph.nodes.has(from) || !graph.nodes.has(to)) return null
    if (from === to) return { nodes: [from], doubtful: false }
    const search = (uncertain: boolean): string[] | null => {
        const back = new Map<string, string | null>([[from, null]])
        let edge = [from]
        while (edge.length) {
            const next: string[] = []
            for (const id of edge)
                for (const { id: other, pair } of graph.around.get(id) ?? []) {
                    if (back.has(other) || !pair.links.some((link) => !link.ended && (uncertain || !link.doubtful))) continue
                    back.set(other, id)
                    if (other === to) {
                        const path = [to]
                        for (let at = back.get(to); at; at = back.get(at)) path.unshift(at)
                        return path
                    }
                    next.push(other)
                }
            edge = next
        }
        return null
    }
    // Um caminho só de fatos vale mais que um atalho duvidoso.
    const sure = search(false)
    if (sure || !doubtful) return sure && { nodes: sure, doubtful: false }
    const path = search(true)
    return path && { nodes: path, doubtful: true }
}

export const pathPairs = (path: readonly string[]) => new Set(path.slice(1).map((id, i) => pairKey(path[i]!, id)))

/** As ligações de um par na ordem em que aconteceram; as de começo desconhecido vêm primeiro. */
export function evolutionOf(links: readonly NetworkLinkDto[], sessions: readonly { id: string }[]): NetworkLinkDto[] {
    const order = new Map(sessions.map((session, i) => [session.id, i]))
    const at = (link: NetworkLinkDto) => (link.since ? (order.get(link.since.session) ?? -1) : -1)
    const end = (link: NetworkLinkDto) => (link.until ? (order.get(link.until.session) ?? Infinity) : Infinity)
    return [...links].sort((x, y) => at(x) - at(y) || end(x) - end(y) || (x.id < y.id ? -1 : 1))
}

type Audience = { mode: "party" | "members" | "master"; memberIds: string[] }
/** Quem recebe uma ligação: só quem vê as duas entradas. */
export function linkAudience(a: Audience, b: Audience, hidden: boolean): Audience {
    if (hidden || a.mode === "master" || b.mode === "master") return { mode: "master", memberIds: [] }
    if (a.mode === "party") return b
    if (b.mode === "party") return a
    const memberIds = a.memberIds.filter((id) => b.memberIds.includes(id))
    return memberIds.length ? { mode: "members", memberIds } : { mode: "master", memberIds: [] }
}
