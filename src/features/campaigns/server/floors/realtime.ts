import { invalidateRooms } from "@/features/hocuspocus/server/lifecycle"
import { logger } from "@/lib/logger"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"
import { publishToChannels } from "@/lib/pusher/channels"
import { CAMPAIGN_EVENTS } from "../../constants"
import { refreshCombat } from "../combat-refresh"
import { authorizedUsers } from "../table-realtime"
import { clearMemberDrags, invalidatePreviews, publishTokens } from "../token-realtime"
import { clearMemberTools } from "../tool-realtime"
import { departMember } from "./hub"

/** Avisa quem precisa reler a própria situação de andar. O evento não diz quem mudou nem para onde. */
export async function notifyFloors(campaignId: string, users?: string[]) {
    try {
        const allowed = await authorizedUsers(campaignId),
            targets = users ? allowed.filter((id) => users.includes(id)) : allowed
        if (targets.length) await publishToChannels(targets.map(campaignsUserChannel), CAMPAIGN_EVENTS.floors, { campaignId })
    } catch (err) {
        logger.warn({ err, campaignId }, "Falha ao avisar sobre os andares da mesa")
    }
}
/** Depois do commit de uma escolha no seletor: encerra o que o jogador tinha aberto no andar de onde saiu. */
export function announceChoice(campaignId: string, memberId: string, sceneId: string) {
    clearMemberDrags(campaignId, memberId)
    clearMemberTools(campaignId, memberId)
    departMember(campaignId, memberId, sceneId)
}
/** Depois do commit de uma troca: encerra o que ficou aberto na origem e no destino e avisa os dois andares. */
export async function announceMove(
    campaignId: string,
    { floors, members, users }: { floors: { sceneId: string; sequence: number }[]; members: string[]; users: string[] },
) {
    for (const member of members) {
        clearMemberDrags(campaignId, member)
        clearMemberTools(campaignId, member)
    }
    for (const { sceneId, sequence } of floors) {
        invalidateRooms(campaignId, sceneId)
        invalidatePreviews(campaignId, sequence, sceneId)
    }
    refreshCombat(campaignId)
    await notifyFloors(campaignId, users)
    await Promise.all(floors.map(({ sceneId }) => publishTokens(campaignId, undefined, sceneId)))
}
