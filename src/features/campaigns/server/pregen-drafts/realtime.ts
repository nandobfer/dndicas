import type { ClientSession } from "mongoose"
import AuditLog from "@/core/database/audit-log"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** A criação de personagens andou (DND-170): só o mestre é avisado, e o evento leva só a campanha. */
export async function notifyPregenDrafts(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.pregens, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança dos personagens em criação")
    }
}

/** Só ação e contagens: ideias, nomes, textos e segredos nunca entram. */
export async function auditPregenDrafts(userId: string, documentId: string, depois: Record<string, unknown>, session?: ClientSession) {
    if (session) {
        await AuditLog.create([{ action: "ATUALIZAR", collectionName: "PersonagemPreparado", documentId, userId, details: { depois } }], { session })
        return
    }
    try {
        await recordAudit({ userId, entidade: "PersonagemPreparado", entidadeId: documentId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ documentId }, "Falha na auditoria dos personagens em criação")
    }
}
