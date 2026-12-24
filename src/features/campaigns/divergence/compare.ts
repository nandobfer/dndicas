import { PLAN_PARENTS, type PlanKind } from "../plan/constants"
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

/**
 * O que não é do plano atual e só existe na comparação: um improviso vivido, um item vivido que depois saiu do plano, ou um item como
 * o plano original o tinha (removido desde então ou, numa cópia, com outro nome ou em outro lugar).
 */
export type GhostKind = "improvised" | "removed" | "original"

export const linkKey = (from: string, to: string) => `${from}>${to}`
const PREFIX = "fato:"
/** Item de mentira que conta um improviso. */
export const improvisedId = (factId: string) => `${PREFIX}${factId}`
const COPY = "original:"
/** Cópia de um item que continua no plano, no lugar e com o nome que tinha no original. */
export const originalCopyId = (id: string) => `${COPY}${id}`
/** O item do plano atual de que a cópia fala. */
export const copiedFrom = (id: string) => (id.startsWith(COPY) ? id.slice(COPY.length) : null)

type Base = Pick<PlanContent, "nodes" | "paths">
type Links = Map<string, "lived" | "original">
export interface Comparison {
    content: PlanContent
    ghosts: ReadonlyMap<string, GhostKind>
    /** Vividos na comparação, com as correções do mestre. */
    lived: ReadonlySet<string>
    /** Ligações que não são do plano atual, ou que a história percorreu. */
    links: ReadonlyMap<string, "lived" | "original">
    /** Onde a história voltou ao que estava previsto, depois de um desvio. */
    returns: ReadonlySet<string>
    /** Estão no roteiro só porque a história passou por ali: nenhuma outra camada ligada os tem. */
    livedOnly: ReadonlySet<string>
    /** Passos vividos, com o item em que cada um aparece. */
    trail: readonly { step: LivedStep; nodeId: string }[]
}
export type CompareSource = Pick<DivergencesDto, "steps" | "states" | "divergences" | "pieces" | "nights">

const ghost = (id: string, kind: PlanKind, title: string, parentId: string | null): PlanNode => ({ id, kind, parentId, order: 0, title, summary: "", status: "prepared", arcIds: [], involved: [], sceneId: null, imageId: null, entryId: null, requires: [], milestone: null, levels: null, brief: [], session: null })

/** Uma cópia do plano em que se pode pôr itens entre os outros. */
function draftOf(base: PlanContent) {
    const tree = planTree(base)
    const byId = new Map(tree.byId)
    const children = new Map<string | null, PlanNode[]>()
    for (const parent of new Set([null, ...base.nodes.map((node) => node.parentId)])) children.set(parent, [...tree.childrenOf(parent)])
    /** O item e os lugares onde ele está, do mais próximo à raiz. */
    const lineOf = (id: string): PlanNode[] => {
        const list: PlanNode[] = []
        for (let node = byId.get(id); node; node = byId.get(node.parentId ?? "")) list.push(node)
        return list
    }
    return {
        /** O plano antes de ganhar itens. */
        tree,
        byId: byId as ReadonlyMap<string, PlanNode>,
        lineOf,
        first: () => children.get(null)?.[0],
        /** Quem, entre os filhos de `parentId`, é o item ou o contém. */
        holderIn: (id: string, parentId: string | null) => lineOf(id).find((node) => node.parentId === parentId)?.id ?? null,
        insert(node: PlanNode, after: string | null) {
            const list = children.get(node.parentId) ?? []
            list.splice(after === null ? 0 : list.findIndex((other) => other.id === after) + 1, 0, node)
            children.set(node.parentId, list)
            byId.set(node.id, node)
        },
        nodes: () => [...children.values()].flatMap((list) => list.map((node, order) => (node.order === order ? node : { ...node, order }))),
    }
}
type Draft = ReturnType<typeof draftOf>

/** Os que mantiveram a ordem entre si: a maior sequência que ainda cresce. O resto mudou de lugar. */
function steady(ids: readonly string[], positionOf: (id: string) => number): Set<string> {
    const best: { size: number; previous: number }[] = []
    let last = -1
    ids.forEach((id, i) => {
        best[i] = { size: 1, previous: -1 }
        for (let j = 0; j < i; j++) if (positionOf(ids[j]!) < positionOf(id) && best[j]!.size + 1 > best[i]!.size) best[i] = { size: best[j]!.size + 1, previous: j }
        if (last < 0 || best[i]!.size > best[last]!.size) last = i
    })
    const kept = new Set<string>()
    for (let i = last; i >= 0; i = best[i]!.previous) kept.add(ids[i]!)
    return kept
}

/**
 * Põe o plano original ao lado do atual. Quem tem o mesmo nome, no mesmo lugar e na mesma ordem é um item só; os outros aparecem
 * também como eram. Devolve em que item cada um do original aparece.
 */
function restoreOriginal(draft: Draft, before: PlanTree, current: PlanContent, ghosts: Map<string, GhostKind>): Map<string, string> {
    const { byId: now, positionOf } = draft.tree
    const arcs = new Set(current.arcs.map((arc) => arc.id))
    const still = new Map<string | null, Set<string>>()
    const alike = (node: PlanNode) => {
        const other = now.get(node.id)
        return other?.parentId === node.parentId && other.title === node.title && other.kind === node.kind
    }
    const unchanged = ({ id, parentId }: PlanNode) => {
        if (!still.has(parentId)) still.set(parentId, steady(before.childrenOf(parentId).filter(alike).map((node) => node.id), positionOf))
        return still.get(parentId)!.has(id)
    }
    const shown = new Map<string, string>()
    for (const node of before.sequence) {
        if (unchanged(node)) {
            shown.set(node.id, node.id)
            continue
        }
        const copy = now.has(node.id)
        const id = copy ? originalCopyId(node.id) : node.id
        const parentId = node.parentId && shown.get(node.parentId)!
        const siblings = before.childrenOf(node.parentId)
        const previous = siblings.slice(0, siblings.indexOf(node)).findLast((other) => draft.byId.get(shown.get(other.id)!)?.parentId === parentId)
        // A cópia só diz onde o item ficava: o que aconteceu com ele está no do plano atual.
        draft.insert({ ...node, id, parentId, entryId: copy ? null : node.entryId, arcIds: node.arcIds.filter((arc) => arcs.has(arc)) }, previous ? shown.get(previous.id)! : null)
        shown.set(node.id, id)
        ghosts.set(id, "original")
    }
    return shown
}

/** O caminho de um plano: as rotas desenhadas e a ordem que ele segue sem elas. */
function linksOf(plan: Base, tree: PlanTree) {
    const routes = planRoutes(plan)
    const links = new Map(routes.map(({ from, to, label }) => [linkKey(from, to), { from, to, label, within: null as PlanKind | null }]))
    for (const parentId of new Set(plan.nodes.map((node) => node.parentId)))
        for (const [to, sources] of siblingSources(tree.childrenOf(parentId), routes, tree)) for (const from of sources) if (!links.has(linkKey(from, to))) links.set(linkKey(from, to), { from, to, label: "", within: parentId === null ? null : tree.byId.get(parentId)!.kind })
    return links
}

/** Conta a história sobre o roteiro: o que ele não tem entra ao lado do que veio antes. */
function tellStory(draft: Draft, current: PlanContent, source: CompareSource, nodeOf: (unitId: string) => string, ghosts: Map<string, GhostKind>, insert: boolean) {
    const plan = planTree(current)
    const trail: Comparison["trail"][number][] = []
    const forward: { from: string; to: string }[] = []
    let last: string | null = null
    /** O passo anterior, quando ele não é do plano: a história volta dele para o próximo. */
    let loose: PlanNode | null = null
    const place = (node: PlanNode) => {
        const near = loose && draft.holderIn(loose.id, node.parentId)
        const previous = near ?? (last && draft.holderIn(last, node.parentId))
        draft.insert(node, previous)
        if (previous) forward.push({ from: previous, to: node.id })
    }
    const parentFor = (kind: PlanKind, step: LivedStep) => {
        const around = [step.sessionId ? draft.byId.get(step.sessionId) : undefined, ...(loose ? draft.lineOf(loose.id).slice(1) : []), ...(last ? draft.lineOf(last) : []), draft.first()]
        return around.find((node) => node && PLAN_PARENTS[kind].includes(node.kind))?.id ?? null
    }
    /** Refaz os lugares que faltam, da raiz ao item. Falso: não há onde pôr. */
    const rebuild = (line: readonly (PlanNode | LivedStep["gone"][number])[], step: LivedStep) => {
        let parentId: string | null = null
        for (const part of line.toReversed()) {
            if (!draft.byId.has(part.id)) {
                parentId ??= parentFor(part.kind, step)
                if (!PLAN_PARENTS[part.kind].includes(parentId === null ? null : draft.byId.get(parentId)!.kind)) return false
                if ("order" in part) place({ ...part, parentId })
                else {
                    place(ghost(part.id, part.kind, part.title, parentId))
                    ghosts.set(part.id, "removed")
                }
            }
            parentId = part.id
        }
        return true
    }
    for (const step of source.steps) {
        const home = step.unitId && (step.gone[0]?.id ?? nodeOf(step.unitId))
        if (home) {
            const known = draft.byId.has(home)
            if (!known && (!insert || !rebuild(plan.byId.has(home) ? [plan.byId.get(home)!, ...plan.ancestorsOf(home)] : step.gone, step))) continue
            // Vivido e fora do plano de hoje: já não é só do original.
            if (insert && ghosts.get(home) === "original") ghosts.set(home, "removed")
            if (known && loose) {
                for (const from of draft.lineOf(loose.id).filter((node) => ghosts.has(node.id))) {
                    const back = draft.holderIn(home, from.parentId)
                    if (!back) continue
                    if (back !== from.id) forward.push({ from: from.id, to: back })
                    break
                }
            }
            trail.push({ step, nodeId: home })
            last = home
            loose = known ? null : draft.byId.get(home)!
            continue
        }
        if (!step.improvised || !insert) continue
        rebuild(step.gone, step)
        const parentId = parentFor("scene", step)
        // Sem nenhum capítulo não há onde pôr: o improviso continua na lista das divergências.
        if (!parentId) continue
        const node = ghost(improvisedId(step.factId ?? step.id), "scene", step.title, parentId)
        place(node)
        ghosts.set(node.id, "improvised")
        trail.push({ step, nodeId: node.id })
        loose = node
    }
    return { trail, forward }
}

export function compareTimelines(current: PlanContent, original: Base | null, source: CompareSource, layers: ReadonlySet<CompareLayer>): Comparison {
    const past = layers.has("original") ? original : null
    // Sem a camada atual, o roteiro é o próprio plano original, como ele foi salvo.
    const base = past && !layers.has("current") ? originalPlan(past, current) : current
    const draft = draftOf(base)
    const ghosts = new Map<string, GhostKind>()
    const links: Links = new Map()
    const pieces = new Map(source.pieces.map((piece) => [piece.id, piece.nodeId]))
    const nodeOf = (unitId: string) => pieces.get(unitId) ?? unitId

    const before = past && planTree(past)
    const own = linksOf(base, draft.tree)
    let was: { from: string; to: string; label: string }[] = []
    if (past && before && base === current) {
        const shown = restoreOriginal(draft, before, current, ghosts)
        was = [...linksOf(past, before).values()].flatMap(({ from, to, label, within }) => {
            const link = { from: shown.get(from)!, to: shown.get(to)!, label }
            // Os acontecimentos de uma cena são uma lista: a ordem deles se lê sem linhas.
            return own.has(linkKey(link.from, link.to)) || (within === "scene" && !ghosts.has(link.from) && !ghosts.has(link.to)) ? [] : [link]
        })
    } else if (past) {
        const now = new Set(current.nodes.map((node) => node.id))
        for (const { id } of past.nodes) if (!now.has(id)) ghosts.set(id, "original")
    }
    const planned = new Set(draft.byId.keys())
    const { trail, forward } = tellStory(draft, current, source, nodeOf, ghosts, layers.has("lived"))

    const merged: PlanContent = { ...base, nodes: draft.byId.size > base.nodes.length ? draft.nodes() : base.nodes }
    if (draft.byId.size > base.nodes.length || was.length) {
        const tree = planTree(merged)
        const added = merged.nodes.filter((node) => !draft.tree.byId.has(node.id))
        const touched = new Set([...added.map((node) => node.parentId), ...was.flatMap((link) => [link.from, link.to]).map((id) => tree.byId.get(id)!.parentId)])
        const paths = new Map(base.paths.map((path) => [linkKey(path.from, path.to), path]))
        const drawn = planRoutes(base)
        const kept = new Set(drawn.map((route) => linkKey(route.from, route.to)))
        const connect = (from: string, to: string, label = "") => {
            const key = linkKey(from, to)
            if (from === to || paths.has(key) || !tree.byId.has(from) || !tree.byId.has(to)) return false
            paths.set(key, { id: key, from, to, label })
            return true
        }
        // A ordem que o plano já tinha vira ligação desenhada: o item novo entra ao lado dela, e não no meio.
        for (const parentId of touched) for (const [to, from] of siblingSources(draft.tree.childrenOf(parentId), drawn, draft.tree)) for (const id of from) if (!kept.has(linkKey(id, to))) connect(id, to)
        for (const { from, to, label } of was) if (connect(from, to, label)) links.set(linkKey(from, to), "original")
        // A história andou para trás no roteiro: a ordem da noite está no painel, e uma volta desenhada diria outra coisa.
        for (const { from, to } of forward) if (tree.positionOf(from) < tree.positionOf(to) && (connect(from, to) || paths.has(linkKey(from, to)))) links.set(linkKey(from, to), "lived")
        merged.paths = [...paths.values()]
    }

    const lived = new Set([...trail.map((row) => row.nodeId), ...Object.entries(source.states).flatMap(([id, state]) => (state === "lived" ? [id] : []))])
    const returns = new Set(source.divergences.flatMap((row) => (row.kind === "branch" && row.otherId ? [nodeOf(row.otherId)] : [])))
    const alone = !past && !layers.has("current")
    const content = alone ? onlyLived(merged, ghosts, lived) : merged
    return { content, ghosts, lived, links, returns, trail, livedOnly: new Set(content.nodes.flatMap(({ id }) => (alone || !planned.has(id) ? [id] : []))) }
}

/** O plano como foi salvo no original, com o que só o atual sabe dizer. */
function originalPlan({ nodes, paths }: Base, current: PlanContent): PlanContent {
    const arcs = new Set(current.arcs.map((arc) => arc.id))
    return { ...current, nodes: nodes.map((node) => ({ ...node, arcIds: node.arcIds.filter((id) => arcs.has(id)) })), paths, currentNodeId: nodes.some((node) => node.id === current.currentNodeId) ? current.currentNodeId : null }
}

/** Só com a camada vivida, fica o que aconteceu, com os lugares onde foi. */
function onlyLived(content: PlanContent, ghosts: ReadonlyMap<string, GhostKind>, lived: ReadonlySet<string>): PlanContent {
    const tree = planTree(content)
    const kept = new Set(content.nodes.filter((node) => ghosts.has(node.id) || lived.has(node.id)).flatMap((node) => [node.id, ...tree.ancestorsOf(node.id).map((other) => other.id)]))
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

