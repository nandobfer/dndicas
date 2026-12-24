import mongoose from "mongoose"
import { coherenceRuns } from "../../models/coherence"
import { instance } from "../materials/uploads"
import { free } from "../structure/job"
import { wakeCoherence } from "./wake"

/** Retomada (DND-143), na subida do servidor, na leitura da tela e na rotina de 1 minuto: a fila e a posse estão no banco. */
export async function recoverCoherence(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const resumed = await coherenceRuns().countDocuments({ instance: instance(), state: "running", ...free(Date.now()) })
    // Sem esperar: uma leitura pode levar alguns minutos.
    void import("./worker").then(({ sweepCoherence }) => sweepCoherence()).catch(() => undefined)
    return resumed
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da campanha, no máximo a cada 15 s. */
export async function resumeCoherence(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 15000) return
    checked.set(campaignId, now)
    if (await coherenceRuns().findOne({ _id: campaignId, state: "running", ...free(now) }, { projection: { _id: 1 } })) wakeCoherence()
}
