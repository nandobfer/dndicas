import { distributions } from "../../../models/cast-distribution"

/** Põe cenas na fila da IA. Uma cena que já está nela não entra de novo, nem com dois cliques ao mesmo tempo. */
export async function queueAnalyses(sessionId: string, sceneIds: readonly string[], model: string, auto = false): Promise<number> {
    let queued = 0
    for (const sceneId of sceneIds) {
        const at = Date.now()
        const done = auto ? { $addToSet: { "auto.done": sceneId } } : {}
        // A autorização do preparo vale uma vez por cena, mesmo com duas passadas.
        const open = auto ? { "auto.model": model, "auto.done": { $ne: sceneId } } : {}
        const again = await distributions().updateOne(
            { _id: sessionId, ...open, analyses: { $elemMatch: { sceneId, state: { $in: ["done", "failed"] } } } },
            { $set: { busy: true, next: at, "analyses.$.state": "queued", "analyses.$.failure": null, "analyses.$.model": model, "analyses.$.at": at }, $inc: { "analyses.$.round": 1 }, ...done },
        )
        if (again.matchedCount) {
            queued++
            continue
        }
        const first = await distributions().updateOne({ _id: sessionId, ...open, "analyses.sceneId": { $ne: sceneId } }, { $set: { busy: true, next: at }, $push: { analyses: { sceneId, state: "queued", failure: null, round: 1, model, key: null, reused: false, at } }, ...done })
        queued += first.matchedCount
    }
    return queued
}
