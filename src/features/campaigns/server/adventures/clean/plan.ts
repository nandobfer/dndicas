import type { PlanArc, PlanBlock, PlanClause, PlanMilestone } from "../../../plan/schema"
import type { PlanContent, PlanNode } from "../../../plan/types"
import { kept, keptIn, type CleanContext } from "./common"
import { cleanTexts } from "./text"

/** Plano: a história e as ligações vão; o que aconteceu, a posição atual do grupo e os itens que ficaram de fora, não. */

const clauses = <T extends PlanClause>(rows: readonly T[], ctx: CleanContext) => rows.map((row) => ({ ...row, entryIds: keptIn(row.entryIds, ctx) }))
const milestone = (value: PlanMilestone, ctx: CleanContext): PlanMilestone => ({
    conditions: clauses(value.conditions, ctx),
    choices: clauses(value.choices, ctx).map((choice) => ({ ...choice, targetId: kept(choice.targetId, ctx) })),
    consequences: clauses(value.consequences, ctx),
})
function brief(blocks: readonly PlanBlock[], ctx: CleanContext): PlanBlock[] {
    const own = new Set(blocks.map((block) => block.id))
    return blocks.map((block) => ({ ...block, entryId: kept(block.entryId, ctx), ways: block.ways.map((way) => ({ ...way, entryId: kept(way.entryId, ctx) })), requires: block.requires.filter((id) => own.has(id)) }))
}

/** Dono e envolvidos só quando vão junto; o marco guarda o item do plano, mas não a entrada em que o primeiro grupo o alcançou. */
const arc = (value: PlanArc, ctx: CleanContext): PlanArc => ({
    ...value,
    ...(value.ownerEntryId ? { ownerEntryId: kept(value.ownerEntryId, ctx) } : {}),
    ...(value.involved ? { involved: keptIn(value.involved, ctx) } : {}),
    ...(value.steps ? { steps: value.steps.map((step) => ({ ...step, nodeId: kept(step.nodeId, ctx), entryId: null })) } : {}),
})

/**
 * `shells`: capítulos e sessões que só vão para que um item escolhido dentro deles tenha onde ficar. Levam o nome e o resumo, sem o que foi
 * escrito neles.
 */
export function cleanPlan(content: PlanContent, ctx: CleanContext, shells: ReadonlySet<string> = new Set()): PlanContent {
    const going = content.nodes.filter((node) => ctx.has(node.id))
    // O que uma sessão prevê são situações dos capítulos e marcos: os dois precisam estar aqui.
    const covered = new Set(going.flatMap((node) => [node.id, ...(shells.has(node.id) ? [] : node.brief.map((block) => block.id))]))
    const places = new Map<string | null, number>()
    const nodes = [...going]
        .sort((a, b) => a.order - b.order)
        .map((node): PlanNode => {
            const parentId = kept(node.parentId, ctx)
            const order = places.get(parentId) ?? 0
            places.set(parentId, order + 1)
            const shell = shells.has(node.id)
            return {
                ...node,
                parentId,
                order,
                status: "suggested",
                involved: shell ? [] : keptIn(node.involved, ctx),
                sceneId: shell ? null : kept(node.sceneId, ctx),
                imageId: kept(node.imageId, ctx),
                entryId: null,
                requires: node.requires.map((group) => ({ ...group, nodeIds: keptIn(group.nodeIds, ctx) })).filter((group) => group.nodeIds.length),
                milestone: node.milestone && milestone(node.milestone, ctx),
                brief: shell ? [] : brief(node.brief, ctx),
                session: node.session && (shell ? { ...node.session, covers: [] } : { ...node.session, covers: node.session.covers.filter((cover) => covered.has(cover.id)) }),
            }
        })
    const used = new Set(nodes.flatMap((node) => node.arcIds))
    return cleanTexts(
        {
            nodes,
            paths: content.paths.filter((path) => ctx.has(path.from) && ctx.has(path.to)),
            arcs: content.arcs.filter((row) => used.has(row.id) || going.length === content.nodes.length).map((row) => arc(row, ctx)),
            currentNodeId: null,
            story: content.story,
        },
        ctx,
    )
}
