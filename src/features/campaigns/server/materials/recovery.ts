import mongoose from "mongoose"
import { loadMaterialReader, readerAvailability } from "@/features/ai/server/material-reader"
import { loadSessionTranscription, transcriptionAvailability } from "@/features/ai/server/session-transcription"
import { versions } from "../../models/materials"
import { countResume } from "../preparation-telemetry"
import { cleanMaterials, instance } from "./uploads"
import { sweepMaterials } from "./worker"

/**
 * Retomada (DND-127), na subida do servidor e na rotina de 1 minuto. A fila está toda no banco: uma posse vencida volta
 * sozinha. Também devolve à fila o que parou por falta da IA, quando ela volta, e limpa os envios abandonados.
 */
export async function recoverMaterials(): Promise<{ removed: number; resumed: number }> {
    if (mongoose.connection.readyState !== 1) return { removed: 0, resumed: 0 }
    const removed = await cleanMaterials()
    const resumed = await resumeUnavailable()
    // Sem esperar a leitura: ela pode levar muitos minutos.
    void sweepMaterials().catch(() => undefined)
    return { removed, resumed }
}

async function resumeUnavailable() {
    const stopped = { instance: instance(), state: "waiting" as const, ai: true, failure: "unavailable" as const }
    if (!(await versions().findOne(stopped, { projection: { _id: 1 } }))) return 0
    const [reader, speech] = await Promise.all([loadMaterialReader().then(({ settings }) => readerAvailability(settings)), loadSessionTranscription().then(({ settings }) => transcriptionAvailability(settings.transcription))])
    let resumed = 0
    for (const [available, kind] of [
        [reader.available, { $ne: "audio" as const }],
        [speech.available, "audio" as const],
    ] as const)
        if (available) resumed += (await versions().updateMany({ ...stopped, kind }, { $set: { state: "queued", phase: "ai", next: 0, attempts: 0, updatedAt: Date.now() }, $unset: { failure: 1, compared: 1 } })).modifiedCount
    countResume("material.import", "automatic", resumed)
    return resumed
}

const checked = new Map<string, number>()
/** Leitura da tela: acorda a fila da campanha, no máximo a cada 15 s. */
export async function resumeCampaign(campaignId: string) {
    const now = Date.now()
    if (now - (checked.get(campaignId) ?? 0) < 15000) return
    checked.set(campaignId, now)
    const stuck = await versions().findOne({ campaignId, state: { $in: ["queued", "reading"] }, next: { $lte: now }, $or: [{ until: { $exists: false } }, { until: { $lte: now } }] }, { projection: { _id: 1 } })
    if (stuck) (await import("./wake")).wakeMaterials()
}
