import { publishToChannels } from "@/lib/pusher/channels"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import type { RecordAuditInput } from "@/lib/audit/record"
import { MemberModel } from "../models"
import { CAMPAIGN_EVENTS } from "../constants"
import {invalidateRooms} from '@/features/hocuspocus/server/lifecycle'

/** Efeitos externos somente depois do commit, inclusive nos retries da transação. */
export async function changed(
    campaignId: string,
    userId: string,
    acao: RecordAuditInput["acao"],
    depois: Record<string, unknown>,
    event: keyof Omit<typeof CAMPAIGN_EVENTS, "revoked" | "scenes" | "table"> = "changed",
    revoked?: string,
    /** `false` quando a sala não usa o que mudou: a mesa continua aberta para todos (DND-108). */
    rooms = true,
) {
    if (rooms) invalidateRooms(campaignId, undefined, "administration")
    await recordAudit({ userId, entidade: "Campanha", entidadeId: campaignId, acao, depois })
    if (revoked) await publishToChannels([campaignsUserChannel(revoked)], CAMPAIGN_EVENTS.revoked, { campaignId })
    await toGroup(campaignId, event, revoked)
}

/** Quem está pronto mudou por outra ação, já auditada por ela. O evento leva só a campanha. */
export const notifyReadiness = (campaignId: string) => toGroup(campaignId, "readiness")

async function toGroup(campaignId: string, event: keyof typeof CAMPAIGN_EVENTS, revoked?: string) {
    try {
        const users = await MemberModel.distinct("userId", { campaignId, status: "joined" })
        await publishToChannels(users.filter((id) => id !== revoked).map(campaignsUserChannel), CAMPAIGN_EVENTS[event], { campaignId })
    } catch (err) {
        logger.warn({ err, campaignId }, "Falha ao notificar participantes da campanha")
    }
}
