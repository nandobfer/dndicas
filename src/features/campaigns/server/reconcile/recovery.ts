import mongoose from "mongoose"
import { reconcileRuns } from "../../models/reconcile"
import { instance } from "../materials/uploads"
import { free } from "../structure/job"
import { wakeReconcile } from "./wake"

const PENDING = { state: "running" as const }

/** Retomada (DND-134), na subida do servidor, na leitura da tela e na rotina de 1 minuto: a fila e a posse estão no banco. */
export async function recoverReconcile(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const resumed = await reconcileRuns().countDocuments({ instance: instance(), ...PENDING, ...free(Date.now()) })
    // Sem esperar: uma rodada pode levar alguns minutos.
    void import("./worker").then(({ sweepReconcile }) => sweepReconcile()).catch(() => undefined)
    return resumed
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da campanha, no máximo a cada 15 s. */
export async function resumeReconcile(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 15000) return
    checked.set(campaignId, now)
    if (await reconcileRuns().findOne({ _id: campaignId, ...PENDING, ...free(now) }, { projection: { _id: 1 } })) wakeReconcile()
}
