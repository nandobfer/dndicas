import type { ClientSession } from "mongoose"
import { sessionBlocks, type SessionBlockDoc } from "../../models/session-prep"
import { planTree } from "../../plan/tree"
import type { PlanContent, PlanNode } from "../../plan/types"
import type { PrepBlock } from "../../session-prep/types"

/** Blocos do roteiro no banco (DND-130). O de cena é achado pela cena, para seguir com ela quando muda de sessão. */

export const scenesOf = (content: Pick<PlanContent, "nodes">, sessionId: string): PlanNode[] => planTree(content).childrenOf(sessionId).filter((node) => node.kind === "scene")

const blockOf = ({ _id, campaignId: _campaign, updatedAt: _updated, ...block }: SessionBlockDoc): PrepBlock => ({ id: _id, ...block })

export async function loadPrepBlocks(campaignId: string, sessionId: string, sceneIds: readonly string[], session?: ClientSession): Promise<PrepBlock[]> {
    const rows = await sessionBlocks()
        .find({ campaignId, $or: [{ sessionId, sceneId: null }, { sceneId: { $in: [...sceneIds] } }] }, { session })
        .sort({ order: 1, _id: 1 })
        .toArray()
    return rows.map(blockOf)
}

/** Quais destas sessões já têm algo escrito, nelas ou nas cenas delas. */
export async function scriptedSessions(campaignId: string, content: Pick<PlanContent, "nodes">, sessionIds: Iterable<string>, session?: ClientSession): Promise<Set<string>> {
    const places = new Map([...sessionIds].flatMap((id) => [[id, id] as const, ...scenesOf(content, id).map((scene) => [scene.id, id] as const)]))
    if (!places.size) return new Set()
    const ids = [...places.keys()]
    const rows = await sessionBlocks()
        .find({ campaignId, removed: false, $or: [{ sessionId: { $in: ids }, sceneId: null }, { sceneId: { $in: ids } }] }, { session, projection: { sessionId: 1, sceneId: 1 } })
        .toArray()
    return new Set(rows.flatMap((row) => places.get(row.sceneId ?? row.sessionId ?? "") ?? []))
}

/** Destes trechos, os que hoje estão numa sessão ou cena do plano. O que ficou para trás com uma cena removida não conta. */
export async function blocksElsewhere(campaignId: string, content: Pick<PlanContent, "nodes">, ids: readonly string[], session: ClientSession): Promise<Set<string>> {
    if (!ids.length) return new Set()
    const places = new Set(content.nodes.map((node) => node.id))
    const rows = await sessionBlocks().find({ campaignId, _id: { $in: [...ids] } }, { session, projection: { sessionId: 1, sceneId: 1 } }).toArray()
    return new Set(rows.flatMap((row) => (places.has(row.sceneId ?? row.sessionId ?? "") ? [row._id] : [])))
}

const written = ({ order: _order, revision: _revision, ...block }: PrepBlock) => JSON.stringify(block)

/** Grava só o que mudou; o que saiu da lista é apagado. Mudar só de posição não avança a revisão: quem edita o vizinho não perde o texto. */
export async function storePrepBlocks(campaignId: string, before: readonly PrepBlock[], after: readonly PrepBlock[], session: ClientSession): Promise<void> {
    const known = new Map(before.map((block) => [block.id, block]))
    const kept = new Set(after.map((block) => block.id))
    const now = Date.now()
    const changed = after.flatMap((block) => {
        const old = known.get(block.id)
        const same = old && written(old) === written(block)
        if (same && old.order === block.order) return []
        const { id, ...rest } = block
        return [{ replaceOne: { filter: { _id: id, campaignId }, replacement: { ...rest, campaignId, revision: old ? old.revision + (same ? 0 : 1) : block.revision, updatedAt: now }, upsert: true } }]
    })
    const gone = before.filter((block) => !kept.has(block.id)).map((block) => block.id)
    if (changed.length) await sessionBlocks().bulkWrite(changed, { session })
    if (gone.length) await sessionBlocks().deleteMany({ campaignId, _id: { $in: gone } }, { session })
}
