import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** O andamento da one-shot mudou (DND-174): só o mestre é avisado, e o evento leva só a campanha. */
export async function notifyOneShot(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.oneShot, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar o andamento da one-shot")
    }
}
/** Só ação, etapa, nível e contagens: a ideia e os nomes nunca entram. */
export async function auditOneShot(userId: string, campaignId: string, depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade: "PreparacaoOneShot", entidadeId: campaignId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ campaignId }, "Falha na auditoria da preparação da one-shot")
    }
}
