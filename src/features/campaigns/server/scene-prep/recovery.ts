import mongoose from "mongoose"
import { logger } from "@/lib/logger"
import { MapAssets } from "../../models/maps"
import { Assets } from "../../models/media"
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

/**
 * Rotina de 1 minuto: apaga o que uma queda ou uma parada deixou pendente há mais de um dia, sem depender de outro envio na campanha.
 * Envios em andamento são mais novos que isso, e uma imagem promovida já não está pendente.
 */
export async function cleanPlaces(): Promise<{ removed: number; failed: number }> {
    const result = { removed: 0, failed: 0 }
    if (mongoose.connection.readyState !== 1) return result
    const [{ ABANDONED, cleanFiles }, { discardAsset }] = await Promise.all([import("../media/files"), import("../map-assets")])
    const before = new Date(Date.now() - ABANDONED)
    // "cleanup" é uma limpeza que começou e não terminou: pode ser refeita já.
    const images = (await Assets.find({ "derived.operation": { $exists: true }, status: { $in: ["pending", "cleanup"] } }).select("campaignId status createdAt").lean()).filter((row) => row.status === "cleanup" || row.createdAt < before)
    for (const campaignId of new Set(images.map((row) => row.campaignId)))
        await cleanFiles(campaignId).catch((error: unknown) => logger.warn({ module: "campaign-scene-prep", campaignId, reason: (error as Error)?.name }, "Limpeza de ambientação abandonada."))
    const maps = await MapAssets.find({ "origin.source": { $exists: true }, $or: [{ state: "pending", createdAt: { $lt: before } }, { state: "cleanup" }] }).select("_id").sort({ updatedAt: 1 }).lean()
    for (const { _id } of maps.slice(0, 20)) await discardAsset(String(_id))
    // Só conta como removido o registro que não existe mais, seja qual for o motivo de ter ficado.
    result.failed = (await Assets.countDocuments({ _id: { $in: images.map((row) => row._id) } })) + (await MapAssets.countDocuments({ _id: { $in: maps.map((row) => row._id) } }))
    result.removed = images.length + maps.length - result.failed
    return result
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da campanha, no máximo a cada 15 s. */
export async function resumePlaces(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 15000) return
    checked.set(campaignId, now)
    if (await scenePreps().findOne({ campaignId, ...waiting(now) }, { projection: { _id: 1 } })) wakePlaces()
}
