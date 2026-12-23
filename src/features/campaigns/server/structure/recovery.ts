import mongoose from "mongoose"
import { structureItems, structures } from "../../models/structure"
import { logger } from "@/lib/logger"
import { instance } from "../materials/uploads"
import { linkApproved } from "./approve"
import { wakeStructure } from "./wake"

/**
 * Retomada (DND-128), na subida do servidor, na leitura da tela e na rotina de 1 minuto. A fila e a posse estão no banco: uma
 * rodada interrompida volta sozinha, e uma aprovação interrompida termina de ligar as fichas que já criou.
 */
const HALTED = 60000

export async function recoverStructures(): Promise<{ resumed: number; linked: number }> {
    if (mongoose.connection.readyState !== 1) return { resumed: 0, linked: 0 }
    const now = Date.now()
    const resumed = await structures().countDocuments({ instance: instance(), state: "running", next: { $lte: now }, $or: [{ until: { $exists: false } }, { until: { $lte: now } }] })
    // Sem esperar: uma rodada pode levar muitos minutos.
    void import("./worker").then(({ sweepStructures }) => sweepStructures()).catch(() => undefined)
    let linked = 0
    for (const campaignId of await structureItems().distinct("campaignId", { "applied.linked": false, updatedAt: { $lt: now - HALTED } })) linked += await finishLinks(String(campaignId))
    return { resumed, linked }
}

async function finishLinks(campaignId: string) {
    const doc = await structures().findOne({ _id: campaignId, instance: instance() }, { projection: { ownerId: 1 } })
    if (!doc) return 0
    return linkApproved(campaignId, doc.ownerId).then(({ count }) => count).catch((error: unknown) => {
        logger.warn({ campaignId, reason: (error as Error)?.name }, "Ligação das fichas aprovadas pendente.")
        return 0
    })
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da campanha, no máximo a cada 15 s. */
export async function resumeStructure(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 15000) return
    checked.set(campaignId, now)
    if (await structures().findOne({ _id: campaignId, state: "running", next: { $lte: now }, $or: [{ until: { $exists: false } }, { until: { $lte: now } }] }, { projection: { _id: 1 } })) wakeStructure()
    if (await structureItems().findOne({ campaignId, "applied.linked": false, updatedAt: { $lt: now - HALTED } }, { projection: { _id: 1 } })) void finishLinks(campaignId)
}
