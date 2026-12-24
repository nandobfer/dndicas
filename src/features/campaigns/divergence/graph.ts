import type { PlanRequirement } from "../plan/schema"
import { planRoutes, planTree, siblingFlow, type PlanTree } from "../plan/tree"
import type { PlanContent, PlanNode } from "../plan/types"
import { entriesOf } from "../plan/view"
import type { PlanPiece, UnitKind } from "./types"

/** O plano como grafo de itens e trechos (DND-133): quem está onde, quem depende de quem e quem cita quem. Módulo puro. */

export interface Unit {
    id: string
    kind: UnitKind
    title: string
    text: string
    /** Item do plano: ele mesmo ou, num trecho, onde o trecho está. */
    nodeId: string
    node: PlanNode | null
    piece: PlanPiece | null
    entryIds: readonly string[]
    /** Há algo pronto que o mestre pode precisar rever. */
    prepared: boolean
}

export interface PlanGraph {
    tree: PlanTree
    units: ReadonlyMap<string, Unit>
    /** Quem exige cada item, com o grupo da exigência. */
    needing: ReadonlyMap<string, { unitId: string; group: PlanRequirement }[]>
    /** Quem vem depois de cada item: rotas desenhadas e, entre sessões ou capítulos, a ordem do plano. */
    next: ReadonlyMap<string, string[]>
    sources: ReadonlyMap<string, string[]>
    /** Pontos que se separam: de onde saem e os destinos possíveis. */
    forks: { from: string; targets: string[] }[]
    /** Sessões que preveem cada situação ou marco. */
    coveredBy: ReadonlyMap<string, string[]>
    /** Quem cita cada entrada do diário. */
    citing: ReadonlyMap<string, string[]>
}

const push = <V>(map: Map<string, V[]>, key: string, value: V) => {
    const list = map.get(key)
    if (list) list.push(value)
    else map.set(key, [value])
}

export function planGraph(content: Pick<PlanContent, "nodes" | "paths">, pieces: readonly PlanPiece[] = []): PlanGraph {
    const tree = planTree(content)
    const units = new Map<string, Unit>()
    const written = new Set(pieces.map((piece) => piece.nodeId))
    for (const node of tree.sequence) units.set(node.id, { id: node.id, kind: node.kind, title: node.title, text: node.summary, nodeId: node.id, node, piece: null, entryIds: entriesOf({ ...node, brief: node.brief.filter((block) => block.section !== "situation") }), prepared: node.status === "prepared" || node.brief.length > 0 || written.has(node.id) })
    for (const piece of pieces) if (tree.byId.has(piece.nodeId)) units.set(piece.id, { id: piece.id, kind: piece.kind, title: piece.title, text: piece.text, nodeId: piece.nodeId, node: null, piece, entryIds: piece.entryIds, prepared: true })

    const needing = new Map<string, { unitId: string; group: PlanRequirement }[]>()
    const coveredBy = new Map<string, string[]>()
    const citing = new Map<string, string[]>()
    for (const unit of units.values()) {
        for (const group of unit.node?.requires ?? []) for (const id of new Set(group.nodeIds)) push(needing, id, { unitId: unit.id, group })
        for (const id of new Set(unit.piece?.requires ?? [])) if (units.has(id)) push(needing, id, { unitId: unit.id, group: { mode: "all", nodeIds: [id] } })
        for (const cover of unit.node?.session?.covers ?? []) push(coveredBy, cover.id, unit.id)
        for (const id of new Set(unit.entryIds)) push(citing, id, unit.id)
    }

    const routes = planRoutes(content)
    const links = new Map<string, Set<string>>()
    const link = (from: string, to: string) => links.set(to, (links.get(to) ?? new Set()).add(from))
    for (const route of routes) if (!tree.ancestorsOf(route.to).some((node) => node.id === route.from)) link(route.from, route.to)
    const parents = new Set(content.nodes.map((node) => node.parentId))
    for (const parent of parents) {
        const { sources } = siblingFlow(tree.childrenOf(parent), routes, tree)
        // Entre cenas a ordem é só sugestão da noite; entre sessões e capítulos, ela diz o que vem depois.
        for (const [id, from] of sources) if (["session", "chapter"].includes(tree.byId.get(id)!.kind)) for (const source of from) link(source, id)
    }
    const next = new Map<string, string[]>()
    const sources = new Map([...links].map(([to, from]): [string, string[]] => [to, [...from]]))
    for (const [to, from] of sources) for (const id of from) push(next, id, to)

    const forks = new Map<string, Set<string>>()
    const fork = (from: string, to: string) => forks.set(from, (forks.get(from) ?? new Set()).add(to))
    for (const node of content.nodes) for (const choice of node.milestone?.choices ?? []) if (choice.targetId && tree.byId.has(choice.targetId)) fork(node.id, choice.targetId)
    for (const path of content.paths) if (path.label && tree.byId.has(path.from) && tree.byId.has(path.to)) fork(path.from, path.to)

    return { tree, units, needing, next, sources, coveredBy, citing, forks: [...forks].flatMap(([from, targets]) => (targets.size > 1 ? [{ from, targets: [...targets] }] : [])) }
}

/** O item e quem o contém, do mais próximo à raiz. */
export const lineageOf = (tree: PlanTree, nodeId: string): PlanNode[] => {
    const node = tree.byId.get(nodeId)
    return node ? [node, ...tree.ancestorsOf(nodeId)] : []
}
export const holderOf = (tree: PlanTree, nodeId: string, kind: "session" | "chapter"): PlanNode | undefined => lineageOf(tree, nodeId).find((node) => node.kind === kind)

/** Tudo a que se chega a partir de um item. Uma volta no caminho para no primeiro repetido. */
export function reachableFrom(start: string, next: ReadonlyMap<string, readonly string[]>): Set<string> {
    const seen = new Set<string>([start])
    for (const id of seen) for (const other of next.get(id) ?? []) seen.add(other)
    seen.delete(start)
    return seen
}

/** A exigência deixou de poder ser cumprida: "todas" perde com uma só; "qualquer uma", só quando nenhuma resta. */
export const isBroken = (group: PlanRequirement, closed: Pick<ReadonlySet<string>, "has">) => (group.mode === "all" ? group.nodeIds.some((id) => closed.has(id)) : group.nodeIds.every((id) => closed.has(id)))
