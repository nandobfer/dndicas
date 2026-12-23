import type { ClientSession } from "mongoose"
import { castMembers } from "../../models/cast"
import { encounters } from "../../models/encounters"
import { plays } from "../../models/plays"
import { Npcs } from "../../models/preparation"
import { sessionVersions } from "../../models/session-prep"

/** Encontros da versão do roteiro em jogo: valem mesmo que o roteiro de agora os tenha perdido. */
async function blocksInPlay(campaignId: string, session: ClientSession) {
    const play = await plays().findOne({ campaignId, status: "open" }, { session, projection: { sessionId: 1, versions: 1 } })
    const version = play?.versions.at(-1)?.version
    if (!play || version == null) return new Set<string>()
    const doc = await sessionVersions().findOne({ campaignId, sessionId: play.sessionId, version }, { session, projection: { "blocks.id": 1, "blocks.removed": 1 } })
    return new Set((doc?.blocks ?? []).flatMap((block) => (block.removed ? [] : [block.id])))
}

/**
 * Fichas que os encontros preparados nesta cena ainda não levaram para a mesa (DND-137). Publicar a cena não pode mostrá-las: a
 * emboscada e o reforço só entram quando o mestre inicia ou chama. Quem ele deixou fora do encontro e quem um jogador controla não são
 * reservados.
 */
export async function reservedNpcs(campaignId: string, sceneId: string, session: ClientSession): Promise<ReadonlySet<string>> {
    const docs = await encounters().find({ campaignId, sceneId }, { session }).toArray()
    if (!docs.length) return new Set()
    const planned = [...new Set(docs.flatMap((doc) => doc.units.map((unit) => unit.key.split(":")[0]!)))]
    const members = await castMembers().find({ campaignId, $or: [{ "places.blockId": { $in: docs.map((doc) => doc._id) } }, { _id: { $in: planned } }] }, { session }).toArray()
    const playing = await blocksInPlay(campaignId, session)
    const entered = new Set(docs.flatMap((doc) => doc.started?.npcIds ?? []))
    const held = new Set<string>()
    for (const doc of docs) {
        const plans = new Map(doc.units.map((unit) => [unit.key, unit]))
        for (const member of members) {
            const cited = member.places.some((place) => place.blockId === doc._id && place.kind === "encounter")
            const slots = member.slots.map((slot) => ({ npcId: slot.npcId, plan: plans.get(`${member._id}:${slot.n}`) }))
            if (!(cited && member.listed) && !(playing.has(doc._id) && (cited || slots.some(({ plan }) => plan)))) continue
            for (const { npcId, plan } of slots) if (npcId && !plan?.out && !entered.has(npcId)) held.add(npcId)
        }
    }
    if (!held.size) return held
    const players = await Npcs.find({ campaignId, _id: { $in: [...held] }, controllerMemberId: { $nin: [null, ""] } }).select("_id").session(session).lean()
    for (const { _id } of players) held.delete(String(_id))
    return held
}
