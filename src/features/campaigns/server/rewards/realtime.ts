import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { MemberModel } from "../../models"
import { isMaster } from "../materials/access"

/** Avisos das entregas (DND-138). Nenhum leva nome, valor ou prêmio: só a campanha. */
export async function notifyRewards(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.rewards, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança das recompensas")
    }
}
/** "Você recebeu algo novo na ficha", só para quem recebeu. */
export async function notifyReceived(campaignId: string, ownerId: string, memberIds: readonly string[]) {
    if (!memberIds.length) return
    try {
        const users = (await MemberModel.distinct("userId", { campaignId, status: "joined", _id: { $in: [...memberIds] } })).filter((id) => id !== ownerId)
        if (users.length) await publishToChannels(users.map(campaignsUserChannel), CAMPAIGN_EVENTS.received, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar quem recebeu uma recompensa")
    }
}
/** Só ação, ids e contagens: o que foi entregue é segredo do mestre até a ficha do jogador. */
export async function auditReward(userId: string, blockId: string, depois: Record<string, unknown>) {
    await recordAudit({ userId, entidade: "RecompensaCampanha", entidadeId: blockId, acao: "ATUALIZAR", depois })
}
