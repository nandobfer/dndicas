import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** A análise ou uma decisão mudou (DND-133): só o mestre é avisado, e o evento leva só a campanha. */
export async function notifyDivergences(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.divergences, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança das divergências")
    }
}

/** Só ação e códigos: título, fato e motivo nunca entram. */
export async function auditDivergences(userId: string, campaignId: string, depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade: "DivergenciasCampanha", entidadeId: campaignId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ campaignId }, "Falha na auditoria das divergências")
    }
}
