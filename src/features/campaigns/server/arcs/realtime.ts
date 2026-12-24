import { recordAudit } from "@/lib/db"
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

/** Só ação e ids: nome, texto e motivo nunca entram. */
export async function auditArcs(userId: string, campaignId: string, depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade: "ArcosCampanha", entidadeId: campaignId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ campaignId }, "Falha na auditoria dos arcos")
    }
}
