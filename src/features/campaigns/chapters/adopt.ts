import type { PlanBlock } from "../plan/schema"
import { planTree } from "../plan/tree"
import type { PlanContent, PlanNode } from "../plan/types"
import type { Clause, Segment } from "../structure/types"
import { blockMark, milestoneMark } from "./preview"
import { emptyPart, type ChapterPart, type PartContent } from "./types"

/**
 * O que o capítulo já tem no plano entra na proposta como parte aplicada (DND-129): os marcos da estruturação ou criados à mão vão
 * para as sessões, e a nova versão de um deles é sempre uma sugestão. Módulo puro.
 */

const mine = (text: string): Segment => ({ text, origin: "master", sources: [] })
const clause = ({ id, text }: { id: string; text: string }): Clause => ({ id, ...mine(text) })
const told = (text: string) => (text ? [mine(text)] : [])

export const blockContent = (block: PlanBlock, order: number): PartContent => ({ ...emptyPart(block.title, order), segments: told(block.text), entry: block.entryId, requires: block.requires, ways: block.ways.map((way) => ({ ...clause(way), entry: way.entryId })) })
export const milestoneContent = (node: PlanNode, order: number): PartContent => ({
    ...emptyPart(node.title, order),
    segments: told(node.summary),
    involved: node.involved,
    requires: [...new Set(node.requires.flatMap((group) => group.nodeIds))],
    conditions: (node.milestone?.conditions ?? []).map(clause),
    choices: (node.milestone?.choices ?? []).map((row) => ({ ...clause(row), target: row.targetId })),
    consequences: (node.milestone?.consequences ?? []).map(clause),
})

export function adoptParts(parts: readonly ChapterPart[], content: PlanContent, chapterId: string): ChapterPart[] {
    const tree = planTree(content)
    const chapter = tree.byId.get(chapterId)
    if (!chapter) return [...parts]
    const known = new Set(parts.map((part) => part.id))
    // `edit` vazio: é texto do mestre, então uma versão nova nunca entra sem ele mandar.
    const adopted = (id: string, kind: "block" | "milestone", section: ChapterPart["section"], machine: PartContent, last: string): ChapterPart => ({ id, kind, section, machine, edit: {}, update: null, news: false, alerts: [], status: "approved", locked: false, target: null, options: [], last })
    return [
        ...parts,
        ...chapter.brief.flatMap((block, i) => (known.has(block.id) ? [] : [adopted(block.id, "block", block.section, blockContent(block, i), blockMark(block))])),
        ...tree
            .subtreeOf(chapterId)
            .filter((node) => node.kind === "milestone")
            .flatMap((node, i) => (known.has(node.id) ? [] : [adopted(node.id, "milestone", null, milestoneContent(node, i), milestoneMark(node))])),
    ]
}

/** O texto de uma parte como está no plano agora: é o que vale quando o mestre a mudou lá. */
export function fromPlan(part: ChapterPart, content: PlanContent, chapterId: string): Partial<PartContent> | null {
    if (part.kind === "milestone") {
        const node = content.nodes.find((row) => row.id === part.id)
        if (!node) return null
        const { title, segments, involved, requires, conditions, choices, consequences } = milestoneContent(node, 0)
        return { title, segments, involved, requires, conditions, choices, consequences }
    }
    const block = content.nodes.find((row) => row.id === chapterId)?.brief.find((row) => row.id === part.id)
    if (!block) return null
    const { title, segments, entry, ways } = blockContent(block, 0)
    return { title, segments, entry, ways }
}
