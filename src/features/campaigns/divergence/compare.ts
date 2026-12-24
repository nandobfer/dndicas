import { planRoutes, planTree, siblingSources, type PlanTree } from "../plan/tree"
import type { PlanContent, PlanNode } from "../plan/types"
import type { DivergenceKind, Impact, Relevance, UnitState } from "./constants"
import type { DivergencesDto } from "./dto"
import type { Divergence, LivedStep } from "./types"

/**
 * O plano original, o que se viveu e o plano atual num roteiro só (DND-133), que o Mapa, a Linha e a Lista desenham como
 * desenham qualquer plano. Nada daqui é gravado. Módulo puro.
 */

export const COMPARE_LAYERS = ["original", "lived", "current"] as const
export type CompareLayer = (typeof COMPARE_LAYERS)[number]
export const COMPARE_LAYER_LABELS: Record<CompareLayer, string> = { original: "Original", lived: "Vivido", current: "Atual" }
export const COMPARE_LAYER_HINTS: Record<CompareLayer, string> = { original: "O plano como foi definido no começo", lived: "O que a mesa jogou, com os improvisos", current: "O plano como está hoje" }

/** O que não está no plano atual e só existe na comparação: um improviso vivido ou um item que saiu do plano. */
export type GhostKind = "improvised" | "original"

export const linkKey = (from: string, to: string) => `${from}>${to}`
const PREFIX = "fato:"
/** Item de mentira que conta um improviso. */
export const improvisedId = (factId: string) => `${PREFIX}${factId}`

export interface Comparison {
    content: PlanContent
    ghosts: ReadonlyMap<string, GhostKind>
    /** Vividos na comparação, com as correções do mestre. */
    lived: ReadonlySet<string>
    /** Ligações que não são do plano atual, ou que a história percorreu. */
    links: ReadonlyMap<string, "lived" | "original">
    /** Onde a história voltou ao que estava previsto, depois de um desvio. */
    returns: ReadonlySet<string>
    /** Passos vividos, com o item em que cada um aparece. */
    trail: readonly { step: LivedStep; nodeId: string }[]
}
export type CompareSource = Pick<DivergencesDto, "steps" | "states" | "divergences" | "pieces" | "nights">

const ghost = (id: string, title: string, parentId: string): PlanNode => ({ id, kind: "scene", parentId, order: 0, title, summary: "", status: "prepared", arcIds: [], involved: [], sceneId: null, imageId: null, entryId: null, requires: [], milestone: null, levels: null, brief: [], session: null })

/** Uma cópia do plano em que se pode pôr itens entre os outros. */
function draftOf(current: PlanContent) {
    const tree = planTree(current)
    const children = new Map<string | null, PlanNode[]>()
    for (const parent of new Set([null, ...current.nodes.map((node) => node.parentId)])) children.set(parent, [...tree.childrenOf(parent)])
    return {
        tree,
        children,
        insert(node: PlanNode, after: string | null) {
            const list = children.get(node.parentId) ?? []
            list.splice(after === null ? 0 : list.findIndex((other) => other.id === after) + 1, 0, node)
            children.set(node.parentId, list)
        },
        nodes: () => [...children.values()].flatMap((list) => list.map((node, order) => (node.order === order ? node : { ...node, order }))),
    }
}

/** Quem, entre os filhos de `parentId`, é o item ou o contém. */
const holderIn = (tree: PlanTree, id: string, parentId: string | null) => [tree.byId.get(id), ...tree.ancestorsOf(id)].find((node) => node?.parentId === parentId)?.id

/** Os itens do plano original que já não estão no plano, no lugar em que estavam. */
function restoreOriginal(draft: ReturnType<typeof draftOf>, original: Pick<PlanContent, "nodes" | "paths">, current: PlanContent, ghosts: Map<string, GhostKind>) {
    const known = new Set(current.nodes.map((node) => node.id))
    const arcs = new Set(current.arcs.map((arc) => arc.id))
    const before = planTree(original)
    for (const node of before.sequence) {
        if (known.has(node.id) || (node.parentId && !known.has(node.parentId))) continue
        const siblings = before.childrenOf(node.parentId)
        const placed = new Set((draft.children.get(node.parentId) ?? []).map((other) => other.id))
        const previous = siblings.slice(0, siblings.indexOf(node)).findLast((other) => placed.has(other.id))
        draft.insert({ ...node, arcIds: node.arcIds.filter((id) => arcs.has(id)) }, previous?.id ?? null)
        known.add(node.id)
        ghosts.set(node.id, "original")
    }
}

export function compareTimelines(current: PlanContent, original: Pick<PlanContent, "nodes" | "paths"> | null, source: CompareSource, layers: ReadonlySet<CompareLayer>): Comparison {
    const draft = draftOf(current)
    const ghosts = new Map<string, GhostKind>()
    const links = new Map<string, "lived" | "original">()
    const pieces = new Map(source.pieces.map((piece) => [piece.id, piece.nodeId]))
    const nodeOf = (unitId: string) => pieces.get(unitId) ?? unitId
    if (original && layers.has("original")) restoreOriginal(draft, original, current, ghosts)

    const trail: Comparison["trail"][number][] = []
    const forward: { from: string; to: string }[] = []
    let last: string | null = null
    /** O improviso anterior, quando o próximo passo é logo depois dele. */
    let loose: PlanNode | null = null
    for (const step of source.steps) {
        const home = step.unitId && nodeOf(step.unitId)
        if (home) {
            if (!draft.tree.byId.has(home)) continue
            const back = loose && holderIn(draft.tree, home, loose.parentId)
            if (loose && back) forward.push({ from: loose.id, to: back })
            trail.push({ step, nodeId: home })
            last = home
            loose = null
            continue
        }
        if (!step.improvised || !layers.has("lived")) continue
        const around = last ? [draft.tree.byId.get(last)!, ...draft.tree.ancestorsOf(last)] : []
        const parentId = (step.sessionId && draft.tree.byId.has(step.sessionId) ? step.sessionId : null) ?? loose?.parentId ?? around.find((node) => node.kind === "session" || node.kind === "chapter")?.id ?? draft.tree.childrenOf(null)[0]?.id
        // Sem nenhum capítulo não há onde pôr: o improviso continua na lista das divergências.
        if (!parentId) continue
        const node = ghost(improvisedId(step.factId ?? step.id), step.title, parentId)
        const previous: string | null = loose?.parentId === parentId ? loose.id : last ? (holderIn(draft.tree, last, parentId) ?? null) : null
        draft.insert(node, previous)
        ghosts.set(node.id, "improvised")
        if (previous) forward.push({ from: previous, to: node.id })
        trail.push({ step, nodeId: node.id })
        loose = node
    }

    const merged: PlanContent = { ...current, nodes: ghosts.size ? draft.nodes() : current.nodes }
    const drawn = planRoutes(current)
    const kept = new Set(drawn.map((route) => linkKey(route.from, route.to)))
    const past = original && layers.has("original") ? planRoutes(original).filter((route) => !kept.has(linkKey(route.from, route.to))) : []
    if (ghosts.size || past.length) {
        const tree = planTree(merged)
        const touched = new Set([...ghosts.keys(), ...past.flatMap((route) => [route.from, route.to])].flatMap((id) => (tree.byId.has(id) ? [tree.byId.get(id)!.parentId] : [])))
        const paths = new Map(current.paths.map((path) => [linkKey(path.from, path.to), path]))
        const connect = (from: string, to: string, label = "") => {
            const key = linkKey(from, to)
            if (from === to || paths.has(key) || !tree.byId.has(from) || !tree.byId.has(to)) return false
            paths.set(key, { id: key, from, to, label })
            return true
        }
        // A ordem que o plano já tinha vira ligação desenhada: o item novo entra ao lado dela, e não no meio.
        for (const parentId of touched) for (const [to, from] of siblingSources(draft.tree.childrenOf(parentId), drawn, draft.tree)) for (const id of from) if (!kept.has(linkKey(id, to))) connect(id, to)
        if (original && layers.has("original")) {
            const before = planTree(original)
            const routes = planRoutes(original)
            for (const route of past) if (connect(route.from, route.to, route.label)) links.set(linkKey(route.from, route.to), "original")
            for (const parentId of new Set(original.nodes.map((node) => node.parentId)))
                for (const [to, from] of siblingSources(before.childrenOf(parentId), routes, before))
                    for (const id of from) if ((ghosts.has(id) || ghosts.has(to)) && connect(id, to)) links.set(linkKey(id, to), "original")
        }
        // A história andou para trás no roteiro: a ordem da noite está no painel, e uma volta desenhada diria outra coisa.
        for (const { from, to } of forward) if (tree.positionOf(from) < tree.positionOf(to) && (connect(from, to) || paths.has(linkKey(from, to)))) links.set(linkKey(from, to), "lived")
        merged.paths = [...paths.values()]
    }

    const lived = new Set([...trail.map((row) => row.nodeId), ...Object.entries(source.states).flatMap(([id, state]) => (state === "lived" ? [id] : []))])
    const returns = new Set(source.divergences.flatMap((row) => (row.kind === "branch" && row.otherId ? [nodeOf(row.otherId)] : [])))
    return { content: layers.has("current") ? merged : withoutCurrent(merged, original, layers, ghosts, lived), ghosts, lived, links, returns, trail }
}

/** Sem a camada atual, só fica o que as outras contam, com os lugares onde está. */
function withoutCurrent(content: PlanContent, original: Pick<PlanContent, "nodes"> | null, layers: ReadonlySet<CompareLayer>, ghosts: ReadonlyMap<string, GhostKind>, lived: ReadonlySet<string>): PlanContent {
    const tree = planTree(content)
    const before = new Set(layers.has("original") ? original?.nodes.map((node) => node.id) : [])
    const own = content.nodes.filter((node) => before.has(node.id) || ghosts.has(node.id) || (layers.has("lived") && lived.has(node.id)))
    const kept = new Set(own.flatMap((node) => [node.id, ...tree.ancestorsOf(node.id).map((other) => other.id)]))
    const nodes = content.nodes.filter((node) => kept.has(node.id)).map((node) => ({ ...node, order: tree.childrenOf(node.parentId).filter((other) => kept.has(other.id)).findIndex((other) => other.id === node.id) }))
    return { ...content, nodes, paths: content.paths.filter((path) => kept.has(path.from) && kept.has(path.to)), currentNodeId: content.currentNodeId && kept.has(content.currentNodeId) ? content.currentNodeId : null }
}

/** Onde cada divergência aparece no roteiro comparado; `null`, quando o plano na tela não tem lugar para ela. */
export function anchorOf(divergence: Pick<Divergence, "kind" | "unitId" | "factIds" | "nightId">, { content, trail }: Pick<Comparison, "content" | "trail">, source: Pick<CompareSource, "pieces" | "nights">): string | null {
    const alive = new Set(content.nodes.map((node) => node.id))
    const own = (id: string | null | undefined) => (id && alive.has(id) ? id : null)
    const improvised = divergence.factIds.map((id) => own(improvisedId(id))).find(Boolean)
    if (divergence.kind === "branch" && improvised) return improvised
    const unit = own(source.pieces.find((piece) => piece.id === divergence.unitId)?.nodeId ?? divergence.unitId)
    if (unit || improvised) return unit ?? improvised!
    const session = own(source.nights.find((night) => night.id === divergence.nightId)?.sessionId)
    return session ?? own(trail.findLast((row) => row.step.nightId === divergence.nightId)?.nodeId)
}

/** Tudo o que uma divergência liga: a causa, os passos do caminho e os efeitos. */
export function chainOf(divergence: Divergence, comparison: Pick<Comparison, "content" | "trail">, source: Pick<CompareSource, "pieces" | "nights">): Set<string> {
    const alive = new Set(comparison.content.nodes.map((node) => node.id))
    const pieces = new Map(source.pieces.map((piece) => [piece.id, piece.nodeId]))
    const ids = [divergence.unitId, divergence.otherId, ...divergence.factIds.map(improvisedId), ...divergence.affected.flatMap((row) => [row.unitId, ...row.chain.map((step) => step.unitId)])]
    return new Set([anchorOf(divergence, comparison, source), ...ids.map((id) => id && (pieces.get(id) ?? id))].filter((id): id is string => !!id && alive.has(id)))
}

export interface DivergenceFilter {
    kind: DivergenceKind | null
    relevance: Relevance | null
    impact: Impact | null
    /** Capítulo da causa ou de um item afetado. */
    chapter: string | null
    /** Situação do item de que se fala. */
    state: UnitState | null
}
export const NO_FILTER: DivergenceFilter = { kind: null, relevance: null, impact: null, chapter: null, state: null }
export const isFiltering = (filter: DivergenceFilter) => Object.values(filter).some(Boolean)

/** As que passam no filtro. As descartadas só entram a pedido. */
export function filterDivergences(source: Pick<CompareSource, "divergences" | "states" | "pieces" | "nights">, filter: DivergenceFilter, comparison: Pick<Comparison, "content" | "trail">, { dismissed = false, entity = null as string | null, about = null as ReadonlySet<string> | null } = {}): Divergence[] {
    const tree = planTree(comparison.content)
    return source.divergences.filter((row) => {
        if (!dismissed && row.verdict === "dismissed") return false
        if (filter.kind && row.kind !== filter.kind) return false
        if (filter.relevance && row.relevance !== filter.relevance) return false
        if (filter.impact && row.impact !== filter.impact && !row.affected.some((item) => item.impact === filter.impact)) return false
        if (filter.state && (row.unitId ? source.states[row.unitId] : undefined) !== filter.state) return false
        if (!filter.chapter && !entity) return true
        const ids = [...chainOf(row, comparison, source)]
        if (filter.chapter && !ids.some((id) => id === filter.chapter || tree.ancestorsOf(id).some((node) => node.id === filter.chapter))) return false
        return !entity || row.entryId === entity || ids.some((id) => about?.has(id))
    })
}

/** Quantas divergências cada item mostra: as dele e, quando o que está dentro não aparece, as de dentro. */
export function countMarks(anchors: ReadonlyMap<string, readonly Divergence[]>, tree: PlanTree): Map<string, { own: readonly Divergence[]; inside: number }> {
    const marks = new Map<string, { own: readonly Divergence[]; inside: number }>()
    const add = (id: string, own: readonly Divergence[], inside: number) => {
        const known = marks.get(id)
        marks.set(id, { own: known?.own.length ? known.own : own, inside: (known?.inside ?? 0) + inside })
    }
    for (const [id, list] of anchors) {
        add(id, list, list.length)
        for (const node of tree.ancestorsOf(id)) add(node.id, [], list.length)
    }
    return marks
}

