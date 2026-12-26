import type { ClientSession } from "mongoose"
import AuditLog from "@/core/database/audit-log"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** A proposta ou o andamento mudou (DND-145): só o mestre é avisado, e o evento leva só a campanha. */
export async function notifyHistory(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.history, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança do histórico da campanha")
    }
}

/**
 * Uma sessão importada já saiu desta campanha. A partida é apagada e nada mais guarda a data dela: a auditoria da retirada, gravada na mesma
 * transação, é o que resta para saber que a primeira partida de hoje pode não ter sido a primeira.
 */
export const sessionWithdrawn = async (campaignId: string) => Boolean(await AuditLog.exists({ collectionName: "HistoricoCampanha", documentId: campaignId, "details.depois.action": "retirar", "details.depois.kind": "session" }))

/** Auditoria só com ação e contagens: textos, nomes e citações nunca entram. Com `session`, entra na mesma transação da mudança. */
export async function auditHistory(userId: string, campaignId: string, depois: Record<string, unknown>, session?: ClientSession) {
    if (session) {
        await AuditLog.create([{ action: "ATUALIZAR", collectionName: "HistoricoCampanha", documentId: campaignId, userId, details: { depois } }], { session })
        return
    }
    try {
        await recordAudit({ userId, entidade: "HistoricoCampanha", entidadeId: campaignId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ campaignId }, "Falha na auditoria do histórico da campanha")
    }
}
