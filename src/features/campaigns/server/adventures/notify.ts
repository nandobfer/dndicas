import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"

const EVERY = 1500
const sent = new Map<string, number>()
/** O andamento mudou (DND-146): só quem pediu a cópia é avisado, e o evento leva só o id dela. `soon`: um andamento, que pode esperar. */
export async function notifyCopy(copyId: string, ownerId: string, soon = false) {
    if (soon && Date.now() - (sent.get(copyId) ?? 0) < EVERY) return
    if (soon) sent.set(copyId, Date.now())
    else sent.delete(copyId)
    try {
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.copies, { copyId })
    } catch {
        logger.warn({ copyId }, "Falha ao avisar o andamento da cópia de preparação")
    }
}

/** Só ids, contagens, versão escolhida e motivo: nenhum nome nem texto. */
export async function auditCopy(userId: string, copyId: string, acao: "CRIAR" | "ATUALIZAR", depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade: "CopiaPreparacao", entidadeId: copyId, acao, depois })
    } catch {
        logger.warn({ copyId }, "Falha na auditoria da cópia de preparação")
    }
}
