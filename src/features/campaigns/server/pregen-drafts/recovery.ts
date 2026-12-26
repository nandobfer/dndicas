import mongoose from "mongoose"
import { pregenBatches, pregenDrafts } from "../../models/pregen-drafts"
import { instance } from "../materials/uploads"
import { free } from "../structure/job"
import { wakePregens } from "./wake"

/** Retomada (DND-170), na subida do servidor, na leitura da tela e na rotina de 1 minuto: a fila e a posse estão no banco. */
export async function recoverPregenDrafts(): Promise<number> {
    if (mongoose.connection.readyState !== 1) return 0
    const waiting = { instance: instance(), busy: true, ...free(Date.now()) }
    const [batches, drafts] = await Promise.all([pregenBatches().countDocuments(waiting), pregenDrafts().countDocuments(waiting)])
    // Sem esperar: uma ficha escrita pela IA pode levar minutos.
    void import("./worker").then(({ sweepPregens }) => sweepPregens()).catch(() => undefined)
    return batches + drafts
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da campanha, no máximo a cada 15 s. */
export async function resumePregenDrafts(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 15000) return
    checked.set(campaignId, now)
    const waiting = { campaignId, busy: true, ...free(now) }
    const only = { projection: { _id: 1 } } as const
    if ((await pregenBatches().findOne(waiting, only)) ?? (await pregenDrafts().findOne(waiting, only))) wakePregens()
}
