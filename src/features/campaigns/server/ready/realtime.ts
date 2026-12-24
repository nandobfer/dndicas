import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** A conferência mudou (DND-138): só o mestre é avisado, e o evento leva só a campanha. */
export async function notifyReady(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.ready, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança da conferência da sessão")
    }
}
/** Só ação, nível e contagens: nomes e textos do roteiro nunca entram. */
export async function auditReady(userId: string, sessionId: string, depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade: "ConferenciaSessao", entidadeId: sessionId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ sessionId }, "Falha na auditoria da conferência da sessão")
    }
}
