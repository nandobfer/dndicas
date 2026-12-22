import { applyPlan, EMPTY_PLAN } from "@/features/campaigns/plan/commands"
import type { PlanKind } from "@/features/campaigns/plan/constants"
import type { PlanChanges, PlanCommand } from "@/features/campaigns/plan/schema"
import type { PlanContent } from "@/features/campaigns/plan/types"

/** Ids legíveis e válidos: `P("cap1")` é sempre o mesmo. */
const known = new Map<string, string>()
export const P = (name: string) => {
    if (!known.has(name)) known.set(name, `00000000-0000-4000-8000-${(known.size + 1).toString(16).padStart(12, "0")}`)
    return known.get(name)!
}
export const nameOf = (id: string) => [...known].find(([, value]) => value === id)?.[0] ?? id
let count = 0
export const newId = () => P(`novo-${++count}`)

/** Capítulo "a" na raiz, sessão "a/s1" dentro dele e assim por diante; o título é o próprio nome. */
export const add = (name: string, kind: PlanKind, parent: string | null = null, changes: Partial<PlanChanges> = {}, index: number | null = null): PlanCommand => ({ type: "add", id: P(name), kind, parentId: parent ? P(parent) : null, index, changes: { title: name, ...changes } })
export const connect = (from: string, to: string, label = ""): PlanCommand => ({ type: "connect", path: { id: P(`${from}>${to}`), from: P(from), to: P(to), label } })
export const update = (name: string, changes: PlanChanges): PlanCommand => ({ type: "update", id: P(name), changes })
export const move = (name: string, parent: string | null, index: number | null = null): PlanCommand => ({ type: "move", id: P(name), parentId: parent ? P(parent) : null, index })
export const remove = (name: string): PlanCommand => ({ type: "remove", id: P(name) })
export const all = (...names: string[]) => ({ mode: "all" as const, nodeIds: names.map(P) })
export const any = (...names: string[]) => ({ mode: "any" as const, nodeIds: names.map(P) })
export const plan = (...commands: PlanCommand[]): PlanContent => applyPlan(EMPTY_PLAN, commands)
export const node = (content: PlanContent, name: string) => content.nodes.find((item) => item.id === P(name))!
export const childrenOf = (content: PlanContent, parent: string | null) =>
    content.nodes
        .filter((item) => item.parentId === (parent ? P(parent) : null))
        .sort((a, b) => a.order - b.order)
        .map((item) => item.title)
