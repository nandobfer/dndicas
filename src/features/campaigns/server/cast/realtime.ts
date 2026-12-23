import type { ClientSession } from "mongoose"
import AuditLog from "@/core/database/audit-log"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** O elenco de uma sessão mudou (DND-135): só o mestre é avisado, e o evento leva só a campanha. */
export async function notifyCast(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.cast, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança do elenco da sessão")
    }
}

/** Só ação e contagens: nomes, textos e segredos nunca entram. */
export async function auditCast(userId: string, documentId: string, depois: Record<string, unknown>, session?: ClientSession) {
    if (session) {
        await AuditLog.create([{ action: "ATUALIZAR", collectionName: "ElencoSessao", documentId, userId, details: { depois } }], { session })
        return
    }
    try {
        await recordAudit({ userId, entidade: "ElencoSessao", entidadeId: documentId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ documentId }, "Falha na auditoria do elenco da sessão")
    }
}
