import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** A partida mudou (DND-131): só o mestre é avisado, e o evento leva só a campanha. */
export async function notifyPlay(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.play, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança da partida")
    }
}

/** Só ação e códigos: título, cena, fato e anotação nunca entram. */
export async function auditPlay(userId: string, playId: string, depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade: "Partida", entidadeId: playId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ playId }, "Falha na auditoria da partida")
    }
}
