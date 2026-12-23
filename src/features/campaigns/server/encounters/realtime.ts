import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** Um encontro mudou (DND-137): só o mestre é avisado, e o evento leva só a campanha. */
export async function notifyEncounters(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.encounters, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança do encontro")
    }
}
/** Só ação e contagens: nomes, notas e posições nunca entram. */
export async function auditEncounter(userId: string, blockId: string, depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade: "EncontroSessao", entidadeId: blockId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ blockId }, "Falha na auditoria do encontro")
    }
}
