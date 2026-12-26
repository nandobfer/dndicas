import type { PlanContent, PlanIssue, PlanNode } from "./types"
import { planTree, type PlanTree } from "./tree"

/**
 * Dependências do plano (DND-126). Um item é alcançável quando o lugar onde ele está é alcançável e cada grupo de exigências
 * dele é satisfeito: "todas" pede todos os itens, "qualquer uma" pede um. Os caminhos não entram nesta conta: rotas alternativas
 * e voltas a um ponto anterior são escolhas da mesa, não impossibilidades.
 */

/** `gone`: itens que não vão acontecer, como as cenas puladas de um caminho (DND-175). */
export function impossibleNodes(content: Pick<PlanContent, "nodes">, gone: ReadonlySet<string> = new Set()): Set<string> {
    const reached = new Set<string>()
    const satisfied = (node: PlanNode) =>
        !gone.has(node.id) && (!node.parentId || reached.has(node.parentId)) && node.requires.every((group) => (group.mode === "all" ? group.nodeIds.every((id) => reached.has(id)) : group.nodeIds.some((id) => reached.has(id))))
    let pending = content.nodes
    for (let before = -1; before !== pending.length; ) {
        before = pending.length
        pending = pending.filter((node) => {
            if (!satisfied(node)) return true
            reached.add(node.id)
            return false
        })
    }
    return new Set(pending.map((node) => node.id))
}

const quoted = (node: PlanNode | undefined) => `“${node?.title ?? "item removido"}”`

/** A volta completa em nomes: "“A” exige “B”, que exige “A”.". */
export function impossibleChain(start: string, impossible: ReadonlySet<string>, tree: PlanTree): string {
    /** O primeiro bloqueio de um item: o lugar onde ele está ou uma exigência que nunca se cumpre. */
    const next = (id: string): { id: string; how: string } | null => {
        const node = tree.byId.get(id)
        if (!node) return null
        for (const group of node.requires) {
            const blocked = group.nodeIds.filter((other) => impossible.has(other))
            if (blocked.length && (group.mode === "all" || blocked.length === group.nodeIds.length)) return { id: blocked[0]!, how: "exige" }
        }
        return node.parentId && impossible.has(node.parentId) ? { id: node.parentId, how: "fica em" } : null
    }
    // Primeiro acha a volta: quem só depende dela não deve abrir a explicação.
    const walked: string[] = []
    let id = start
    while (!walked.includes(id)) {
        walked.push(id)
        const step = next(id)
        if (!step) break
        id = step.id
    }
    const parts = [quoted(tree.byId.get(id))]
    let current = id
    do {
        const step = next(current)
        if (!step) break
        parts.push(`${parts.length === 1 ? " " : ", que "}${step.how} ${quoted(tree.byId.get(step.id))}`)
        current = step.id
    } while (current !== id && parts.length < 12)
    return `${parts.join("")}.`
}

/** Tudo o que precisa ter acontecido, com o que vem de onde o item está. Um grupo "qualquer uma" com um item só é obrigatório. */
function mandatory(node: PlanNode, tree: PlanTree): string[] {
    return [node, ...tree.ancestorsOf(node.id)].flatMap(({ requires }) => requires.flatMap((group) => (group.mode === "all" || group.nodeIds.length === 1 ? group.nodeIds : [])))
}

/** Situações previstas numa sessão anterior à daquilo de que dependem, onde quer que as sessões estejam no plano. */
export function lateSituations(content: Pick<PlanContent, "nodes">): { key: string; text: string }[] {
    const blocks = content.nodes.flatMap((node) => node.brief)
    if (!blocks.some((block) => block.requires.length)) return []
    const titles = new Map(blocks.map((block) => [block.id, block.title || "Situação"]))
    const at = new Map<string, number>()
    planTree(content).sequence.forEach((node, i) => {
        for (const { id } of node.session?.covers ?? []) if (!at.has(id)) at.set(id, i)
    })
    return blocks.flatMap(({ id, requires }) =>
        requires.flatMap((need) => {
            const [here, there] = [at.get(id), at.get(need)]
            return titles.has(need) && here !== undefined && there !== undefined && there > here ? [{ key: `${id}:${need}`, text: `“${titles.get(id)}” depende de “${titles.get(need)}”, que ficaria numa sessão depois.` }] : []
        }),
    )
}

/** Avisos do plano. Só o que é novo e impossível é recusado (`applyPlan`); aqui aparece também o que sobrou de uma exclusão. */
export function planIssues(content: PlanContent): PlanIssue[] {
    const tree = planTree(content)
    const impossible = impossibleNodes(content)
    /** Em qual alternativa de cada ponto o item está: `{ ponto: destino }`. */
    const branches = new Map<string, string[]>()
    const branch = (point: string, target: string) => branches.set(point, [...new Set([...(branches.get(point) ?? []), target])])
    for (const node of content.nodes) for (const choice of node.milestone?.choices ?? []) if (choice.targetId && tree.byId.has(choice.targetId)) branch(node.id, choice.targetId)
    for (const path of content.paths) if (path.label) branch(path.from, path.to)

    return tree.sequence.flatMap((node): PlanIssue[] => {
        if (impossible.has(node.id)) {
            // Dentro de um lugar impossível, só o lugar avisa.
            const inherited = node.parentId && impossible.has(node.parentId) && node.requires.every((group) => (group.mode === "all" ? !group.nodeIds.some((id) => impossible.has(id)) : group.nodeIds.some((id) => !impossible.has(id))))
            return inherited ? [] : [{ nodeId: node.id, kind: "impossible", text: `Nunca acontece: ${impossibleChain(node.id, impossible, tree)}` }]
        }
        const issues: PlanIssue[] = []
        const at = tree.positionOf(node.id)
        const inside = new Set(tree.subtreeOf(node.id).map((item) => item.id))
        const later = (id: string) => tree.positionOf(id) > at && !inside.has(id)
        for (const group of node.requires) {
            const after = group.nodeIds.filter(later)
            if (after.length && (group.mode === "all" || after.length === group.nodeIds.length)) {
                issues.push({ nodeId: node.id, kind: "late", text: `${quoted(node)} exige ${quoted(tree.byId.get(after[0]!))}, que vem depois na história.` })
                break
            }
        }
        if (node.requires.length) {
            const needed = mandatory(node, tree).map((id) => [id, ...tree.ancestorsOf(id).map((item) => item.id)])
            for (const [point, targets] of branches) {
                const chosen = targets.filter((target) => needed.some((line) => line.includes(target)))
                if (chosen.length > 1) {
                    issues.push({ nodeId: node.id, kind: "exclusive", text: `${quoted(node)} exige ${quoted(tree.byId.get(chosen[0]!))} e ${quoted(tree.byId.get(chosen[1]!))}, que são alternativas de ${quoted(tree.byId.get(point))}.` })
                    break
                }
            }
        }
        return issues
    })
}
