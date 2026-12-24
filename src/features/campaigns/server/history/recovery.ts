import mongoose from "mongoose"
import { histories } from "../../models/history"
import { instance } from "../materials/uploads"
import { free } from "../structure/job"
import { wakeHistory } from "./wake"

/** Retomada (DND-145), na subida do servidor, na leitura da tela e na rotina de 1 minuto: a fila e a posse estão no banco. */
export async function recoverHistories(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const resumed = await histories().countDocuments({ instance: instance(), state: "running", ...free(Date.now()) })
    // Sem esperar: uma rodada pode levar muitos minutos.
    void import("./worker").then(({ sweepHistories }) => sweepHistories()).catch(() => undefined)
    return resumed
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da campanha, no máximo a cada 15 s. */
export async function resumeHistory(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 15000) return
    checked.set(campaignId, now)
    if (await histories().findOne({ _id: campaignId, state: "running", ...free(now) }, { projection: { _id: 1 } })) wakeHistory()
}
