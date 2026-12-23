import mongoose from "mongoose"
import { scenePreps } from "../../models/scene-prep"
import { instance } from "../materials/uploads"
import { free } from "../structure/job"
import { wakePlaces } from "./wake"

const waiting = (now: number) => ({ "tasks.0": { $exists: true }, ...free(now) })

/** Retomada (DND-136), na subida do servidor, na leitura da tela e na rotina de 1 minuto: a fila e a posse estão no banco. */
export async function recoverPlaces(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const resumed = await scenePreps().countDocuments({ instance: instance(), ...waiting(Date.now()) })
    // Sem esperar: um lote pode levar muitos minutos.
    void import("./worker").then(({ sweepPlaces }) => sweepPlaces()).catch(() => undefined)
    return resumed
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da campanha, no máximo a cada 15 s. */
export async function resumePlaces(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 15000) return
    checked.set(campaignId, now)
    if (await scenePreps().findOne({ campaignId, ...waiting(now) }, { projection: { _id: 1 } })) wakePlaces()
}
