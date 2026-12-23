import type { ClientSession } from "mongoose"
import { sessionBlocks, sessionPreps } from "../../models/session-prep"
import type { PlanContent } from "../../plan/types"
import { holderIn, type Joins } from "../../session-prep/arrange"
import { loadPrepBlocks, scenesOf } from "./blocks"
import { ensurePrep, snapshotPrep } from "./versions"

/**
 * O roteiro acompanha as sessões unidas e separadas (DND-130), por qualquer tela. O das cenas já vai com elas. O que é da própria
 * sessão vai para a que a recebeu, depois do que ela tinha, e lembra onde nasceu (`home`): é assim que volta, como está agora, se a
 * união for desfeita. Se a sessão dele não existe nem está unida a nenhuma, ele volta para ela do mesmo jeito: fora do roteiro, à
 * espera de uma versão que a traga. A cópia de antes fica guardada nas sessões que mudam.
 */
export async function followSessions(campaignId: string, ownerId: string, before: PlanContent, after: PlanContent, joins: { before: Joins; after: Joins }, session: ClientSession) {
    const [was, now] = [holderIn(before, joins.before), holderIn(after, joins.after)]
    const sessions = [...new Set([...before.nodes, ...after.nodes].flatMap((node) => (node.kind === "session" ? [node.id] : [])))]
    if ([...sessions, ...Object.keys(joins.before), ...Object.keys(joins.after)].every((id) => was(id) === now(id))) return

    const left = sessions.filter((id) => was(id) === id && now(id) && now(id) !== id)
    const scenes = new Set(after.nodes.flatMap((node) => (node.kind === "scene" ? [node.id] : [])))
    const at = new Map(before.nodes.map((node, i) => [node.id, i]))
    const rows = await sessionBlocks().find({ campaignId, $or: [{ home: { $exists: true } }, { sceneId: null }] }, { session, projection: { sessionId: 1, sceneId: 1, home: 1, order: 1 } }).toArray()
    const moves = rows
        .flatMap(({ _id: id, sessionId, sceneId, home: born, order }) => {
            if (!sessionId || (sceneId && scenes.has(sceneId))) return []
            // Um trecho que está fora de onde a união o deixou é da sessão em que está.
            const home = born && [null, sessionId].includes(was(born)) ? born : sessionId
            const held = now(home)
            const to = held ?? (now(sessionId) ? home : null)
            if (!to || to === sessionId) return []
            // O que o mestre pôs numa cena que saiu volta à sessão dele, mas não abandona a cena quando a sessão toda sai com ela.
            if (sceneId && (!held || home === sessionId || (now(sessionId) !== sessionId && to !== home))) return []
            return [{ id, from: sessionId, to, home, order }]
        })
        .sort((a, b) => (at.get(a.from) ?? -1) - (at.get(b.from) ?? -1) || a.order - b.order)

    // Unir sessões em que ninguém escreveu não cria roteiro.
    const givers = await sessionPreps().find({ campaignId, _id: { $in: [...left, ...moves.map((move) => move.from)] } }, { session, projection: { _id: 1 } }).toArray()
    const involved = new Set(givers.map((row) => row._id))
    for (const id of new Set([...left.flatMap((from) => (involved.has(from) ? [now(from)!] : [])), ...moves.map((move) => move.to)])) {
        await ensurePrep(campaignId, ownerId, id, session)
        involved.add(id)
    }
    const next = new Map<string, number>()
    const moving = new Set(moves.map((move) => move.id))
    for (const id of involved) {
        const own = scenesOf(before, id)
        const blocks = await loadPrepBlocks(campaignId, id, own.map((scene) => scene.id), session)
        if (at.has(id)) await snapshotPrep(campaignId, id, "auto", { scenes: own, blocks }, session)
        next.set(id, Math.max(0, ...blocks.filter((block) => !block.sceneId && !moving.has(block.id)).map((block) => block.order + 1)))
    }
    const place = (id: string) => {
        const order = next.get(id)!
        next.set(id, order + 1)
        return order
    }
    if (moves.length)
        await sessionBlocks().bulkWrite(
            moves.map(({ id, to, home }) => ({
                updateOne: { filter: { _id: id, campaignId }, update: { $set: { sessionId: to, sceneId: null, order: place(to), ...(to === home ? {} : { home }) }, ...(to === home ? { $unset: { home: 1 as const } } : {}), $inc: { revision: 1 } } },
            })),
            { session },
        )
    // O que estava sendo escrito era para uma sessão que não existe mais.
    if (left.length) await sessionPreps().updateMany({ campaignId, _id: { $in: left }, state: "running" }, { $set: { state: "canceled", updatedAt: Date.now() }, $inc: { revision: 1, generation: 1 }, $unset: { claim: 1, until: 1 } }, { session })
}
