import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** O desfecho ou um texto do final mudou (DND-173): só o mestre é avisado, e o evento leva só a campanha. Publicar avisa os jogadores pelo Diário. */
export async function notifyConclusion(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.conclusion, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança do final da história")
    }
}

/** Só ação, ids e contagens: título e texto nunca entram. */
export async function auditConclusion(userId: string, campaignId: string, depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade: "FinalCampanha", entidadeId: campaignId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ campaignId }, "Falha na auditoria do final da história")
    }
}
