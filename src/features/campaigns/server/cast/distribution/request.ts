import mongoose from "mongoose"
import { logger } from "@/lib/logger"
import { castMembers } from "../../../models/cast"
import { distributions } from "../../../models/cast-distribution"
import { instance } from "../../materials/uploads"
import { wakeDistributions } from "./wake"

/** Mudanças seguidas (fichas, mapa, roteiro) entram na mesma passada. */
const DEBOUNCE = 2000

/** Pede uma passada da sessão. Um pedido feito durante outra não se perde: ela confere `asked` antes de terminar. */
export async function askDistribution(campaignId: string, ownerId: string, sessionId: string, delay = 0) {
    const now = Date.now()
    await distributions().updateOne(
        { _id: sessionId },
        { $set: { campaignId, ownerId, instance: instance(), busy: true, failed: false, attempts: 0, next: now + delay, updatedAt: now }, $inc: { asked: 1 }, $setOnInsert: { done: 0, analyses: [], auto: null } },
        { upsert: true },
    )
    wakeDistributions(delay)
}

/** Gatilho automático, depois do commit de quem o chamou: nunca o impede nem o desfaz. Sem `sessionId`, todas as sessões com elenco. */
export async function requestDistribution(campaignId: string, ownerId: string, sessionId?: string) {
    if (mongoose.connection.readyState !== 1) return
    try {
        // Sessão sem elenco não tem quem distribuir.
        const sessions = await castMembers().distinct("sessionId", { campaignId, ...(sessionId ? { sessionId } : {}) })
        for (const id of sessions) await askDistribution(campaignId, ownerId, id, DEBOUNCE)
    } catch (error) {
        logger.warn({ module: "campaign-distribution", campaignId, reason: (error as Error)?.name }, "Não foi possível pedir a distribuição do elenco.")
    }
}
