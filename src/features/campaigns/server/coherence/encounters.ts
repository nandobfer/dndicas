import type { ClientSession } from "mongoose"
import type { EncounterRead } from "../../coherence/types"
import { list, quote } from "../../coherence/text"
import { assess, type Gap } from "../../encounters/difficulty"
import { emptyPlan } from "../../encounters/lineup"
import type { Hero, Unit } from "../../encounters/types"
import { MemberModel } from "../../models"
import { encounters } from "../../models/encounters"
import { Characters, Npcs } from "../../models/preparation"
import { planTree } from "../../plan/tree"
import type { Board, Target } from "../../reconcile/types"
import { currentCast } from "../cast/sync"
import { challengeOf } from "../encounters/load"

/**
 * A dificuldade dos encontros que ainda vão acontecer (DND-143), com a mesma conta da tela do encontro. O elenco vem como o roteiro de agora o
 * deixa, sem gravar: `syncCast` acertaria as linhas guardadas, e verificar nunca muda nada.
 */
const gapText = (gap: Gap) => (gap.kind === "party" ? "algum personagem de jogador" : `${gap.kind === "level" ? "o nível" : gap.kind === "sheet" ? "a ficha" : "o nível de desafio"} de ${list(gap.names.map(quote))}`)

export async function readEncounters(campaignId: string, { content, blocks }: Board, targets: ReadonlyMap<string, Target>, session: ClientSession): Promise<EncounterRead[]> {
    const tree = planTree(content)
    const sessionOf = (nodeId: string | null) => (nodeId ? [tree.byId.get(nodeId), ...tree.ancestorsOf(nodeId)].find((node) => node?.kind === "session")?.id : undefined)
    const rows = blocks.flatMap((block) => {
        const target = targets.get(block.id)
        const sessionId = sessionOf(block.sceneId) ?? sessionOf(block.sessionId)
        return block.content.kind === "encounter" && !block.removed && target && target.hold !== "played" && sessionId ? [{ id: block.id, sessionId }] : []
    })
    if (!rows.length) return []
    const cast = await currentCast(campaignId, session)([...new Set(rows.map((row) => row.sessionId))], content)
    const docs = new Map((await encounters().find({ campaignId, _id: { $in: rows.map((row) => row.id) } }).toArray()).map((doc) => [doc._id, doc]))
    const npcs = new Map((await Npcs.find({ campaignId, active: true, _id: { $in: cast.flatMap((member) => member.slots.flatMap((slot) => slot.npcId ?? [])) } }).select({ controllerMemberId: 1, sourceKind: 1, sourceId: 1, "statBlock.challengeRating": 1, "statBlock.experienceOverride": 1 }).lean()).map((row) => [String(row._id), row]))
    const members = await MemberModel.find({ campaignId, status: "joined" }).select("_id").lean()
    const party = await Characters.find({ campaignId, active: true, memberId: { $in: members.map((row) => String(row._id)) } }).select("sheet.name sheet.level").sort({ _id: 1 }).lean()

    return rows.map(({ id }): EncounterRead => {
        const doc = docs.get(id)
        const { target, terrain, waves, units: plans, party: heroPlans } = doc ?? emptyPlan(null)
        const units = cast
            .filter((member) => member.listed && member.places.some((place) => place.blockId === id && place.kind === "encounter"))
            .flatMap((member) =>
                member.slots.map((slot): Pick<Unit, "key" | "name" | "npcId" | "listed" | "out" | "waveId" | "side" | "kin" | "cr" | "xp"> => {
                    const key = `${member._id}:${slot.n}`
                    const npc = slot.npcId ? npcs.get(slot.npcId) : undefined
                    const plan = plans.find((row) => row.key === key)
                    return { key, name: member.name, npcId: npc ? slot.npcId : null, listed: true, out: plan?.out ?? false, waveId: plan?.waveId ?? null, side: plan?.side ?? (npc?.controllerMemberId ? "ally" : "enemy"), kin: npc?.sourceKind === "monster" && npc.sourceId ? `monster:${npc.sourceId}` : `cast:${member._id}`, ...challengeOf(npc?.statBlock) }
                }),
            )
        const heroes = party.map((row) => ({ characterId: String(row._id), name: row.sheet.name || "Personagem sem nome", level: row.sheet.level ?? null, out: heroPlans.find((plan) => plan.characterId === String(row._id))?.out ?? false, hp: null, exhaustion: 0, conditions: [] }))
        const { stages, gaps } = assess(units as Unit[], heroes as unknown as Hero[], waves, terrain)
        const last = stages.at(-1)!
        // Sem ninguém no encontro, a conta diria "fácil demais" de algo que ainda não foi montado.
        const empty = !last.enemies
        return { blockId: id, declared: Boolean(doc), target, rating: empty ? null : last.adjusted, partial: last.partial, gaps: empty ? ["definir quem participa"] : gaps.map(gapText), started: Boolean(doc?.started) }
    })
}
