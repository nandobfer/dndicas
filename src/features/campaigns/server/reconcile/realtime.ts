import type { ClientSession } from "mongoose"
import AuditLog from "@/core/database/audit-log"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** As propostas ou uma decisão mudaram (DND-134): só o mestre é avisado, e o evento leva só a campanha. `count`: a conta da comparação também mudou. */
export async function notifyReconcile(campaignId: string, ownerId: string, count = false) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.reconcile, { campaignId })
        if (count) await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.divergences, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança dos ajustes da preparação")
    }
}

/** Só ação, códigos e contagens: nenhum texto do plano, da proposta ou da orientação. Com `session`, o evento existe se, e somente se, a mudança valeu. */
export async function auditReconcile(userId: string, campaignId: string, depois: Record<string, unknown>, session?: ClientSession) {
    if (session) {
        await AuditLog.create([{ action: "ATUALIZAR", collectionName: "AjustesPreparacao", documentId: campaignId, userId, details: { depois } }], { session })
        return
    }
    try {
        await recordAudit({ userId, entidade: "AjustesPreparacao", entidadeId: campaignId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ campaignId }, "Falha na auditoria dos ajustes da preparação")
    }
}
