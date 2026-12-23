import mongoose from "mongoose"
import { castMembers } from "../../models/cast"
import { instance } from "../materials/uploads"
import { free } from "../structure/job"
import { wakeCast } from "./wake"

/** Retomada (DND-135), na subida do servidor, na leitura da tela e na rotina de 1 minuto: a fila e a posse estão no banco. */
export async function recoverCast(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const resumed = await castMembers().countDocuments({ instance: instance(), busy: true, ...free(Date.now()) })
    // Sem esperar: uma ficha escrita pela IA pode levar minutos.
    void import("./worker").then(({ sweepCast }) => sweepCast()).catch(() => undefined)
    return resumed
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da campanha, no máximo a cada 15 s. */
export async function resumeCast(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 15000) return
    checked.set(campaignId, now)
    if (await castMembers().findOne({ campaignId, busy: true, ...free(now) }, { projection: { _id: 1 } })) wakeCast()
}
