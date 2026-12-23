import type { ClientSession } from "mongoose"
import AuditLog from "@/core/database/audit-log"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** A proposta ou o andamento mudou (DND-128): só o mestre é avisado, e o evento leva só a campanha. */
export async function notifyStructure(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.structure, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança da estruturação da campanha")
    }
}

/**
 * Auditoria só com ação e contagens: ideia, textos e nomes nunca entram. Com `session`, o evento entra na mesma transação da
 * mudança: existe se, e somente se, ela valeu.
 */
export async function auditStructure(userId: string, campaignId: string, acao: Parameters<typeof recordAudit>[0]["acao"], depois: Record<string, unknown>, session?: ClientSession) {
    if (session) {
        await AuditLog.create([{ action: acao, collectionName: "EstruturaCampanha", documentId: campaignId, userId, details: { depois } }], { session })
        return
    }
    try {
        await recordAudit({ userId, entidade: "EstruturaCampanha", entidadeId: campaignId, acao, depois })
    } catch {
        logger.warn({ campaignId }, "Falha na auditoria da estruturação da campanha")
    }
}
