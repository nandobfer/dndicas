import type { mongo } from "mongoose"
import { castMembers, type CastMemberDoc } from "@/features/campaigns/models/cast"
import { stages, type StageDoc } from "@/features/campaigns/models/session-analysis"
import { deployment } from "@/lib/integrations/deployment"
import { logger } from "@/lib/logger"

/**
 * DND-156: a cota interna de imagens acabou. O que esperava por ela não volta sozinho, porque seria uma cobrança que ninguém pediu
 * agora: a espera termina como falha e o mestre tenta de novo quando quiser. Roda a cada boot e só toca o que ainda espera nesta
 * instalação.
 */
export async function releaseImageQuotaWaits(): Promise<{ portraits: number; illustrations: number }> {
    let instance: string
    try {
        instance = deployment("livekit").instance
    } catch {
        // Sem identidade, as filas também não andam; e uma migração que falha impediria o app de abrir o banco.
        logger.warn("[migration] Esperas da antiga cota de imagens não conferidas: identidade da instalação não confirmada")
        return { portraits: 0, illustrations: 0 }
    }
    const now = Date.now()
    // `retryAt` e o código `quota` só existem em documentos anteriores.
    const waiting = { instance, busy: true, "image.state": "queued", "image.retryAt": { $type: "date" } } as mongo.Filter<CastMemberDoc>
    const portraits = await castMembers().updateMany(waiting, [
        { $set: { busy: false, "image.state": "failed", "image.failure": "stopped", revision: { $add: ["$revision", 1] }, updatedAt: now } },
        { $unset: ["image.retryAt", "claim", "until"] },
    ])
    const illustrations = await stages().updateMany({ instance, state: "pending", code: "quota" } as unknown as mongo.Filter<StageDoc>, { $set: { state: "failed", code: "stopped", updatedAt: now } })
    const result = { portraits: portraits.modifiedCount, illustrations: illustrations.modifiedCount }
    if (result.portraits || result.illustrations) logger.info(result, "[migration] Esperas da antiga cota de imagens encerradas")
    return result
}
