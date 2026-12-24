import { countNodeLeaves, isCheckLeaf, leafKeys, type CheckBranch, type CheckNode } from "@/lib/check-tree"
import { ENTRY_GROUP_LABELS, itemKindLabel } from "./labels"
import type { CopySelection } from "./schema"
import type { PickableType } from "./selection"
import type { CopyItemDto } from "./types"

/** Árvore de escolha do que levar (DND-146): o plano com o que há dentro dele e, à parte, registros, cenas, mapas e materiais. Módulo puro. */
const LOOSE = "plano"
const isPlan = (item: CopyItemDto) => item.type === "node" || item.type === "encounter"
const byOrder = (a: CopyItemDto, b: CopyItemDto) => a.order - b.order || a.title.localeCompare(b.title, "pt-BR")
const titled = (item: CopyItemDto) => item.title || itemKindLabel(item.type, item.kind)

export function copyTree(items: readonly CopyItemDto[]): CheckBranch[] {
    const known = new Set(items.map((item) => item.id))
    const inside = new Map<string | null, CopyItemDto[]>()
    for (const item of items.filter(isPlan)) {
        const parent = item.parentId && known.has(item.parentId) ? item.parentId : null
        inside.set(parent, [...(inside.get(parent) ?? []), item])
    }
    const nodeOf = (item: CopyItemDto): CheckNode => {
        const children = (inside.get(item.id) ?? []).sort(byOrder)
        const base = { label: titled(item), description: itemKindLabel(item.type, item.kind) }
        return children.length ? { id: item.id, ...base, children: children.map(nodeOf) } : { key: item.id, ...base }
    }
    const top = (inside.get(null) ?? []).sort(byOrder).map(nodeOf)
    const loose = top.filter(isCheckLeaf)
    const groups: CheckBranch[] = top.filter((node): node is CheckBranch => !isCheckLeaf(node))
    if (loose.length) groups.push({ id: LOOSE, label: groups.length ? "Outros itens do plano" : "Plano", children: loose })

    const add = (id: string, label: string, rows: CopyItemDto[]) => {
        if (rows.length) groups.push({ id, label, children: rows.sort((a, b) => titled(a).localeCompare(titled(b), "pt-BR")).map((item) => ({ key: item.id, label: titled(item) })) })
    }
    const entries = items.filter((item) => item.type === "entry")
    for (const kind of [...new Set(entries.map((item) => item.kind))]) add(`registros:${kind}`, ENTRY_GROUP_LABELS[kind ?? ""] ?? "Registros", entries.filter((item) => item.kind === kind))
    add("cenas", "Cenas da mesa", items.filter((item) => item.type === "scene"))
    add("mapas", "Mapas", items.filter((item) => item.type === "map"))
    add("materiais", "Livros e materiais", items.filter((item) => item.type === "material"))
    return groups
}

const FIELDS: Record<PickableType, keyof Pick<CopySelection, "nodes" | "entries" | "scenes" | "maps" | "materials">> = { node: "nodes", encounter: "nodes", entry: "entries", scene: "scenes", map: "maps", material: "materials" }
export const emptySelection = (): CopySelection => ({ all: false, nodes: [], entries: [], scenes: [], maps: [], materials: [], without: [] })

/** O que foi marcado vira pedido: um capítulo inteiro vai pelo id dele, com o que há dentro. */
export function selectionOf(tree: readonly CheckBranch[], items: readonly CopyItemDto[], marked: ReadonlySet<string>): CopySelection {
    const types = new Map(items.map((item) => [item.id, item.type]))
    const selection = emptySelection()
    const take = (id: string) => {
        const type = types.get(id)
        if (type) selection[FIELDS[type]].push(id)
    }
    const walk = (node: CheckNode) => {
        if (isCheckLeaf(node)) {
            if (marked.has(node.key)) take(node.key)
            return
        }
        const { marked: count, total } = countNodeLeaves(node, marked)
        if (count === total && types.has(node.id)) take(node.id)
        else if (count) node.children.forEach(walk)
    }
    tree.forEach(walk)
    return selection
}
export const allLeaves = (tree: readonly CheckBranch[], items: readonly CopyItemDto[]) => {
    const born = new Set(items.filter((item) => item.born).map((item) => item.id))
    return new Set(tree.flatMap(leafKeys).filter((id) => !born.has(id)))
}

/** Acrescenta itens recomendados à escolha feita. */
export function withExtras(selection: CopySelection, items: readonly { id: string; type: PickableType }[], extras: ReadonlySet<string>): CopySelection {
    const next = { ...selection }
    for (const item of items) {
        const field = FIELDS[item.type]
        if (extras.has(item.id) && !next[field].includes(item.id)) next[field] = [...next[field], item.id]
    }
    return next
}
