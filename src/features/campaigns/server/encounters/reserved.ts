import type { ClientSession } from "mongoose"
import { castMembers } from "../../models/cast"
import { encounters } from "../../models/encounters"
import { Npcs } from "../../models/preparation"
import { Tokens, type Row } from "../../models/tokens"
import { visible } from "../../tokens/permissions"
import type { Token } from "../../tokens/schema"
import { pairPlayed, playedScript } from "../cast/played"

/** `live`: o token já foi publicado alguma vez, e não está só na preparação. */
export type Reserved = (token: Token | null | undefined, live: boolean) => boolean

/**
 * Tokens que os encontros preparados nesta cena ainda não levaram para a mesa (DND-137). Publicar a cena não pode mostrá-los: a
 * emboscada e o reforço só entram quando o mestre inicia ou chama. Quem já entrou é liberado pelo token que entrou: outra cópia da mesma
 * ficha, só na preparação, continua nela. Quem o mestre deixou fora do encontro e quem um jogador controla não são reservados.
 */
export async function reservedTokens(campaignId: string, sceneId: string, session: ClientSession): Promise<Reserved> {
    const docs = await encounters().find({ campaignId, sceneId }, { session }).toArray()
    if (!docs.length) return () => false
    // O encontro em jogo vale como está na versão da partida, mesmo que o roteiro de agora o tenha perdido.
    const played = await playedScript(campaignId, session)
    const planned = [...new Set(docs.flatMap((doc) => doc.units.map((unit) => unit.key.split(":")[0]!)))]
    const members = await castMembers().find({ campaignId, $or: [{ "places.blockId": { $in: docs.map((doc) => doc._id) } }, { _id: { $in: planned } }, ...(played ? [{ sessionId: played.sessionId }, { "played.play": played.id }] : [])] }, { session }).toArray()
    // A mesma pessoa pode estar no elenco de duas sessões: vale primeiro o da que está em jogo.
    members.sort((a, b) => Number(b.sessionId === played?.sessionId) - Number(a.sessionId === played?.sessionId))
    const playing = new Map((played ? pairPlayed(played.id, played.seeds, members) : []).map(({ seed, member }) => [member._id, new Set(seed.places.map((place) => place.blockId))]))
    const entered = new Set(docs.flatMap((doc) => doc.started?.npcIds ?? []))
    const held = new Set<string>()
    for (const doc of docs) {
        const plans = new Map(doc.units.map((unit) => [unit.key, unit]))
        for (const member of members) {
            const cited = member.listed && member.places.some((place) => place.blockId === doc._id && place.kind === "encounter")
            if (!cited && !playing.get(member._id)?.has(doc._id)) continue
            for (const { n, npcId } of member.slots) if (npcId && !plans.get(`${member._id}:${n}`)?.out && !entered.has(npcId)) held.add(npcId)
        }
    }
    // Resolvido o encontro, as cópias voltam a ser do mestre, menos as de quem os jogadores ainda não viram.
    const copies = new Set(docs.flatMap((doc) => (doc.started && !doc.outcome ? doc.started.npcIds : [])))
    const settled = [...entered].filter((id) => !copies.has(id))
    const rows = settled.length ? await Tokens.find({ campaignId, sceneId, "live.npcId": { $in: settled } }).select("live").session(session).lean<Row[]>() : []
    for (const { live } of rows) if (live?.kind === "npc" && !visible(live)) copies.add(live.npcId)

    const ids = [...held, ...copies]
    const players = ids.length ? await Npcs.find({ campaignId, _id: { $in: ids }, controllerMemberId: { $nin: [null, ""] } }).select("_id").session(session).lean() : []
    for (const { _id } of players) {
        held.delete(String(_id))
        copies.delete(String(_id))
    }
    return (token, live) => token?.kind === "npc" && (held.has(token.npcId) || (!live && copies.has(token.npcId)))
}
