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

/** Um capítulo é só um trecho: quem chega nele chega no primeiro item dele. */
export const entryOf = (node: PlanNode, tree: PlanTree): string => (node.kind === "chapter" ? (tree.childrenOf(node.id)[0]?.id ?? node.id) : node.id)

/** Por quais saídas de cada ponto anterior se chega ao item. */
export function branchesTo(id: string, sourcesOf: (id: string) => readonly string[]): Map<string, Set<string>> {
    const branches = new Map<string, Set<string>>()
    const seen = new Set([id])
    for (const at of seen) {
        for (const source of sourcesOf(at)) {
            branches.set(source, (branches.get(source) ?? new Set()).add(at))
            seen.add(source)
        }
    }
    return branches
}

const disjoint = (a: ReadonlySet<string>, b: ReadonlySet<string>) => ![...a].some((item) => b.has(item))

/** Os dois saíram do mesmo ponto por saídas diferentes, e um não passa pelo outro. */
function areAlternatives(a: string, b: string, sourcesOf: (id: string) => readonly string[]): boolean {
    const others = branchesTo(b, sourcesOf)
    return [...branchesTo(a, sourcesOf)].some(([fork, own]) => others.has(fork) && disjoint(own, others.get(fork)!))
}

/**
 * O mestre reuniu à mão duas ou mais rotas de uma bifurcação e deixou esta de fora: ela termina no próprio destino. Só conta quem
 * saiu do mesmo ponto por outra saída; um reencontro de rotas mais internas não encerra a de fora.
 */
export function isLeftOut(id: string, joined: readonly string[], sourcesOf: (id: string) => readonly string[]): boolean {
    if (joined.length < 2 || joined.includes(id)) return false
    const others = joined.map((other) => ({ other, branches: branchesTo(other, sourcesOf) }))
    return [...branchesTo(id, sourcesOf)].some(([fork, own]) => {
        const routes = others.flatMap(({ other, branches }) => (other === fork ? new Set(["direto"]) : (branches.get(fork) ?? []))).filter((route) => disjoint(route, own))
        return routes.some((a, i) => routes.slice(i + 1).some((b) => disjoint(a, b)))
    })
}

/**
 * De que ponto sai cada rota desenhada até um irmão, ou até o primeiro item de um capítulo: o irmão anterior que a contém ou, vindo de
 * fora deste grupo, o próprio ponto, como a escolha de um capítulo que abre dois caminhos no seguinte.
 */
function routeOrigins(siblings: readonly PlanNode[], routes: readonly PlanRoute[], tree: PlanTree): Map<string, Set<string>> {
    const own = new Set(siblings.map((node) => node.id))
    const holders = new Map(siblings.map((node) => [entryOf(node, tree), node.id]))
    const origins = new Map<string, Set<string>>()
    for (const route of routes) {
        const to = own.has(route.to) ? route.to : holders.get(entryOf(tree.byId.get(route.to)!, tree))
        if (!to || tree.positionOf(route.from) >= tree.positionOf(route.to) || tree.ancestorsOf(route.to).some((node) => node.id === route.from)) continue
        const from = own.has(route.from) ? route.from : (tree.ancestorsOf(route.from).find((node) => own.has(node.id))?.id ?? route.from)
        if (from !== to) origins.set(to, (origins.get(to) ?? new Set()).add(from))
    }
    return origins
}

export interface SiblingFlow {
    /** De onde vem cada irmão. */
    sources: Map<string, string[]>
    /** Os que ainda esperam o que vem depois; uma rota encerrada não está aqui. */
    open: string[]
}

/**
 * De onde vem cada irmão. Uma rota que chega nele, saindo de um irmão anterior (ou de algo dentro dele), manda; sem rota, ele
 * segue todos os que ainda estavam em aberto. Assim, dois caminhos que se separam se reúnem no próximo item sem que o mestre
 * precise desenhar isso, e um plano sem caminhos é uma linha só. Se ele desenha o reencontro, a rota que ficou de fora acaba ali.
 * Dois irmãos que são saídas do mesmo ponto são alternativas, mesmo que a rota chegue no primeiro item de um capítulo: um não segue o
 * outro, e a continuação desenhada de um não é a do outro.
 */
export function siblingFlow(siblings: readonly PlanNode[], routes: readonly PlanRoute[], tree: PlanTree): SiblingFlow {
    const index = new Map(siblings.map((node, i) => [node.id, i]))
    const explicit = forwardSources(siblings, routes, tree)
    const drawn = routeOrigins(siblings, routes, tree)
    const sourcesOf = (id: string) => sources.get(id) ?? []
    /** Os pontos de rotas desenhadas por onde se chega a cada irmão, contando o que veio antes dele. */
    const origins = new Map<string, Set<string>>()
    const sources = new Map<string, string[]>()
    const open = new Set<string>()
    for (const node of siblings) {
        const entry = entryOf(node, tree)
        // Reunir no primeiro item de um capítulo é reunir no capítulo.
        const joined = new Set([...(explicit.get(node.id) ?? []), ...(entry === node.id ? [] : (forwardSources([...siblings.slice(0, index.get(node.id)), tree.byId.get(entry)!], routes, tree).get(entry) ?? []))])
        for (const id of [...open].filter((id) => isLeftOut(id, [...joined], sourcesOf))) open.delete(id)
        const apart = drawn.get(node.id) ?? new Set<string>()
        const natural = [...open].filter((id) => disjoint(apart, origins.get(id)!) && (joined.has(id) || ![...joined].some((other) => areAlternatives(id, other, sourcesOf))))
        const from = [...(explicit.get(node.id) ?? (natural.length < open.size ? new Set([...joined, ...natural]) : natural))].sort((a, b) => index.get(a)! - index.get(b)!)
        origins.set(node.id, new Set([...apart, ...from.flatMap((id) => [...origins.get(id)!])]))
        for (const id of from) open.delete(id)
        open.add(node.id)
        sources.set(node.id, from)
    }
    return { sources, open: [...open] }
}

export const siblingSources = (siblings: readonly PlanNode[], routes: readonly PlanRoute[], tree: PlanTree) => siblingFlow(siblings, routes, tree).sources
