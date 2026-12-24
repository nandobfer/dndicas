import { relationKey, relationText, UNTYPED_RELATION } from "../journal/relations"
import type { SimulationOptions } from "./dto"
import { isBeing, isGone, type Context } from "./context"

/** O que o mestre pode supor agora (DND-143): só o que existe e ainda não aconteceu. Módulo puro. */
export function optionsOf({ entries, graph, closed, board, targets }: Context): SimulationOptions {
    const rows = [...entries.values()].sort((a, b) => a.title.localeCompare(b.title, "pt-BR"))
    const { tree } = graph
    const title = (id: string | null | undefined) => tree.byId.get(id ?? "")?.title ?? ""
    const open = (id: string) => targets.has(id) && targets.get(id)!.hold !== "played" && !closed.has(id) && !board.table.done.has(id)
    return {
        beings: rows.filter(isBeing).map((entry) => ({ id: entry.id, name: entry.title, status: isGone(entry) ? (entry.status as "dead" | "missing") : "alive" })),
        items: rows.flatMap((entry) => (entry.kind === "item" ? [{ id: entry.id, name: entry.title, holderId: entry.holder }] : [])),
        holders: rows.flatMap((entry) => (["npc", "character", "faction", "location"].includes(entry.kind) ? [{ id: entry.id, name: entry.title }] : [])),
        scenes: tree.sequence.flatMap((node) => ((node.kind === "scene" || node.kind === "session") && open(node.id) ? [{ id: node.id, title: node.title, place: title(node.parentId) }] : [])),
        forks: graph.forks.flatMap((fork) => {
            const to = fork.targets.filter(open).map((id) => ({ id, title: title(id) }))
            return to.length > 1 ? [{ id: fork.from, title: title(fork.from), to }] : []
        }),
        bonds: rows.flatMap((entry) => entry.relations.flatMap((row) => (row.until || !entries.has(row.entryId) ? [] : [{ entryId: entry.id, relation: relationKey(row), text: `${entry.title} — ${relationText(row) || UNTYPED_RELATION} — ${entries.get(row.entryId)!.title}` }]))),
    }
}
