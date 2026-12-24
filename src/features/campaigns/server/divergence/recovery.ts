import mongoose from "mongoose"
import { divergenceRuns } from "../../models/divergences"
import { instance } from "../materials/uploads"
import { free } from "../structure/job"
import { wakeDivergences } from "./wake"

const PENDING = { state: { $in: ["waiting" as const, "running" as const] } }

/** Retomada (DND-133), na subida do servidor, na leitura da tela e na rotina de 1 minuto: a fila e a posse estão no banco. */
export async function recoverDivergences(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const resumed = await divergenceRuns().countDocuments({ instance: instance(), ...PENDING, ...free(Date.now()) })
    // Sem esperar: uma análise pode levar alguns minutos.
    void import("./worker").then(({ sweepDivergences }) => sweepDivergences()).catch(() => undefined)
    return resumed
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da campanha, no máximo a cada 15 s. */
export async function resumeDivergences(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 15000) return
    checked.set(campaignId, now)
    if (await divergenceRuns().findOne({ _id: campaignId, ...PENDING, ...free(now) }, { projection: { _id: 1 } })) wakeDivergences()
}
