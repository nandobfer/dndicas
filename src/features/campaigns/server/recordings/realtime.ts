import { publishToChannels } from "@/lib/pusher/channels"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { recordAudit } from "@/lib/db"
import { logger } from "@/lib/logger"
import { CAMPAIGN_EVENTS } from "../../constants"
import { authorizedUsers } from "../table-realtime"
import type { Recording } from "../../models/recordings"
import { events } from "../../models/recordings"
/** `audit = false`: progresso da transcrição (DND-101), sem registro na auditoria; os comandos auditam. */
export async function notify(r: Recording, kind: string, revoke = false, audit = true) {
    const { campaignId, revision } = r
    try {
        const live = r.open || kind === "finalized"
        const everyone = live || revoke || r.visibility === "campaign"
        const users = (await authorizedUsers(campaignId)).filter(user => everyone || user === r.createdBy)
        const event = live ? CAMPAIGN_EVENTS.recording : revoke ? CAMPAIGN_EVENTS.recordingRevoked : CAMPAIGN_EVENTS.recordingHistory
        // As revisões da sessão reiniciam a cada encontro. Os avisos são sequenciados
        // por campanha e público, sem saltos causados pelo histórico privado.
        async function publish(to: string[], scope: string) {
            if (!to.length) return
            const sequence = await events().findOneAndUpdate(
                { _id: `sequence:${r.instance}:${campaignId}:${event}:${scope}` },
                { $inc: { revision: 1 }, $set: { campaignId, session: r._id, kind: "sequence", at: Date.now() } },
                { upsert: true, returnDocument: "after" },
            )
            await publishToChannels(to.map(campaignsUserChannel), event, {
                campaignId,
                revision: sequence!.revision!,
            })
        }
        if (live) await publish(users, "all")
        else
            await Promise.all([
                publish(
                    users.filter((user) => user === r.createdBy),
                    "owner",
                ),
                publish(
                    users.filter((user) => user !== r.createdBy),
                    "members",
                ),
            ])
    } catch {
        logger.warn("Aviso de gravação pendente.")
    }
    if (!audit) return
    await recordAudit({
        userId: r.createdBy,
        entidade: "Campanha",
        entidadeId: campaignId,
        acao: "ATUALIZAR",
        depois: { recording: r._id, kind, revision },
    }).catch(() => logger.warn("Falha na auditoria da gravação."))
}
