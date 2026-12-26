import type { PlanLevels } from "../plan/schema"
import type { PlanContent } from "../plan/types"
import type { CopyTarget } from "./schema"

/** Níveis dos capítulos para o segundo grupo (DND-146). Módulo puro. */

/** Nível em que a aventura começa. Nulo: nenhum capítulo diz. */
export function firstLevel(rows: readonly { levels: PlanLevels | null }[]): number | null {
    const known = rows.flatMap((row) => (row.levels ? [row.levels.from] : []))
    return known.length ? Math.min(...known) : null
}
/** Nível do grupo que vai jogar. Nulo: o mestre não sabe, e os capítulos ficam como na origem. */
export const targetLevel = (target: CopyTarget): number | null => (target.kind === "campaign" ? (target.party?.level ?? target.defaults?.level ?? null) : null)
const clamp = (level: number) => Math.min(20, Math.max(1, level))
export const shiftLevels = (levels: PlanLevels, by: number): PlanLevels => ({ from: clamp(levels.from + by), to: clamp(levels.to + by) })

/** Desloca todos os capítulos pela diferença entre o nível em que a aventura começa e o do grupo. */
export function forLevel(content: PlanContent, level: number): PlanContent {
    const first = firstLevel(content.nodes)
    if (first === null || first === level) return content
    return { ...content, nodes: content.nodes.map((node) => (node.levels ? { ...node, levels: shiftLevels(node.levels, level - first) } : node)) }
}
