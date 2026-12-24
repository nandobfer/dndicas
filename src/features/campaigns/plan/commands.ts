import { PLAN_KIND_LABELS, PLAN_LIMITS, PLAN_PARENTS, type PlanKind } from "./constants"
import { impossibleChain, impossibleNodes, lateSituations } from "./reachability"
import type { PlanArc, PlanChanges, PlanCommand, PlanMilestone, PlanPath } from "./schema"
import { forwardSources, planRoutes, planTree, siblingSources } from "./tree"
import type { PlanContent, PlanNode, StoredPlanContent } from "./types"

/**
 * Edição do plano (DND-126). `applyPlan` é a única porta: o navegador a usa para responder na hora e o servidor, para gravar.
 * Um lote vale inteiro ou não vale nada.
 */

export type PlanErrorCode = "INVALID_PLAN" | "PLAN_ITEM_MISSING" | "PLAN_LIMIT" | "IMPOSSIBLE_DEPENDENCY"
export class PlanError extends Error {
    constructor(
        readonly code: PlanErrorCode,
        message: string,
    ) {
        super(message)
        this.name = "PlanError"
    }
}

export const EMPTY_PLAN: PlanContent = { nodes: [], paths: [], arcs: [], currentNodeId: null, story: null }
/** Plano ou versão de antes da DND-128 e da DND-129: completa o que faltava, sem migração. */
export const completePlan = (stored: StoredPlanContent): PlanContent => ({ nodes: stored.nodes.map((node) => ({ ...node, levels: node.levels ?? null, brief: (node.brief ?? []).map((block) => ({ ...block, requires: block.requires ?? [] })), session: node.session ?? null })), paths: stored.paths, arcs: stored.arcs, currentNodeId: stored.currentNodeId, story: stored.story ?? null })
export const EMPTY_MILESTONE: PlanMilestone = { conditions: [], choices: [], consequences: [] }
const BLANK: Required<Omit<PlanChanges, "title">> = { summary: "", status: "suggested", arcIds: [], involved: [], sceneId: null, imageId: null, entryId: null, requires: [], milestone: null, levels: null, brief: [], session: null }

const gone = () => new PlanError("PLAN_ITEM_MISSING", "Um item deste plano não existe mais. Confira o plano atual.")
const invalid = (message: string) => new PlanError("INVALID_PLAN", message)
const full = (message: string) => new PlanError("PLAN_LIMIT", message)
const unique = (ids: readonly string[]) => [...new Set(ids)]

const raise = (error: Error): never => {
    throw error
}

/** Um marco só se liga a um item que existe; o que já estava ligado a um item excluído não impede salvar o resto. */
function checkSteps(arc: PlanArc, before: PlanArc | undefined, nodes: readonly PlanNode[]) {
    const known = new Set([...nodes.map((node) => node.id), ...(before?.steps ?? []).map((step) => step.nodeId)])
    if (arc.steps?.some((step) => step.nodeId && !known.has(step.nodeId))) throw gone()
}

const placeName = (kind: PlanKind | null) => (kind ? PLAN_KIND_LABELS[kind].toLowerCase() : "raiz do plano")

function checkPlace(kind: PlanKind, parentId: string | null, nodes: readonly PlanNode[]) {
    const parent = parentId ? nodes.find((node) => node.id === parentId) : null
    if (parentId && !parent) throw gone()
    if (!PLAN_PARENTS[kind].includes(parent?.kind ?? null)) throw invalid(`${PLAN_KIND_LABELS[kind]} não pode ficar em: ${placeName(parent?.kind ?? null)}.`)
}

/** Renumera os irmãos, pondo `node` em `index` (ou no fim). */
function place(nodes: PlanNode[], node: PlanNode, index: number | null): PlanNode[] {
    const siblings = nodes.filter((other) => other.parentId === node.parentId && other.id !== node.id).sort((a, b) => a.order - b.order)
    siblings.splice(index ?? siblings.length, 0, node)
    const order = new Map(siblings.map((sibling, i) => [sibling.id, i]))
    return [...nodes.filter((other) => other.id !== node.id), node].map((other) => (order.has(other.id) && order.get(other.id) !== other.order ? { ...other, order: order.get(other.id)! } : other))
}

/** Os irmãos que ficaram para trás fecham o buraco. */
function compact(nodes: PlanNode[], parentId: string | null): PlanNode[] {
    const order = new Map(
        nodes
            .filter((node) => node.parentId === parentId)
            .sort((a, b) => a.order - b.order)
            .map((node, i) => [node.id, i]),
    )
    return nodes.map((node) => (order.has(node.id) && order.get(node.id) !== node.order ? { ...node, order: order.get(node.id)! } : node))
}

function withChanges(node: PlanNode, changes: PlanChanges): PlanNode {
    const next = { ...node, ...changes }
    if (next.kind !== "milestone") next.milestone = null
    else next.milestone ??= EMPTY_MILESTONE
    if (next.kind !== "chapter") {
        next.levels = null
        next.brief = []
    }
    if (next.kind !== "session") next.session = null
    if (changes.arcIds) next.arcIds = unique(changes.arcIds)
    if (changes.involved) next.involved = unique(changes.involved)
    if (changes.requires) next.requires = changes.requires.map((group) => ({ ...group, nodeIds: unique(group.nodeIds) }))
    return next
}

/** Referências que o item escreve precisam existir no plano; as que apontam para ele mesmo não fazem sentido. */
function checkLinks(node: PlanNode, content: PlanContent) {
    if (node.brief.reduce((sum, block) => sum + block.text.length + block.ways.reduce((ways, way) => ways + way.text.length, 0), 0) > PLAN_LIMITS.brief) throw full(`“${node.title}” tem texto demais. Encurte algumas partes.`)
    for (const ids of [node.brief.flatMap((block) => [block.id, ...block.ways.map((way) => way.id)]), (node.session?.covers ?? []).map((cover) => cover.id)]) if (new Set(ids).size !== ids.length) throw invalid(`“${node.title}” tem partes repetidas.`)
    const alive = new Set(content.nodes.map((other) => other.id))
    const arcs = new Set(content.arcs.map((arc) => arc.id))
    if (node.arcIds.some((id) => !arcs.has(id))) throw gone()
    const targets = [...node.requires.flatMap((group) => group.nodeIds), ...(node.milestone?.choices ?? []).flatMap((choice) => choice.targetId ?? [])]
    if (targets.some((id) => !alive.has(id))) throw gone()
    if (targets.includes(node.id)) throw invalid(`“${node.title}” não pode apontar para si.`)
}

function checkPath(path: PlanPath, content: PlanContent) {
    const tree = planTree(content)
    const [from, to] = [tree.byId.get(path.from), tree.byId.get(path.to)]
    if (!from || !to) throw gone()
    if (from.id === to.id) throw invalid("Um caminho precisa ligar dois itens diferentes.")
    if (tree.ancestorsOf(from.id).includes(to) || tree.ancestorsOf(to.id).includes(from)) throw invalid(`“${from.title}” e “${to.title}” já estão um dentro do outro.`)
    if (content.paths.some((other) => other.id !== path.id && other.from === path.from && other.to === path.to)) throw invalid(`Já existe um caminho de “${from.title}” para “${to.title}”.`)
}

/** Sai o item, o que está dentro dele e toda referência a eles. */
function removed(content: PlanContent, ids: ReadonlySet<string>): PlanContent {
    const keep = (id: string) => !ids.has(id)
    return {
        ...content,
        nodes: content.nodes.flatMap((node) => {
            if (ids.has(node.id)) return []
            const requires = node.requires.some((group) => group.nodeIds.some((id) => ids.has(id))) ? node.requires.map((group) => ({ ...group, nodeIds: group.nodeIds.filter(keep) })).filter((group) => group.nodeIds.length) : node.requires
            const milestone = node.milestone?.choices.some((choice) => choice.targetId && ids.has(choice.targetId)) ? { ...node.milestone, choices: node.milestone.choices.map((choice) => (choice.targetId && ids.has(choice.targetId) ? { ...choice, targetId: null } : choice)) } : node.milestone
            return [requires === node.requires && milestone === node.milestone ? node : { ...node, requires, milestone }]
        }),
        paths: content.paths.filter((path) => keep(path.from) && keep(path.to)),
        currentNodeId: content.currentNodeId && keep(content.currentNodeId) ? content.currentNodeId : null,
    }
}

function applyOne(content: PlanContent, command: PlanCommand): PlanContent {
    const { nodes, paths, arcs } = content
    const find = (id: string) => {
        const node = nodes.find((other) => other.id === id)
        if (!node) throw gone()
        return node
    }
    switch (command.type) {
        case "add": {
            if (nodes.some((node) => node.id === command.id)) throw invalid("Este item já está no plano.")
            checkPlace(command.kind, command.parentId, nodes)
            const node = withChanges({ ...BLANK, title: command.changes.title, id: command.id, kind: command.kind, parentId: command.parentId, order: 0 }, command.changes)
            const next = { ...content, nodes: place(nodes, node, command.index) }
            checkLinks(node, next)
            return next
        }
        case "update": {
            const node = withChanges(find(command.id), command.changes)
            const next = { ...content, nodes: nodes.map((other) => (other.id === node.id ? node : other)) }
            checkLinks(node, next)
            return next
        }
        case "move": {
            const node = find(command.id)
            checkPlace(node.kind, command.parentId, nodes)
            const from = node.parentId
            const next = { ...content, nodes: compact(place(nodes, { ...node, parentId: command.parentId }, command.index), from) }
            const tree = planTree(next)
            const holds = (outer: string, inner: string) => tree.ancestorsOf(inner).some((parent) => parent.id === outer)
            if (paths.some((path) => holds(path.from, path.to) || holds(path.to, path.from))) throw invalid("Há um caminho entre este item e o lugar de destino. Remova o caminho antes de mover.")
            return next
        }
        case "remove": {
            const node = find(command.id)
            if (command.into && (command.into === node.id || node.kind !== "session" || find(command.into).kind !== "session")) throw invalid("Uma sessão só se une a outra sessão.")
            const next = removed(content, new Set(planTree(content).subtreeOf(node.id).map((item) => item.id)))
            return { ...next, nodes: compact(next.nodes, node.parentId) }
        }
        case "connect": {
            checkPath(command.path, content)
            return { ...content, paths: paths.some((path) => path.id === command.path.id) ? paths.map((path) => (path.id === command.path.id ? command.path : path)) : [...paths, command.path] }
        }
        case "disconnect":
            if (!paths.some((path) => path.id === command.id)) throw gone()
            return { ...content, paths: paths.filter((path) => path.id !== command.id) }
        case "arc-add":
            if (arcs.some((arc) => arc.id === command.arc.id)) throw invalid("Este arco já está no plano.")
            checkSteps(command.arc, undefined, nodes)
            return { ...content, arcs: [...arcs, command.arc] }
        case "arc-update":
            checkSteps(command.arc, arcs.find((arc) => arc.id === command.arc.id) ?? raise(gone()), nodes)
            // O que não veio fica como está: uma aba antiga não apaga o que ela não conhece.
            return { ...content, arcs: arcs.map((arc) => (arc.id === command.arc.id ? { ...arc, ...command.arc } : arc)) }
        case "arc-remove":
            if (!arcs.some((arc) => arc.id === command.id)) throw gone()
            return { ...content, arcs: arcs.filter((arc) => arc.id !== command.id), nodes: nodes.map((node) => (node.arcIds.includes(command.id) ? { ...node, arcIds: node.arcIds.filter((id) => id !== command.id) } : node)) }
        case "set-current":
            if (command.id) find(command.id)
            return { ...content, currentNodeId: command.id }
        case "set-story":
            return { ...content, story: command.story }
    }
}

/** Só o que muda exigência ou lugar pode criar uma impossibilidade; exclusão nunca é bloqueada, e o item afetado recebe um aviso. */
const canBlock = (command: PlanCommand) => command.type === "move" || (command.type === "add" && Boolean(command.changes.requires?.length)) || (command.type === "update" && command.changes.requires !== undefined)

export function applyPlan(before: PlanContent, commands: readonly PlanCommand[]): PlanContent {
    const after = commands.reduce(applyOne, before)
    if (after.nodes.length > PLAN_LIMITS.nodes && after.nodes.length > before.nodes.length) throw full(`O plano aceita até ${PLAN_LIMITS.nodes} itens.`)
    if (after.paths.length > PLAN_LIMITS.paths && after.paths.length > before.paths.length) throw full(`O plano aceita até ${PLAN_LIMITS.paths} caminhos.`)
    if (after.arcs.length > PLAN_LIMITS.arcs && after.arcs.length > before.arcs.length) throw full(`O plano aceita até ${PLAN_LIMITS.arcs} arcos.`)
    if (commands.some(canBlock)) {
        const known = impossibleNodes(before)
        const impossible = impossibleNodes(after)
        const created = [...impossible].find((id) => !known.has(id))
        if (created) throw new PlanError("IMPOSSIBLE_DEPENDENCY", `Esta dependência nunca seria cumprida: ${impossibleChain(created, impossible, planTree(after))}`)
    }
    return after
}

/** Uma edição do mestre, já inteira: além de caber no plano, não pode pôr uma situação antes daquilo de que ela depende. */
export function applyEdit(before: PlanContent, commands: readonly PlanCommand[]): PlanContent {
    const after = applyPlan(before, commands)
    const known = new Set(lateSituations(before).map((row) => row.key))
    const broken = lateSituations(after).find((row) => !known.has(row.key))
    if (broken) throw new PlanError("IMPOSSIBLE_DEPENDENCY", broken.text)
    return after
}

type NewId = () => string

/** Liga dois itens. Se o destino ainda seguia os vizinhos só pela ordem, essas ligações passam a ser explícitas para não se perderem. */
export function connectCommands(content: PlanContent, { from, to, label = "" }: { from: string; to: string; label?: string }, newId: NewId): PlanCommand[] {
    const tree = planTree(content)
    const target = tree.byId.get(to)
    const link = (source: string, text = ""): PlanCommand => ({ type: "connect", path: { id: newId(), from: source, to, label: text } })
    if (!target) return [link(from, label)]
    const siblings = tree.childrenOf(target.parentId)
    // Só um irmão anterior, ou algo dentro dele, toma o lugar da ordem. Voltar ou chegar de outro lugar não muda de onde o destino vem.
    if (!forwardSources(siblings, [{ id: "", from, to, label, choice: false }], tree).has(to)) return [link(from, label)]
    const routes = planRoutes(content)
    const sources = siblingSources(siblings, routes, tree).get(to) ?? []
    const line = [from, ...tree.ancestorsOf(from).map((node) => node.id)]
    const linked = new Set(content.paths.filter((path) => path.to === to).map((path) => path.from))
    // Uma alternativa de marco já é explícita, mesmo sem caminho desenhado; uma rota que só volta até aqui não substitui a ordem.
    const routed = forwardSources(siblings, routes, tree).has(to)
    const implicit = routed ? [] : sources.filter((id) => !line.includes(id) && !linked.has(id))
    return [...implicit.map((id) => link(id)), link(from, label)]
}

/** Outra rota a partir de um item: o que vinha depois dele continua ligado, e o novo item corre ao lado. */
export function branchCommands(content: PlanContent, id: string, added: { id: string; title: string; label?: string }, newId: NewId): PlanCommand[] {
    const tree = planTree(content)
    const node = tree.byId.get(id)
    if (!node) return []
    const siblings = tree.childrenOf(node.parentId)
    const sources = siblingSources(siblings, planRoutes(content), tree)
    const next = siblings.filter((sibling) => sources.get(sibling.id)?.includes(id))
    const explicit = new Set(planRoutes(content).flatMap((route) => (route.from === id ? [route.to] : [])))
    const last = next.at(-1) ?? node
    return [
        { type: "add", id: added.id, kind: node.kind, parentId: node.parentId, index: last.order + 1, changes: { title: added.title } },
        ...next.filter((sibling) => !explicit.has(sibling.id)).map((sibling): PlanCommand => ({ type: "connect", path: { id: newId(), from: id, to: sibling.id, label: "" } })),
        { type: "connect", path: { id: newId(), from: id, to: added.id, label: added.label ?? "" } },
    ]
}

/** Divide um capítulo: do item escolhido em diante, tudo vai para o capítulo novo, que herda os arcos e os caminhos de saída. */
export function splitCommands(content: PlanContent, chapterId: string, fromId: string, added: { id: string; title: string }): PlanCommand[] {
    const tree = planTree(content)
    const chapter = tree.byId.get(chapterId)
    const first = tree.byId.get(fromId)
    if (!chapter || first?.parentId !== chapterId) return []
    return [
        { type: "add", id: added.id, kind: "chapter", parentId: null, index: chapter.order + 1, changes: { title: added.title, status: chapter.status, arcIds: chapter.arcIds } },
        ...tree
            .childrenOf(chapterId)
            .filter((node) => node.order >= first.order)
            .map((node): PlanCommand => ({ type: "move", id: node.id, parentId: added.id, index: null })),
        ...content.paths.filter((path) => path.from === chapterId).map((path): PlanCommand => ({ type: "connect", path: { ...path, from: added.id } })),
    ]
}

/** Algum comando liga uma cena da mesa ou uma imagem? */
export const linksPlace = (commands: readonly PlanCommand[]) => commands.some((command) => (command.type === "add" || command.type === "update") && Boolean(command.changes.sceneId || command.changes.imageId))
