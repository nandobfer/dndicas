import { recordAudit } from "@/lib/db"
import type { AcaoAuditoriaTipo } from "@/lib/audit/record"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { authorizedUsers } from "../table-realtime"
import { playerViews } from "./view"

/**
 * Aviso de que o atlas mudou (DND-140). Chame antes de escrever; o que volta avisa depois. O evento leva só a campanha: vai ao mestre e a
 * quem passou a receber algo diferente. Uma mudança no que está oculto não dá sinal a ninguém.
 */
export async function watchAtlas(campaignId: string, ownerId: string): Promise<() => Promise<void>> {
    const before = await playerViews(campaignId)
    return async () => {
        try {
            const after = await playerViews(campaignId)
            const users = new Set([ownerId, ...[...after].flatMap(([userId, view]) => (before.get(userId) === view ? [] : [userId]))])
            const allowed = (await authorizedUsers(campaignId)).filter((id) => users.has(id))
            if (allowed.length) await publishToChannels(allowed.map(campaignsUserChannel), CAMPAIGN_EVENTS.atlas, { campaignId })
        } catch {
            logger.warn({ campaignId }, "Falha ao avisar a mudança do atlas da campanha")
        }
    }
}

/** Só ids e ações: nomes, textos e coordenadas nunca entram. */
export async function auditAtlas(userId: string, entidade: "LugarAtlas" | "MarcaAtlas" | "ViagemAtlas", entidadeId: string, acao: AcaoAuditoriaTipo, depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade, entidadeId, acao, depois })
    } catch {
        logger.warn({ entidadeId }, "Falha na auditoria do atlas da campanha")
    }
}
