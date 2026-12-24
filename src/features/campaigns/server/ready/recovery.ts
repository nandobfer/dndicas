import mongoose from "mongoose"
import { readyRuns } from "../../models/ready"
import { instance } from "../materials/uploads"
import { free } from "../structure/job"
import { wakeReady } from "./wake"

/** Retomada (DND-138), na subida do servidor, na leitura da tela e na rotina de 1 minuto: o andamento e a posse estão no banco. */
export async function recoverReady(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const resumed = await readyRuns().countDocuments({ instance: instance(), state: "running", ...free(Date.now()) })
    void import("./worker").then(({ sweepReady }) => sweepReady()).catch(() => undefined)
    return resumed
}

const checked = new Map<string, number>()
/** Leitura da tela: no máximo a cada 15 s. O que esperava o mestre é olhado já, porque ele pode ter acabado de decidir. */
export async function resumeReady(sessionId: string) {
    const now = Date.now()
    if (now - (checked.get(sessionId) ?? 0) < 15000) return
    checked.set(sessionId, now)
    const found = await readyRuns().updateOne({ _id: sessionId, state: { $in: ["running", "waiting"] } }, { $min: { next: now } })
    if (found.matchedCount) wakeReady()
}
