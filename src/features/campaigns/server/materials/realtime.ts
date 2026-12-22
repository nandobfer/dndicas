import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { isMaster } from "./access"

const EVERY = 1500
const waiting = new Map<string, ReturnType<typeof setTimeout>>()
const sent = new Map<string, number>()

async function publish(campaignId: string, ownerId: string) {
    sent.set(campaignId, Date.now())
    try {
        // Conferido na hora do envio: o acesso pode ter mudado desde o pedido do aviso.
        if (!(await isMaster(campaignId, ownerId))) return
        await publishToChannels([campaignsUserChannel(ownerId)], CAMPAIGN_EVENTS.materials, { campaignId })
    } catch {
        logger.warn({ campaignId }, "Falha ao avisar a mudança dos materiais da campanha")
    }
}

/** Os materiais mudaram (DND-127): só o mestre é avisado, e o evento leva só a campanha. Uma leitura longa avisa aos poucos. */
export async function notifyMaterials(campaignId: string, ownerId: string) {
    if (waiting.has(campaignId)) return
    const wait = (sent.get(campaignId) ?? 0) + EVERY - Date.now()
    if (wait <= 0) return publish(campaignId, ownerId)
    const timer = setTimeout(() => {
        waiting.delete(campaignId)
        void publish(campaignId, ownerId)
    }, wait)
    timer.unref?.()
    waiting.set(campaignId, timer)
}

/** Auditoria sem conteúdo, nome de arquivo nem endereço. */
export async function auditMaterial(userId: string, id: string, acao: Parameters<typeof recordAudit>[0]["acao"], depois: Record<string, unknown>) {
    try {
        await recordAudit({ userId, entidade: "MaterialCampanha", entidadeId: id, acao, depois })
    } catch {
        logger.warn({ materialId: id }, "Falha na auditoria dos materiais da campanha")
    }
}
