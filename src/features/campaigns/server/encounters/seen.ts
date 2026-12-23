import type { ClientSession } from "mongoose"
import { encounters } from "../../models/encounters"
import { Tokens, type Row } from "../../models/tokens"
import { visible } from "../../tokens/permissions"

/**
 * Anota nos encontros quais destas fichas estão à vista na mesa agora (DND-137). Chamada, na mesma transação, por tudo que pode mostrar um
 * token aos jogadores. O registro não se perde quando o token é escondido ou removido: é ele, e não o token, que prova a revelação.
 * `sceneIds`: só cenas que estão na mesa; o que está à vista numa cena guardada ninguém viu.
 */
export async function markSeen(campaignId: string, sceneIds: readonly string[], npcIds: readonly string[], session: ClientSession) {
    if (!npcIds.length) return
    const rows = await Tokens.find({ campaignId, sceneId: { $in: sceneIds }, "live.npcId": { $in: npcIds } }).select("live").session(session).lean<Row[]>()
    const ids = [...new Set(rows.flatMap(({ live }) => (live?.kind === "npc" && visible(live) ? [live.npcId] : [])))]
    if (!ids.length) return
    await encounters().updateMany(
        { campaignId, "started.npcIds": { $in: ids } },
        [{ $set: { "started.seen": { $setUnion: [{ $ifNull: ["$started.seen", []] }, { $setIntersection: ["$started.npcIds", ids] }] } } }],
        { session },
    )
}
