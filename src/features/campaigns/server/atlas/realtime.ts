import type { ClientSession } from "mongoose"
import { recordAudit } from "@/lib/db"
import type { AcaoAuditoriaTipo } from "@/lib/audit/record"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { Atlases } from "../../models/atlas"
import { authorizedUsers } from "../table-realtime"
import { playerViews } from "./view"

/**
 * Toda escrita que muda o que alguém recebe do atlas disputa o documento da campanha: a hierarquia, os limites e a imagem que cada uma leu
 * continuam valendo quando ela termina. Ele nasce aqui, para que a primeira escrita também seja disputada.
 */
export async function lockAtlas(campaignId: string, session: ClientSession) {
    const { matchedCount } = await Atlases.updateOne({ campaignId }, { $inc: { revision: 1 } }, { session })
    if (!matchedCount) await Atlases.create([{ campaignId, revision: 1 }], { session })
}

/**
 * Faz a escrita e diz quais jogadores passaram a receber algo diferente por causa dela. Chame com o atlas já disputado, na transação da
 * escrita: o que outra operação mudou no mesmo momento nunca entra na conta.
 */
export async function trackAtlas<T>(campaignId: string, session: ClientSession, write: () => Promise<T>): Promise<{ result: T; readers: string[] }> {
    const before = await playerViews(campaignId, session)
    const result = await write()
    const after = await playerViews(campaignId, session)
    return { result, readers: [...after].flatMap(([userId, view]) => (before.get(userId) === view ? [] : [userId])) }
}

/** Depois do commit, avisa o mestre e os `readers` que ainda têm acesso. O evento leva só a campanha. */
export async function announceAtlas(campaignId: string, ownerId: string, readers: readonly string[]) {
    try {
        const users = new Set([ownerId, ...readers])
        const allowed = (await authorizedUsers(campaignId)).filter((id) => users.has(id))
        if (allowed.length) await publishToChannels(allowed.map(campaignsUserChannel), CAMPAIGN_EVENTS.atlas, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança do atlas da campanha")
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
