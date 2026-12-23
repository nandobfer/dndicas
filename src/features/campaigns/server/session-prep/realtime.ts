import type { ClientSession } from "mongoose"
import AuditLog from "@/core/database/audit-log"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** O roteiro ou o andamento de uma sessão mudou (DND-130): só o mestre é avisado, e o evento leva só a campanha. */
export async function notifyPreps(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.sessionPrep, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança da preparação de sessões")
    }
}

/** Só ação e contagens: orientação, textos e nomes nunca entram. Com `session`, o evento existe se, e somente se, a mudança valeu. */
export async function auditPrep(userId: string, sessionId: string, depois: Record<string, unknown>, session?: ClientSession) {
    if (session) {
        await AuditLog.create([{ action: "ATUALIZAR", collectionName: "PreparacaoSessao", documentId: sessionId, userId, details: { depois } }], { session })
        return
    }
    try {
        await recordAudit({ userId, entidade: "PreparacaoSessao", entidadeId: sessionId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ sessionId }, "Falha na auditoria da preparação de uma sessão")
    }
}
