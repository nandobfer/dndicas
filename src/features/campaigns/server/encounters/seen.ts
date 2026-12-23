import type { ClientSession } from "mongoose"
import type { EnteredToken } from "../../encounters/types"
import { encounters } from "../../models/encounters"
import { Tokens, type Row } from "../../models/tokens"
import { visible } from "../../tokens/permissions"

/** Junta aos registros do encontro o token com que cada ficha entrou nesta cena. Quem já estava em outro andar entra com o token de lá. */
export async function enterTokens(before: readonly EnteredToken[], { campaignId, sceneId, floorIds, npcIds }: { campaignId: string; sceneId: string; floorIds: readonly string[]; npcIds: readonly string[] }, session: ClientSession): Promise<EnteredToken[]> {
    const rows = await Tokens.find({ campaignId, sceneId: { $in: floorIds }, "live.npcId": { $in: npcIds } }).select("id sceneId live").sort({ _id: 1 }).session(session).lean<(Row & { sceneId: string })[]>()
    const entered = [...before]
    for (const npcId of new Set(npcIds)) {
        const own = rows.filter(({ live }) => live?.kind === "npc" && live.npcId === npcId)
        const token = own.find((row) => row.sceneId === sceneId) ?? own[0]
        if (token && !entered.some((row) => row.sceneId === sceneId && row.id === token.id)) entered.push({ id: token.id, npcId, sceneId, seen: false })
    }
    return entered
}

/**
 * Anota nos encontros quais destes tokens estão à vista agora, na cena em que entraram (DND-137). Chamada, na mesma transação, por tudo que
 * pode mostrar um token aos jogadores. O registro não se perde quando o token é escondido ou removido: é ele, e não o token, que prova a
 * revelação. A mesma ficha à vista em outra cena, ou com outro token, não revela a emboscada desta.
 * `sceneId`: só cena que está na mesa; o que está à vista numa cena guardada ninguém viu.
 */
export async function markSeen(campaignId: string, sceneId: string, tokenIds: readonly string[], session: ClientSession) {
    if (!tokenIds.length) return
    const rows = await Tokens.find({ campaignId, sceneId, id: { $in: tokenIds } }).select("id live").session(session).lean<Row[]>()
    const ids = rows.flatMap(({ id, live }) => (live && visible(live) ? [id] : []))
    if (!ids.length) return
    await encounters().updateMany(
        { campaignId, "started.tokens": { $elemMatch: { sceneId, id: { $in: ids } } } },
        { $set: { "started.tokens.$[token].seen": true } },
        { arrayFilters: [{ "token.sceneId": sceneId, "token.id": { $in: ids } }], session },
    )
}
