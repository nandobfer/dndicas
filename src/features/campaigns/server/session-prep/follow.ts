import type { ClientSession } from "mongoose"
import { sessionBlocks, sessionPreps } from "../../models/session-prep"
import { joinedSessions } from "../../session-prep/arrange"
import type { PlanContent } from "../../plan/types"
import { loadPrepBlocks, scenesOf } from "./blocks"
import { ensurePrep, snapshotPrep } from "./versions"

/**
 * Duas sessões unidas viram um roteiro só (DND-130), por qualquer tela que as una. O das cenas já vai com elas; o que era da sessão
 * que saiu entra depois do que a outra tinha, e a cópia de antes fica guardada nas duas.
 */
export async function followSessions(campaignId: string, ownerId: string, before: PlanContent, after: PlanContent, said: ReadonlyMap<string, string> | undefined, session: ClientSession) {
    const joined = joinedSessions(before, after, said)
    if (!joined.size) return
    for (const [from, to] of joined) {
        const prep = await sessionPreps().findOne({ _id: from, campaignId }, { session })
        if (!prep) continue
        const script = async (id: string) => {
            const scenes = scenesOf(before, id)
            return { scenes, blocks: await loadPrepBlocks(campaignId, id, scenes.map((scene) => scene.id), session) }
        }
        const [old, kept] = [await script(from), await script(to)]
        await snapshotPrep(campaignId, from, "auto", old, session)
        await ensurePrep(campaignId, ownerId, to, session)
        await snapshotPrep(campaignId, to, "auto", kept, session)
        const start = Math.max(0, ...kept.blocks.filter((block) => !block.sceneId).map((block) => block.order + 1))
        const own = old.blocks.filter((block) => !block.sceneId)
        if (own.length) await sessionBlocks().bulkWrite(own.map((block) => ({ updateOne: { filter: { _id: block.id, campaignId }, update: { $set: { sessionId: to, order: start + block.order }, $inc: { revision: 1 } } } })), { session })
        // O que estava sendo escrito era para uma sessão que não existe mais.
        await sessionPreps().updateOne({ _id: from, campaignId, state: "running" }, { $set: { state: "canceled", updatedAt: Date.now() }, $inc: { revision: 1, generation: 1 }, $unset: { claim: 1, until: 1 } }, { session })
    }
}
