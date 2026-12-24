import { distributions } from "../../../models/cast-distribution"

export interface Asked {
    sceneId: string
    /** Pedido que o mestre confirmou; nulo, a autorização dada no preparo. */
    quote: string | null
}
/** Põe cenas na fila da IA. Uma cena que já está nela não entra de novo, nem com dois cliques ao mesmo tempo. */
export async function queueAnalyses(sessionId: string, scenes: readonly Asked[], model: string, auto = false): Promise<number> {
    let queued = 0
    for (const { sceneId, quote } of scenes) {
        const at = Date.now()
        const done = auto ? { $addToSet: { "auto.done": sceneId } } : {}
        // A autorização do preparo vale uma vez por cena, mesmo com duas passadas.
        const open = auto ? { "auto.model": model, "auto.done": { $ne: sceneId } } : {}
        const again = await distributions().updateOne(
            { _id: sessionId, ...open, analyses: { $elemMatch: { sceneId, state: { $in: ["done", "failed"] } } } },
            { $set: { busy: true, next: at, "analyses.$.state": "queued", "analyses.$.failure": null, "analyses.$.model": model, "analyses.$.quote": quote, "analyses.$.at": at }, $inc: { "analyses.$.round": 1 }, ...done },
        )
        if (again.matchedCount) {
            queued++
            continue
        }
        const first = await distributions().updateOne({ _id: sessionId, ...open, "analyses.sceneId": { $ne: sceneId } }, { $set: { busy: true, next: at }, $push: { analyses: { sceneId, state: "queued", failure: null, round: 1, model, quote, key: null, reused: false, at } }, ...done })
        queued += first.matchedCount
    }
    return queued
}
