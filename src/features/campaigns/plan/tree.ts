import type { PlanContent, PlanNode } from "./types"

/** Leitura do plano como árvore ordenada (DND-126). Módulo puro, compartilhado por comandos, dependências, mapa e lista. */
export interface PlanTree {
    byId: ReadonlyMap<string, PlanNode>
    childrenOf: (id: string | null) => readonly PlanNode[]
    /** Do mais próximo à raiz. */
    ancestorsOf: (id: string) => PlanNode[]
    /** O item e tudo o que está dentro dele. */
    subtreeOf: (id: string) => PlanNode[]
    /** Ordem narrativa: cada item seguido do que está dentro dele. */
    sequence: readonly PlanNode[]
    positionOf: (id: string) => number
}

const EMPTY: readonly PlanNode[] = []

export function planTree({ nodes }: Pick<PlanContent, "nodes">): PlanTree {
    const byId = new Map(nodes.map((node) => [node.id, node]))
    const children = new Map<string | null, PlanNode[]>()
    for (const node of nodes) children.set(node.parentId, [...(children.get(node.parentId) ?? []), node])
    for (const list of children.values()) list.sort((a, b) => a.order - b.order)
    const walk = (id: string | null): PlanNode[] => (children.get(id) ?? []).flatMap((node) => [node, ...walk(node.id)])
    const sequence = walk(null)
    const position = new Map(sequence.map((node, index) => [node.id, index]))
    return {
        byId,
        childrenOf: (id) => children.get(id) ?? EMPTY,
        ancestorsOf: (id) => {
            const list: PlanNode[] = []
            for (let node = byId.get(byId.get(id)?.parentId ?? ""); node; node = byId.get(node.parentId ?? "")) list.push(node)
            return list
        },
        subtreeOf: (id) => {
            const node = byId.get(id)
            return node ? [node, ...walk(id)] : []
        },
        sequence,
        positionOf: (id) => position.get(id) ?? -1,
    }
}

export interface PlanRoute {
    id: string
    from: string
    to: string
    label: string
    /** Alternativa de um marco: existe enquanto a alternativa aponta para o destino. */
    choice: boolean
}

/** Os caminhos desenhados e as alternativas dos marcos com destino; a alternativa que repete um caminho dá só o rótulo a ele. */
export function planRoutes({ nodes, paths }: Pick<PlanContent, "nodes" | "paths">): PlanRoute[] {
    const alive = new Set(nodes.map((node) => node.id))
    const routes = new Map<string, PlanRoute>()
    for (const path of paths) if (alive.has(path.from) && alive.has(path.to)) routes.set(`${path.from}>${path.to}`, { ...path, choice: false })
    for (const node of nodes) {
        for (const choice of node.milestone?.choices ?? []) {
            if (!choice.targetId || !alive.has(choice.targetId)) continue
            const key = `${node.id}>${choice.targetId}`
            const known = routes.get(key)
            if (!known) routes.set(key, { id: choice.id, from: node.id, to: choice.targetId, label: choice.text, choice: true })
            else if (!known.label) routes.set(key, { ...known, label: choice.text })
        }
    }
    return [...routes.values()]
}

/** As rotas que chegam em cada irmão saindo de um anterior, ou de algo dentro dele. A que volta a um ponto anterior é válida, mas não conta. */
export function forwardSources(siblings: readonly PlanNode[], routes: readonly PlanRoute[], tree: PlanTree): Map<string, Set<string>> {
    const index = new Map(siblings.map((node, i) => [node.id, i]))
    const holder = (id: string) => (index.has(id) ? id : tree.ancestorsOf(id).find((node) => index.has(node.id))?.id)
    const explicit = new Map<string, Set<string>>()
    for (const route of routes) {
        const at = index.get(route.to)
        if (at === undefined) continue
        const from = holder(route.from)
        if (from !== undefined && index.get(from)! < at) explicit.set(route.to, (explicit.get(route.to) ?? new Set()).add(from))
    }
    return explicit
}

/**
 * De onde vem cada irmão. Uma rota que chega nele, saindo de um irmão anterior (ou de algo dentro dele), manda; sem rota, ele
 * segue todos os que ainda estavam em aberto. Assim, dois caminhos que se separam se reúnem no próximo item sem que o mestre
 * precise desenhar isso, e um plano sem caminhos é uma linha só.
 */
export function siblingSources(siblings: readonly PlanNode[], routes: readonly PlanRoute[], tree: PlanTree): Map<string, string[]> {
    const index = new Map(siblings.map((node, i) => [node.id, i]))
    const explicit = forwardSources(siblings, routes, tree)
    const open = new Set<string>()
    return new Map(
        siblings.map((node) => {
            const sources = [...(explicit.get(node.id) ?? open)].sort((a, b) => index.get(a)! - index.get(b)!)
            for (const id of sources) open.delete(id)
            open.add(node.id)
            return [node.id, sources]
        }),
    )
}
