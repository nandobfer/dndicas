import mongoose from "mongoose"
import { oneShotRuns } from "../../models/oneshot"
import { instance } from "../materials/uploads"
import { free } from "../structure/job"
import { wakeOneShots } from "./wake"

/** Retomada (DND-174), na subida do servidor, na leitura da tela e na rotina de 1 minuto: o andamento e a posse estão no banco. */
export async function recoverOneShots(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const resumed = await oneShotRuns().countDocuments({ instance: instance(), state: "running", ...free(Date.now()) })
    void import("./worker").then(({ sweepOneShots }) => sweepOneShots()).catch(() => undefined)
    return resumed
}

const checked = new Map<string, number>()
/** Leitura da tela: o que esperava o mestre é olhado já, porque ele pode ter acabado de decidir. */
export async function resumeOneShot(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 3000) return
    checked.set(campaignId, now)
    const found = await oneShotRuns().updateOne({ _id: campaignId, state: { $in: ["running", "waiting"] }, "pause.kind": { $nin: ["budget", "price"] }, attempts: 0 }, { $min: { next: now } })
    if (found.matchedCount) wakeOneShots()
}
