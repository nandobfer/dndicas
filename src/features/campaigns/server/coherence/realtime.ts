import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** Verificação, decisões ou hipótese mudaram (DND-143): só o mestre é avisado, e o evento leva só a campanha. */
export async function notifyCoherence(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.coherence, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança da coerência")
    }
}

/** Só ação, códigos e contagens: justificativa, hipótese e trecho nunca entram. */
export async function auditCoherence(userId: string, campaignId: string, depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade: "CoerenciaCampanha", entidadeId: campaignId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ campaignId }, "Falha na auditoria da coerência")
    }
}
