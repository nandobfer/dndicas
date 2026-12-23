import type { ClientSession } from "mongoose"
import { castMembers } from "../../models/cast"
import { encounters, type EncounterDoc } from "../../models/encounters"
import { Npcs } from "../../models/preparation"
import type { Token } from "../../tokens/schema"
import { pairPlayed, playedScript } from "../cast/played"

/** `live`: o token já foi publicado alguma vez, e não está só na preparação. */
export type Reserved = (token: Token | null | undefined, live: boolean) => boolean

/**
 * Tokens que os encontros preparados nesta cena ainda não levaram para a mesa (DND-137). Publicar a cena não pode mostrá-los: a
 * emboscada e o reforço só entram quando o mestre inicia ou chama. Quem já entrou é liberado pelo token que entrou: outra cópia da mesma
 * ficha, só na preparação, continua nela até o encontro ser resolvido e o token que entrou já ter ficado à vista nesta cena (`seen.ts`).
 * Cada encontro responde pelo próprio registro. Quem o mestre deixou fora do encontro e quem um jogador controla não são reservados.
 */
export async function reservedTokens(campaignId: string, sceneId: string, session: ClientSession): Promise<Reserved> {
    const docs = await encounters().find({ campaignId, $or: [{ sceneId }, { "started.tokens.sceneId": sceneId }] }, { session }).toArray()
    if (!docs.length) return () => false
    // O encontro em jogo vale como está na versão da partida, mesmo que o roteiro de agora o tenha perdido.
    const played = await playedScript(campaignId, session)
    const planned = [...new Set(docs.flatMap((doc) => doc.units.map((unit) => unit.key.split(":")[0]!)))]
    const members = await castMembers().find({ campaignId, $or: [{ "places.blockId": { $in: docs.map((doc) => doc._id) } }, { _id: { $in: planned } }, ...(played ? [{ sessionId: played.sessionId }, { "played.play": played.id }] : [])] }, { session }).toArray()
    // A mesma pessoa pode estar no elenco de duas sessões: vale primeiro o da que está em jogo.
    members.sort((a, b) => Number(b.sessionId === played?.sessionId) - Number(a.sessionId === played?.sessionId))
    const playing = new Map((played ? pairPlayed(played.id, played.seeds, members) : []).map(({ seed, member }) => [member._id, new Set(seed.places.map((place) => place.blockId))]))
    const enteredHere = (doc: EncounterDoc) => (doc.started?.tokens ?? []).filter((token) => token.sceneId === sceneId)
    const entered = new Set(docs.flatMap((doc) => enteredHere(doc).map((token) => token.npcId)))
    /** `held`: nenhum token da ficha. `copies`: só os que nunca saíram da preparação. */
    const held = new Set<string>(), copies = new Set<string>()
    for (const doc of docs) {
        const own = enteredHere(doc)
        // Resolvido o encontro, as cópias voltam a ser do mestre, menos as de quem os jogadores não viram nele.
        for (const { npcId } of own) if (!doc.outcome || !own.some((token) => token.npcId === npcId && token.seen)) copies.add(npcId)
        // Jogado aqui e levado depois para outra cena: aqui só valem as cópias de quem já entrou.
        if (doc.sceneId !== sceneId) continue
        const plans = new Map(doc.units.map((unit) => [unit.key, unit]))
        for (const member of members) {
            const cited = member.listed && member.places.some((place) => place.blockId === doc._id && place.kind === "encounter")
            if (!cited && !playing.get(member._id)?.has(doc._id)) continue
            for (const { n, npcId } of member.slots) if (npcId && !plans.get(`${member._id}:${n}`)?.out && !own.some((token) => token.npcId === npcId)) (entered.has(npcId) ? copies : held).add(npcId)
        }
    }

    const ids = [...held, ...copies]
    const players = ids.length ? await Npcs.find({ campaignId, _id: { $in: ids }, controllerMemberId: { $nin: [null, ""] } }).select("_id").session(session).lean() : []
    for (const { _id } of players) {
        held.delete(String(_id))
        copies.delete(String(_id))
    }
    return (token, live) => token?.kind === "npc" && (held.has(token.npcId) || (!live && copies.has(token.npcId)))
}
