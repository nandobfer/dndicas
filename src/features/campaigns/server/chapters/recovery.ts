import mongoose from "mongoose"
import { chapterPreps } from "../../models/chapters"
import { instance } from "../materials/uploads"
import { free } from "../structure/job"
import { wakeChapters } from "./wake"

/** Retomada (DND-129), na subida do servidor, na leitura da tela e na rotina de 1 minuto: a fila e a posse estão no banco. */
export async function recoverChapters(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const resumed = await chapterPreps().countDocuments({ instance: instance(), state: "running", ...free(Date.now()) })
    // Sem esperar: uma preparação pode levar muitos minutos.
    void import("./worker").then(({ sweepChapters }) => sweepChapters()).catch(() => undefined)
    return resumed
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da campanha, no máximo a cada 15 s. */
export async function resumeChapters(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 15000) return
    checked.set(campaignId, now)
    if (await chapterPreps().findOne({ campaignId, state: "running", ...free(now) }, { projection: { _id: 1 } })) wakeChapters()
}
