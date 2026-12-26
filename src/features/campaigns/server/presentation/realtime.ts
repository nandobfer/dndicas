import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { MemberModel } from "../../models"
import { isMaster } from "../materials/access"

/** `all`: mudou o que o grupo lê. `owner`: rascunho ou sugestão, que só o mestre pode saber que existem. O evento leva só a campanha. */
export async function notifyPresentation(campaignId: string, ownerId: string, audience: "all" | "owner") {
    try {
        const users = audience === "all" ? await MemberModel.distinct("userId", { campaignId, status: "joined" }) : (await isMaster(campaignId, ownerId)) ? [ownerId] : []
        await publishToChannels(users.map(campaignsUserChannel), CAMPAIGN_EVENTS.presentation, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança da apresentação da aventura")
    }
}

/** Só ação e tamanho: o texto e os nomes citados nunca entram. */
export async function auditPresentation(userId: string, campaignId: string, depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade: "ApresentacaoCampanha", entidadeId: campaignId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ campaignId }, "Falha na auditoria da apresentação da aventura")
    }
}
