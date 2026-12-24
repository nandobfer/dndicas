import type { ClientSession } from "mongoose"
import AuditLog from "@/core/database/audit-log"
import { recordAudit } from "@/lib/db"
import { currentAuditOrigin } from "@/lib/db/audit-origin"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** Tempo, relógios ou leitura mudaram (DND-141): só o mestre é avisado, e o evento leva só a campanha. */
export async function notifyArcs(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.arcs, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança dos arcos")
    }
}

/**
 * O evento entra na transação da mudança: existe se, e somente se, ela valeu. Só ação e ids: nome, texto e motivo nunca entram. A origem
 * (MCP) é anotada aqui porque `recordAudit` não participa de transação; quem simula outra conta nem chega (`route.ts`).
 */
export async function auditStory(userId: string, campaignId: string, action: Record<string, unknown>, session: ClientSession) {
    const origin = currentAuditOrigin()
    const depois = { ...action, ...(origin ? { via: origin.via, ...(origin.token ? { token: origin.token } : {}) } : {}) }
    await AuditLog.create([{ action: "ATUALIZAR", collectionName: "ArcosCampanha", documentId: campaignId, userId, details: { depois } }], { session })
}

/** Para o que não passa por `writeStory`. Só ação e ids: nome, texto e motivo nunca entram. */
export async function auditArcs(userId: string, campaignId: string, depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade: "ArcosCampanha", entidadeId: campaignId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ campaignId }, "Falha na auditoria dos arcos")
    }
}
