import type { ClientSession } from "mongoose"
import { pairSeeds, seedsOf } from "../../cast/match"
import type { CastSeed } from "../../cast/types"
import type { CastMemberDoc } from "../../models/cast"
import { plays } from "../../models/plays"
import { sessionVersions } from "../../models/session-prep"

/** O elenco da versão do roteiro que a partida usa (DND-137): o Escudo conduz o encontro por ela, e não pelo roteiro de agora. */

export interface PlayedScript {
    id: string
    sessionId: string
    /** Só quem participa de encontros. */
    seeds: CastSeed[]
    /** Os encontros da versão, com a cena do roteiro de cada um. */
    encounters: { id: string; sceneId: string | null }[]
    /** Cenas do roteiro como estavam nela, com a cena da mesa ligada. */
    scenes: { id: string; sceneId?: string | null }[]
}
export async function playedScript(campaignId: string, session?: ClientSession): Promise<PlayedScript | null> {
    const play = await plays().findOne({ campaignId, status: "open" }, { session, projection: { sessionId: 1, versions: 1 } })
    const version = play?.versions.at(-1)?.version
    // A partida em andamento sempre tem sessão do plano; sem ela não há roteiro.
    if (!play?.sessionId || version == null) return null
    const doc = await sessionVersions().findOne({ campaignId, sessionId: play.sessionId, version }, { session, projection: { blocks: 1, "scenes.id": 1, "scenes.sceneId": 1 } })
    const blocks = doc?.blocks ?? []
    return {
        id: play._id,
        sessionId: play.sessionId,
        seeds: seedsOf(blocks).filter((seed) => seed.places.some((place) => place.kind === "encounter")),
        encounters: blocks.flatMap((block) => (!block.removed && block.content.kind === "encounter" ? [{ id: block.id, sceneId: block.sceneId }] : [])),
        scenes: doc?.scenes ?? [],
    }
}

/** Casa a versão em jogo com o elenco: primeiro quem ficou guardado para ela, e não a linha que tomou o lugar dele no roteiro de agora. */
export function pairPlayed(play: string, seeds: readonly CastSeed[], members: readonly CastMemberDoc[]): { seed: CastSeed; member: CastMemberDoc }[] {
    const keys = new Set(seeds.map((seed) => seed.key))
    const kept = new Map(members.flatMap((doc) => (doc.played?.play === play && keys.has(doc.played.key) ? [[doc.played.key, doc] as const] : [])))
    const rest = members.filter((doc) => !doc.played || kept.get(doc.played.key) !== doc).map((doc) => ({ id: doc._id, key: doc.key, name: doc.name, entryId: doc.entryId, places: doc.places, doc }))
    const found = new Map(pairSeeds(seeds.filter((seed) => !kept.has(seed.key)), rest).map(({ seed, member }) => [seed.key, member?.doc]))
    return seeds.flatMap((seed) => {
        const member = kept.get(seed.key) ?? found.get(seed.key)
        return member ? [{ seed, member }] : []
    })
}
