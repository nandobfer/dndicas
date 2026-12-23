import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** A preparação de um lugar mudou (DND-136): só o mestre é avisado, e o evento leva só a campanha. */
export async function notifyPlaces(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.scenePrep, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança da preparação de um lugar")
    }
}

/** Só ação, contagens e identificadores: nomes, textos impressos e achados nunca entram. */
export async function auditPlace(userId: string, sceneId: string, depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade: "PreparacaoLugar", entidadeId: sceneId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ sceneId }, "Falha na auditoria da preparação de um lugar")
    }
}
