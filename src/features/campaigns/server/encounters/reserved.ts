import type { ClientSession } from "mongoose"
import { castMembers } from "../../models/cast"
import { encounters, type EncounterDoc } from "../../models/encounters"
import { Npcs } from "../../models/preparation"
import { sessionBlocks } from "../../models/session-prep"
import type { PlanContent } from "../../plan/types"
import type { Token } from "../../tokens/schema"
import { pairPlayed, playedScript, type PlayedScript } from "../cast/played"
import { currentCast } from "../cast/sync"
import { planDocOf } from "../chapters/round"
import { contentOf } from "../plan/plan"

/** `live`: o token já foi publicado alguma vez, e não está só na preparação. */
export type Reserved = (token: Token | null | undefined, live: boolean) => boolean

/**
 * Encontros cuja cena do roteiro está ligada a esta cena da mesa, no roteiro de agora ou na versão em jogo. É a cena de quem ainda não tem
 * plano gravado ou não escolheu outra, a mesma que `loadEncounter` propõe.
 */
async function linkedHere(campaignId: string, sceneId: string, { nodes }: PlanContent, played: PlayedScript | null, session: ClientSession): Promise<Set<string>> {
    const known = new Set(nodes.map((node) => node.id))
    // A cena que saiu do plano continua ligada como estava na versão em jogo.
    const places = [...nodes, ...(played?.scenes ?? []).filter((scene) => !known.has(scene.id))].flatMap((scene) => (scene.sceneId === sceneId ? [scene.id] : []))
    if (!places.length) return new Set()
    const blocks = await sessionBlocks().find({ campaignId, sceneId: { $in: places }, "content.kind": "encounter", removed: { $ne: true } }, { session, projection: { _id: 1 } }).toArray()
    return new Set([...blocks.map((block) => block._id), ...(played?.encounters ?? []).flatMap((block) => (block.sceneId && places.includes(block.sceneId) ? [block.id] : []))])
}

/** As sessões do plano em que estes encontros estão agora. */
async function sessionsOf(campaignId: string, blockIds: readonly string[], { nodes }: PlanContent, session: ClientSession): Promise<string[]> {
    const blocks = await sessionBlocks().find({ campaignId, _id: { $in: [...blockIds] }, "content.kind": "encounter", removed: { $ne: true } }, { session, projection: { sessionId: 1, sceneId: 1 } }).toArray()
    // A cena pode ter ido para outra sessão com os seus trechos.
    const ids = new Set(blocks.map((block) => (block.sceneId ? nodes.find((node) => node.id === block.sceneId)?.parentId : block.sessionId)))
    return nodes.flatMap((node) => (node.kind === "session" && ids.has(node.id) ? [node.id] : []))
}

/**
 * Tokens que os encontros preparados nesta cena ainda não levaram para a mesa (DND-137). Publicar a cena não pode mostrá-los: a
 * emboscada e o reforço só entram quando o mestre inicia ou chama. Quem já entrou é liberado pelo token que entrou: outra cópia da mesma
 * ficha, só na preparação, continua nela até o encontro ser resolvido e o token que entrou já ter ficado à vista nesta cena (`seen.ts`).
 * Cada encontro responde pelo próprio registro, e o que o mestre ainda não abriu em "Preparar encontro" também reserva os seus.
 * Os participantes são os do texto de agora, mesmo que o elenco ainda não o tenha acompanhado, e os da versão em jogo. Quem saiu do trecho,
 * quem o mestre deixou fora do encontro e quem um jogador controla não são reservados. Quem confere vários andares na mesma transação passa
 * o mesmo `readCast` a todos.
 */
export async function reservedTokens(campaignId: string, sceneId: string, session: ClientSession, readCast = currentCast(campaignId, session)): Promise<Reserved> {
    // O encontro em jogo vale como está na versão da partida, mesmo que o roteiro de agora o tenha perdido.
    const played = await playedScript(campaignId, session)
    const content = contentOf(await planDocOf(campaignId, session))
    const linked = await linkedHere(campaignId, sceneId, content, played, session)
    const stored = await encounters().find({ campaignId, $or: [{ sceneId }, { "started.tokens.sceneId": sceneId }, { _id: { $in: [...linked] } }] }, { session }).toArray()
    const saved = new Set(stored.map((doc) => doc._id))
    const docs: Pick<EncounterDoc, "_id" | "sceneId" | "units" | "started" | "outcome">[] = [...stored, ...[...linked].filter((id) => !saved.has(id)).map((id) => ({ _id: id, sceneId, units: [], started: null, outcome: null }))]
    if (!docs.length) return () => false
    const ids = docs.map((doc) => doc._id)
    const current = await readCast(await sessionsOf(campaignId, ids, content, session), content)
    const planned = [...new Set(docs.flatMap((doc) => doc.units.map((unit) => unit.key.split(":")[0]!)))]
    const members = played ? await castMembers().find({ campaignId, $or: [{ "places.blockId": { $in: ids } }, { _id: { $in: planned } }, { sessionId: played.sessionId }, { "played.play": played.id }] }, { session }).toArray() : []
    // A mesma pessoa pode estar no elenco de duas sessões: vale primeiro o da que está em jogo.
    members.sort((a, b) => Number(b.sessionId === played?.sessionId) - Number(a.sessionId === played?.sessionId))
    const cast = [...current.filter((member) => member.listed).map((member) => ({ member, places: member.places })), ...(played ? pairPlayed(played.id, played.seeds, members) : []).map(({ seed, member }) => ({ member, places: seed.places }))]
    const enteredHere = (doc: Pick<EncounterDoc, "started">) => (doc.started?.tokens ?? []).filter((token) => token.sceneId === sceneId)
    const entered = new Set(docs.flatMap((doc) => enteredHere(doc).map((token) => token.npcId)))
    /** `held`: nenhum token da ficha. `copies`: só os que nunca saíram da preparação. */
    const held = new Set<string>(), copies = new Set<string>()
    for (const doc of docs) {
        const own = enteredHere(doc)
        // Resolvido o encontro, as cópias voltam a ser do mestre, menos as de quem os jogadores não viram nele.
        for (const { npcId } of own) if (!doc.outcome || !own.some((token) => token.npcId === npcId && token.seen)) copies.add(npcId)
        // Jogado aqui e levado depois para outra cena: aqui só valem as cópias de quem já entrou.
        if (doc.sceneId ? doc.sceneId !== sceneId : !linked.has(doc._id)) continue
        const plans = new Map(doc.units.map((unit) => [unit.key, unit]))
        for (const { member, places } of cast) {
            if (!places.some((place) => place.blockId === doc._id && place.kind === "encounter")) continue
            for (const { n, npcId } of member.slots) if (npcId && !plans.get(`${member._id}:${n}`)?.out && !own.some((token) => token.npcId === npcId)) (entered.has(npcId) ? copies : held).add(npcId)
        }
    }

    const sheets = [...held, ...copies]
    const players = sheets.length ? await Npcs.find({ campaignId, _id: { $in: sheets }, controllerMemberId: { $nin: [null, ""] } }).select("_id").session(session).lean() : []
    for (const { _id } of players) {
        held.delete(String(_id))
        copies.delete(String(_id))
    }
    return (token, live) => token?.kind === "npc" && (held.has(token.npcId) || (!live && copies.has(token.npcId)))
}
