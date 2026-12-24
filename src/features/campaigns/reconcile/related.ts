import type { DivergenceInput } from "../divergence/types"
import { planGraph } from "../divergence/graph"
import type { Target } from "./types"

/** Quem depende de quem entre os itens ajustáveis, nos dois sentidos (DND-134). Módulo puro. */
export function linksBetween({ current, pieces }: Pick<DivergenceInput, "current" | "pieces">, targets: ReadonlyMap<string, Target>): Map<string, Set<string>> {
    const graph = planGraph(current, pieces)
    const out = new Map<string, Set<string>>()
    const link = (a: string, b: string) => {
        if (a === b || !targets.has(a) || !targets.has(b)) return
        out.set(a, (out.get(a) ?? new Set()).add(b))
        out.set(b, (out.get(b) ?? new Set()).add(a))
    }
    for (const [id, users] of graph.needing) for (const user of users) link(id, user.unitId)
    for (const [id, users] of graph.coveredBy) for (const user of users) link(id, user)
    for (const [id, after] of graph.next) for (const other of after) link(id, other)
    // Uma pista pode ser achada noutra cena.
    for (const { id, subject } of targets.values()) if (subject.kind === "script" && subject.content.kind === "clue") for (const way of subject.content.ways) if (way.sceneId) link(id, way.sceneId)
    return out
}

export interface Pending {
    id: string
    causes: readonly { mark: string }[]
    links: readonly string[]
}
export interface Related {
    id: string
    /** `link`: depende do que mudou; `cause`: parte do mesmo acontecimento. */
    why: "link" | "cause"
}
/** O que ficou pendente e tem ligação com o que foi aplicado. */
export function relatedTo(applied: readonly { id: string; marks: readonly string[] }[], pending: readonly Pending[]): Related[] {
    const done = new Set(applied.map((row) => row.id))
    const marks = new Set(applied.flatMap((row) => row.marks))
    return pending.flatMap((row): Related[] => {
        if (done.has(row.id)) return []
        if (row.links.some((id) => done.has(id))) return [{ id: row.id, why: "link" }]
        return row.causes.some((cause) => marks.has(cause.mark)) ? [{ id: row.id, why: "cause" }] : []
    })
}
