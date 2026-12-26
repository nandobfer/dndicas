import mongoose from "mongoose"
import { conclusions } from "../../models/conclusion"
import { instance } from "../materials/uploads"
import { free } from "../structure/job"
import { wakeConclusion } from "./wake"

/** Retomada (DND-173), na subida do servidor, na leitura da tela e na rotina de 1 minuto: a fila e a posse estão no banco. */
export async function recoverConclusions(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const resumed = await conclusions().countDocuments({ instance: instance(), state: "running", ...free(Date.now()) })
    // Sem esperar: as sugestões podem levar alguns minutos.
    void import("./worker").then(({ sweepConclusion }) => sweepConclusion()).catch(() => undefined)
    return resumed
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da campanha, no máximo a cada 15 s. */
export async function resumeConclusion(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 15000) return
    checked.set(campaignId, now)
    if (await conclusions().findOne({ _id: campaignId, state: "running", ...free(now) }, { projection: { _id: 1 } })) wakeConclusion()
}
