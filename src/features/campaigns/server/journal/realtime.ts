import { publishToChannels } from "@/lib/pusher/channels"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { logger } from "@/lib/logger"
import { MemberModel } from "../../models"
import { CAMPAIGN_EVENTS } from "../../constants"
import type { JournalVisibilityMode } from "../../journal/constants"
import { PARTY } from "../../journal/knowledge"
import { authorizedUsers } from "../table-realtime"
import { countCampaign } from "../telemetry"

/**
 * Aviso de mudança no diário (DND-102). O evento leva só `{ campaignId }` (nunca título, conteúdo ou id) e vai apenas para
 * quem é afetado: o mestre sempre; quando muda o que os jogadores leem ou quem vê, os destinatários antes e depois. Quem deixou de ver
 * algo recebe também `revoked`: a tela descarta o que tinha antes de reler (DND-142). Quem ganhou uma informação recebe `news`, sem dizer
 * qual. Só é avisado quem ainda pode jogar (vínculo, conta ativa e `campaigns.play`); quem perdeu a permissão com a tela aberta recebe apenas a
 * ordem de descartar. Disparado depois do commit.
 */

export type JournalAudience =
    | { kind: "owner" }
    /** `narrowed`: quem continua vendo a entrada deixou de ver parte dela. */
    | { kind: "visibility"; before: Visibility | null; after: Visibility | null; narrowed?: boolean }
    | { kind: "members"; memberIds: string[]; revokeOwner?: boolean }
    /** `before` e `after`: quem tem a informação. Só conta quem vê a entrada (`readers`). */
    | { kind: "knowledge"; readers: Visibility | null; before: string[]; after: string[]; corrected: boolean }

interface Visibility {
    mode: JournalVisibilityMode
    memberIds: string[]
}

const sees = (visibility: Visibility | null, memberId: string) => visibility?.mode === "party" || (visibility?.mode === "members" && visibility.memberIds.includes(memberId))
const has = (recipients: string[], memberId: string) => recipients.includes(PARTY) || recipients.includes(memberId)
type Notice = { revoked?: true; noteRevoked?: true; news?: true }

/** O que avisar a este jogador; `null` = nada mudou para ele. */
function noticeFor(audience: JournalAudience, memberId: string): Notice | null {
    if (audience.kind === "owner") return null
    if (audience.kind === "members") return audience.memberIds.includes(memberId) ? {} : null
    const [was, is] = audience.kind === "visibility" ? [sees(audience.before, memberId), sees(audience.after, memberId)] : [has(audience.before, memberId), has(audience.after, memberId)]
    if ((!was && !is) || (audience.kind === "knowledge" && !sees(audience.readers, memberId))) return null
    if (audience.kind === "visibility") return was && (!is || audience.narrowed) ? { revoked: true } : {}
    if (was && is) return audience.corrected ? { revoked: true } : null
    return is ? { news: true } : { revoked: true }
}

/** Se a gravação mudou o que algum jogador lê no Diário. Esconder uma parte e revelar só a informação de um registro não contam. */
export const publishes = (audience: JournalAudience) => audience.kind === "visibility" && !!audience.after && audience.after.mode !== "master" && !audience.narrowed

/** `measured`: quem gravou já contou a publicação. */
export async function notifyJournal(campaignId: string, ownerId: string, audience: JournalAudience, measured = false) {
    if (!measured && publishes(audience)) countCampaign("journal.publish", "ok")
    try {
        const ownerNotice: Notice = audience.kind === "members" && audience.revokeOwner ? { noteRevoked: true } : {}
        const groups = new Map<string, { notice: Notice; users: Set<string> }>([[JSON.stringify(ownerNotice), { notice: ownerNotice, users: new Set([ownerId]) }]])
        if (audience.kind !== "owner") {
            const [rows, active] = await Promise.all([MemberModel.find({ campaignId, status: "joined" }).select({ userId: 1 }).lean(), authorizedUsers(campaignId)])
            for (const row of rows) {
                const notice = row.userId === ownerId ? null : noticeFor(audience, String(row._id))
                if (!notice || (!notice.revoked && !active.includes(row.userId))) continue
                const key = JSON.stringify(notice)
                const group = groups.get(key) ?? { notice, users: new Set<string>() }
                groups.set(key, { notice, users: group.users.add(row.userId) })
            }
        }
        for (const { notice, users } of groups.values()) await publishToChannels([...users].map(campaignsUserChannel), CAMPAIGN_EVENTS.journal, { campaignId, ...notice })
    } catch (err) {
        logger.warn({ err, campaignId }, "Falha ao notificar o diário da campanha")
    }
}
