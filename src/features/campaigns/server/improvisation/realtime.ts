import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** Um improviso mudou (DND-144): só o mestre é avisado, e o evento leva só a campanha. */
export async function notifyImprovisations(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.improvisations, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança do improviso")
    }
}

/** Só ação, tipo e contagens: título, texto e nomes nunca entram. */
export async function auditImprovisation(userId: string, id: string, depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade: "ImprovisoCampanha", entidadeId: id, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ id }, "Falha na auditoria do improviso")
    }
}
