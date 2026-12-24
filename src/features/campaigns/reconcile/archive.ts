import type { PlanCommand, PlanPath, PlanRequirement } from "../plan/schema"
import { planTree } from "../plan/tree"
import type { PlanContent, PlanNode } from "../plan/types"

/** Arquivar uma cena (DND-134): ela sai do plano com o que apontava para ela, e pode voltar ao mesmo lugar. Módulo puro. */

export interface CutLinks {
    paths: PlanPath[]
    /** `left`: a dependência como ficou sem a cena. */
    requires: { nodeId: string; groups: PlanRequirement[]; left: PlanRequirement[] }[]
    choices: { nodeId: string; choiceId: string; targetId: string }[]
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function cutLinks(content: Pick<PlanContent, "nodes" | "paths">, ids: ReadonlySet<string>): CutLinks {
    const rest = content.nodes.filter((node) => !ids.has(node.id))
    return {
        paths: content.paths.filter((path) => ids.has(path.from) || ids.has(path.to)),
        requires: rest.flatMap((node) => {
            const left = node.requires.map((group) => ({ ...group, nodeIds: group.nodeIds.filter((id) => !ids.has(id)) })).filter((group) => group.nodeIds.length)
            return same(left, node.requires) ? [] : [{ nodeId: node.id, groups: node.requires, left }]
        }),
        choices: rest.flatMap((node) => (node.milestone?.choices ?? []).flatMap((choice) => (choice.targetId && ids.has(choice.targetId) ? [{ nodeId: node.id, choiceId: choice.id, targetId: choice.targetId }] : []))),
    }
}

/** O que mais muda ao arquivar, para o mestre ler antes de aceitar. */
export function archiveEffects(content: Pick<PlanContent, "nodes" | "paths">, id: string): string[] {
    const tree = planTree(content)
    const ids = new Set(tree.subtreeOf(id).map((node) => node.id))
    const { paths, requires, choices } = cutLinks(content, ids)
    const name = (nodeId: string) => `“${tree.byId.get(nodeId)?.title ?? "item"}”`
    const inside = ids.size - 1
    return [
        ...(inside ? [`${inside === 1 ? "Um item dentro dela sai" : `${inside} itens dentro dela saem`} junto.`] : []),
        ...requires.map((row) => `${name(row.nodeId)} deixa de depender desta cena.`),
        ...paths.map((path) => `O caminho de ${name(path.from)} para ${name(path.to)} sai do plano.`),
        ...choices.map((row) => `Uma escolha de ${name(row.nodeId)} fica sem destino.`),
    ]
}

interface Alive {
    entries: ReadonlySet<string>
    resources: ReadonlySet<string>
}
/** O que o item leva ao voltar ou ser copiado; o que não existe mais na campanha fica de fora. */
const carried = (node: PlanNode, content: PlanContent, { entries, resources }: Alive) => ({
    title: node.title,
    summary: node.summary,
    status: node.status,
    arcIds: node.arcIds.filter((id) => content.arcs.some((arc) => arc.id === id)),
    involved: node.involved.filter((id) => entries.has(id)),
    sceneId: node.sceneId && resources.has(node.sceneId) ? node.sceneId : null,
    imageId: node.imageId && resources.has(node.imageId) ? node.imageId : null,
})
const milestoneOf = (node: PlanNode, alive: Alive, target: (id: string) => string | null) => {
    const clause = <T extends { entryIds: string[] }>(row: T): T => ({ ...row, entryIds: row.entryIds.filter((id) => alive.entries.has(id)) })
    return node.milestone && { conditions: node.milestone.conditions.map(clause), consequences: node.milestone.consequences.map(clause), choices: node.milestone.choices.map((row) => ({ ...clause(row), targetId: row.targetId && target(row.targetId) })) }
}

/** Devolve a cena ao plano, com o que apontava para ela e ainda não foi mudado. O que o mestre ligou de outro jeito depois fica como está. */
export function restoreCommands(content: PlanContent, nodes: readonly PlanNode[], links: CutLinks, alive: Alive): PlanCommand[] {
    const ids = new Set([...content.nodes, ...nodes].map((node) => node.id))
    const byId = new Map(content.nodes.map((node) => [node.id, node]))
    const exists = (id: string) => (ids.has(id) ? id : null)
    const groups = (list: readonly PlanRequirement[]) => list.map((group) => ({ ...group, nodeIds: group.nodeIds.filter((id) => ids.has(id)) })).filter((group) => group.nodeIds.length)
    return [
        ...nodes.map((node): PlanCommand => ({ type: "add", id: node.id, kind: node.kind, parentId: node.parentId, index: node.order, changes: carried(node, content, alive) })),
        ...nodes.flatMap((node): PlanCommand[] => {
            const requires = groups(node.requires)
            const milestone = milestoneOf(node, alive, exists)
            const entryId = node.entryId && alive.entries.has(node.entryId) ? node.entryId : null
            return requires.length || milestone || entryId ? [{ type: "update", id: node.id, changes: { requires, entryId, ...(milestone ? { milestone } : {}) } }] : []
        }),
        ...links.requires.flatMap((row): PlanCommand[] => {
            const node = byId.get(row.nodeId)
            return node && same(node.requires, row.left) ? [{ type: "update", id: node.id, changes: { requires: groups(row.groups) } }] : []
        }),
        ...[...new Set(links.choices.map((row) => row.nodeId))].flatMap((nodeId): PlanCommand[] => {
            const node = byId.get(nodeId)
            const back = new Map(links.choices.map((row) => [row.choiceId, row.targetId]))
            if (!node?.milestone?.choices.some((choice) => !choice.targetId && back.has(choice.id))) return []
            return [{ type: "update", id: nodeId, changes: { milestone: { ...node.milestone, choices: node.milestone.choices.map((choice) => ({ ...choice, targetId: choice.targetId ?? back.get(choice.id) ?? null })) } } }]
        }),
        ...links.paths.flatMap((path): PlanCommand[] => (ids.has(path.from) && ids.has(path.to) && !content.paths.some((other) => other.id === path.id || (other.from === path.from && other.to === path.to)) ? [{ type: "connect", path }] : [])),
    ]
}

/** Uma cópia da cena em outra sessão, com ids novos e os mesmos recursos. Dependências e caminhos são do lugar de origem e não vêm. */
export function copyCommands(content: PlanContent, nodes: readonly PlanNode[], sessionId: string, index: number | null, newId: ReadonlyMap<string, string>, alive: Alive): PlanCommand[] {
    return nodes.map((node, i): PlanCommand => {
        const milestone = milestoneOf(node, alive, () => null)
        return { type: "add", id: newId.get(node.id)!, kind: node.kind, parentId: i ? newId.get(node.parentId!)! : sessionId, index: i ? null : index, changes: { ...carried(node, content, alive), status: "prepared", ...(milestone ? { milestone } : {}) } }
    })
}
