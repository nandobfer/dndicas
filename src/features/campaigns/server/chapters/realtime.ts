import type { ClientSession } from "mongoose"
import AuditLog from "@/core/database/audit-log"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "../materials/access"

/** A proposta ou o andamento de um capítulo mudou (DND-129): só o mestre é avisado, e o evento leva só a campanha. */
export async function notifyChapters(campaignId: string, ownerId: string) {
    try {
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.chapters, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança da preparação de capítulos")
    }
}

/** Só ação e contagens: orientação, textos e nomes nunca entram. Com `session`, o evento existe se, e somente se, a mudança valeu. */
export async function auditChapter(userId: string, chapterId: string, depois: Record<string, unknown>, session?: ClientSession) {
    if (session) {
        await AuditLog.create([{ action: "ATUALIZAR", collectionName: "PreparacaoCapitulo", documentId: chapterId, userId, details: { depois } }], { session })
        return
    }
    try {
        await recordAudit({ userId, entidade: "PreparacaoCapitulo", entidadeId: chapterId, acao: "ATUALIZAR", depois })
    } catch {
        logger.warn({ chapterId }, "Falha na auditoria da preparação de um capítulo")
    }
}
