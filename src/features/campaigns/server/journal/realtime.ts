import { publishToChannels } from "@/lib/pusher/channels"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { logger } from "@/lib/logger"
import { MemberModel } from "../../models"
import { CAMPAIGN_EVENTS } from "../../constants"
import type { JournalVisibilityMode } from "../../journal/constants"

/**
 * Aviso de mudança no diário (DND-102). O evento leva só `{ campaignId }` (nunca título, conteúdo ou id) e vai apenas para
 * quem é afetado: o mestre sempre; quando muda o que os jogadores leem ou quem vê, os destinatários antes e depois (quem perdeu o acesso recarrega
 * e deixa de ver). Disparado depois do commit.
 */

export type JournalAudience = { kind: "owner" } | { kind: "visibility"; before: Visibility | null; after: Visibility | null } | { kind: "members"; memberIds: string[] }

interface Visibility {
    mode: JournalVisibilityMode
    memberIds: string[]
}

export async function notifyJournal(campaignId: string, ownerId: string, audience: JournalAudience) {
    try {
        const users = new Set<string>([ownerId])
        const memberIds = new Set<string>()
        let everyone = false
        if (audience.kind === "members") audience.memberIds.forEach((id) => memberIds.add(id))
        if (audience.kind === "visibility") {
            for (const visibility of [audience.before, audience.after]) {
                if (!visibility) continue
                if (visibility.mode === "party") everyone = true
                if (visibility.mode === "members") visibility.memberIds.forEach((id) => memberIds.add(id))
            }
        }
        if (everyone || memberIds.size) {
            const rows = await MemberModel.distinct("userId", { campaignId, status: "joined", ...(everyone ? {} : { _id: { $in: [...memberIds] } }) })
            rows.forEach((id) => users.add(String(id)))
        }
        await publishToChannels([...users].map(campaignsUserChannel), CAMPAIGN_EVENTS.journal, { campaignId })
    } catch (err) {
        logger.warn({ err, campaignId }, "Falha ao notificar o diário da campanha")
    }
}
