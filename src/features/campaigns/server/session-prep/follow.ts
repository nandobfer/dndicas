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
    await returnBlocks(campaignId, before, after, session)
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
        await sessionPreps().updateOne({ _id: from, campaignId }, { $set: { joined: { into: to, at: prep.joined?.at ?? Date.now(), blocks: own.map((block) => block.id) } } }, { session })
        // O que estava sendo escrito era para uma sessão que não existe mais.
        await sessionPreps().updateOne({ _id: from, campaignId, state: "running" }, { $set: { state: "canceled", updatedAt: Date.now() }, $inc: { revision: 1, generation: 1 }, $unset: { claim: 1, until: 1 } }, { session })
    }
}

const sessionsOut = (from: PlanContent, to: PlanContent) => {
    const there = new Set(to.nodes.map((node) => node.id))
    return from.nodes.flatMap((node) => (node.kind === "session" && !there.has(node.id) ? [node.id] : []))
}

/**
 * A sessão unida que voltou ao plano recebe de volta o que era dela, como está agora: o que o mestre escreveu depois da união vai junto.
 * O trecho que ele pôs numa cena continua com a cena, enquanto ela existir.
 */
async function returnBlocks(campaignId: string, before: PlanContent, after: PlanContent, session: ClientSession) {
    const back = sessionsOut(after, before)
    if (!back.length) return
    // Da última união para a primeira: numa união de uniões, cada trecho termina na sessão em que nasceu.
    const preps = await sessionPreps().find({ campaignId, _id: { $in: back }, joined: { $exists: true } }, { session, projection: { joined: 1 } }).sort({ "joined.at": -1 }).toArray()
    const scenes = after.nodes.flatMap((node) => (node.kind === "scene" ? [node.id] : []))
    const saved = new Set<string>()
    for (const { _id: id, joined } of preps) {
        const rows = await sessionBlocks().find({ campaignId, _id: { $in: joined!.blocks }, sessionId: { $ne: id }, sceneId: { $nin: scenes } }, { session, projection: { sessionId: 1 } }).toArray()
        if (!rows.length) continue
        for (const holder of new Set(rows.map((row) => row.sessionId))) {
            if (!holder || saved.has(holder) || !before.nodes.some((node) => node.id === holder)) continue
            saved.add(holder)
            const own = scenesOf(before, holder)
            await snapshotPrep(campaignId, holder, "auto", { scenes: own, blocks: await loadPrepBlocks(campaignId, holder, own.map((scene) => scene.id), session) }, session)
        }
        await sessionBlocks().updateMany({ campaignId, _id: { $in: rows.map((row) => row._id) } }, { $set: { sessionId: id, sceneId: null }, $inc: { revision: 1 } }, { session })
    }
}

/** As uniões que valiam quando a versão do plano foi guardada: voltar a ela une de novo os roteiros, em vez de deixar um deles para trás. */
export async function joinsAt(campaignId: string, before: PlanContent, after: PlanContent, savedAt: Date, session: ClientSession): Promise<Map<string, string>> {
    const out = sessionsOut(before, after)
    if (!out.length) return new Map()
    const preps = await sessionPreps().find({ campaignId, _id: { $in: out }, "joined.at": { $lte: savedAt.getTime() } }, { session, projection: { joined: 1 } }).toArray()
    return new Map(preps.map((prep) => [prep._id, prep.joined!.into]))
}
