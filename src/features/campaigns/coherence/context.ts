import { detectDivergences } from "../divergence/detect"
import { isBroken, planGraph, reachableFrom, type PlanGraph } from "../divergence/graph"
import { JOURNAL_STATUS_LABELS } from "../journal/constants"
import { impossibleNodes } from "../plan/reachability"
import { hasHappened } from "../plan/view"
import { subjectLabel } from "../reconcile/patch"
import type { Target } from "../reconcile/types"
import { quote } from "./text"
import type { CoherenceBase, Entry, Evidence } from "./types"

/** O que as regras têm em comum (DND-143): o que ainda pode acontecer, quem está disponível e quem tem papel em cada lugar. Módulo puro. */
export interface Context extends CoherenceBase {
    graph: PlanGraph
    /** Itens do plano que não têm mais como acontecer, com o primeiro motivo. */
    closed: ReadonlyMap<string, Closing>
    /** O que está preparado, ainda não foi jogado e ainda pode acontecer. */
    ahead: readonly Target[]
}
/** `skipped`: o mestre pulou; `path`: a história seguiu por outro lado; `requires`: exige algo fechado; `inside`: fica num lugar fechado; `loop`: dependência em círculo. */
export interface Closing {
    why: "skipped" | "path" | "requires" | "inside" | "loop"
    /** O item que o fechou. */
    by: string | null
}

/** Tudo o que caiu. Cresce até parar: uma volta nas dependências não repete ninguém. */
function closedIn({ board, divergence }: CoherenceBase, graph: PlanGraph): Map<string, Closing> {
    const { tree } = graph
    const past = (id: string) => board.table.done.has(id) || hasHappened(tree.byId.get(id), board.lived)
    const closed = new Map<string, Closing>()
    const paths = new Set<string>()
    const close = (id: string, closing: Closing) => {
        if (closed.has(id) || past(id)) return false
        closed.set(id, closing)
        return true
    }
    for (const id of board.table.skipped) if (tree.byId.has(id)) close(id, { why: "skipped", by: null })
    for (const row of detectDivergences(divergence).divergences) {
        // Um caminho que ficou para trás e que o plano de hoje ainda tem como a outra saída.
        if (row.kind !== "substitution" || !row.unitId || !row.otherId || row.verdict === "dismissed" || !row.affected.length || !tree.byId.has(row.unitId)) continue
        if (close(row.unitId, { why: "path", by: row.otherId })) paths.add(row.unitId)
    }
    for (const id of impossibleNodes(board.content)) close(id, { why: "loop", by: null })
    for (let before = -1; before !== closed.size; ) {
        before = closed.size
        for (const node of tree.sequence) {
            if (closed.has(node.id)) continue
            const parent = node.parentId && closed.has(node.parentId) ? node.parentId : null
            if (parent) {
                if (close(node.id, { why: "inside", by: parent }) && paths.has(parent)) paths.add(node.id)
                continue
            }
            const broken = node.requires.map((group) => ({ ...group, nodeIds: group.nodeIds.filter((id) => tree.byId.has(id)) })).find((group) => group.nodeIds.length && isBroken(group, closed))
            if (broken) close(node.id, { why: "requires", by: broken.nodeIds.find((id) => closed.has(id)) ?? null })
            // Só se chegava aqui pelo caminho que ficou para trás.
            const sources = graph.sources.get(node.id) ?? []
            if (sources.length && sources.every((id) => paths.has(id)) && close(node.id, { why: "path", by: closed.get(sources[0]!)?.by ?? null })) paths.add(node.id)
        }
    }
    return closed
}

export function contextOf(base: CoherenceBase): Context {
    const graph = planGraph(base.board.content, base.divergence.pieces)
    const closed = closedIn(base, graph)
    const ahead = [...base.targets.values()].filter(({ hold, nodeId }) => hold !== "played" && hold !== "fighting" && !closed.has(nodeId))
    return { ...base, graph, closed, ahead }
}

export const isBeing = (entry: Entry | undefined): entry is Entry => entry?.kind === "npc" || entry?.kind === "character"
export const isGone = (entry: Entry | undefined): entry is Entry => isBeing(entry) && (entry.status === "dead" || entry.status === "missing")
/** Quem está fora da história é a causa de tudo o que falta por causa dele. */
export const statusRoot = (entry: Pick<Entry, "id">) => `status:${entry.id}`
/** "morreu, segundo o diário". A simulação troca esta frase pela condicional. */
export const fateOf = ({ status }: Pick<Entry, "status">) => `${status === "dead" ? "morreu" : "desapareceu"}, segundo o diário`
export const statusTitle = (entry: Pick<Entry, "title" | "status">) => `${entry.title} ${fateOf(entry)}`
export const statusEvidence = ({ id, title, status }: Pick<Entry, "id" | "title" | "status">): Evidence => ({ kind: "entry", id, label: `Diário: ${title}`, text: `Situação: ${status ? JOURNAL_STATUS_LABELS[status] : "sem registro"}.` })

export const labelOf = (target: Target) => `${subjectLabel(target.subject)} ${quote(target.title)}`
/** "Pista “O selo”, em “O porto”". */
export function whereOf({ graph }: Context, target: Target): string {
    const place = target.scene && target.scene.id !== target.id ? target.scene : target.kind === "node" ? null : graph.tree.byId.get(target.nodeId)
    return `${labelOf(target)}${place ? `, em ${quote(place.title)}` : ""}`
}
export const targetEvidence = (context: Context, target: Target, text: string): Evidence => ({ kind: "target", id: target.id, label: whereOf(context, target), text })

export interface Role {
    entryId: string
    /** Lido depois do nome: "participa de…". */
    how: string
    /** A própria pista ou recompensa fala de alguém: não é a presença dele. */
    source?: { text: string }
}
/** Quem precisa estar lá para o item acontecer como está escrito. Só ser citado no texto não conta. */
export function rolesOf({ subject }: Pick<Target, "subject">): Role[] {
    const roles: Role[] = []
    if (subject.kind === "node") roles.push(...subject.node.involved.map((entryId) => ({ entryId, how: "está entre os envolvidos" })))
    else if (subject.kind === "brief") {
        const { block } = subject
        if (block.entryId && block.section === "role") roles.push({ entryId: block.entryId, how: "tem um papel" })
        roles.push(...block.ways.flatMap((way) => (way.entryId ? [{ entryId: way.entryId, how: "é a fonte de uma das formas de chegar lá", source: { text: way.text } }] : [])))
    } else {
        const { content } = subject
        if (content.kind === "npc" && content.ref?.type === "entry") roles.push({ entryId: content.ref.id, how: "aparece em cena" })
        if (content.kind === "encounter") roles.push(...content.participants.flatMap((row) => (row.ref?.type === "entry" ? [{ entryId: row.ref.id, how: "participa do encontro" }] : [])))
        if (content.kind === "clue") roles.push(...content.ways.flatMap((way) => (way.source?.type === "entry" ? [{ entryId: way.source.id, how: "é a fonte de uma das formas de descobrir", source: { text: way.text } }] : [])))
    }
    return [...new Map(roles.map((role) => [`${role.entryId}:${role.how}`, role])).values()]
}

/** Estes dois lugares ficam em saídas diferentes do mesmo ponto: só um deles acontece. */
export function areExclusive({ graph }: Context, a: string, b: string): boolean {
    const line = (id: string) => new Set([id, ...graph.tree.ancestorsOf(id).map((node) => node.id)])
    const [mine, its] = [line(a), line(b)]
    return graph.forks.some(({ targets }) => {
        const sides = (own: ReadonlySet<string>) => targets.filter((target) => own.has(target) || [...reachableFrom(target, graph.next)].some((id) => own.has(id)))
        const [left, right] = [sides(mine), sides(its)]
        return left.length > 0 && right.length > 0 && !left.some((id) => right.includes(id))
    })
}
