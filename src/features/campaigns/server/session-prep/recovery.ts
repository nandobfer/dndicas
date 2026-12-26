import mongoose from "mongoose"
import { sessionPreps } from "../../models/session-prep"
import { expireDrafts } from "../encounters/draft"
import { instance } from "../materials/uploads"
import { expireRoutes } from "../session-routes/draft"
import { free } from "../structure/job"
import { wakePreps } from "./wake"

/** Retomada (DND-130), na subida do servidor, na leitura da tela e na rotina de 1 minuto: a fila e a posse estão no banco. */
export async function recoverPreps(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    // As saídas de um encontro e os caminhos não são retomados: a chamada pode ter sido cobrada. Viram falha, e o mestre decide.
    await expireDrafts()
    await expireRoutes()
    const resumed = await sessionPreps().countDocuments({ instance: instance(), state: "running", ...free(Date.now()) })
    // Sem esperar: uma preparação pode levar muitos minutos.
    void import("./worker").then(({ sweepPreps }) => sweepPreps()).catch(() => undefined)
    return resumed
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da campanha, no máximo a cada 15 s. */
export async function resumePreps(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 15000) return
    checked.set(campaignId, now)
    if (await sessionPreps().findOne({ campaignId, state: "running", ...free(now) }, { projection: { _id: 1 } })) wakePreps()
}
