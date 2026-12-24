import { Characters } from "../../models/preparation"
import { rewardMoves, rewards, type RewardDoc, type RewardMoveDoc } from "../../models/rewards"
import { REWARD_LIMITS as L } from "../../rewards/constants"
import type { RewardDto, RewardLineDto, RewardMoveDto, RewardsDto } from "../../rewards/dto"
import { lineKey, linesOf, remainingOf } from "../../rewards/rules"
import { userLabels } from "../dto"
import type { Master } from "../materials/access"
import { sessionMissing } from "../session-prep/access"
import { openPlay } from "./history"
import { rewardBlocks, type RewardBlock } from "./script"
import { joinedMembers } from "./sheet"

/** Leitura das recompensas de uma sessão (DND-138): o prometido vem do roteiro, e a posse, dos lançamentos. */

export async function partyOf(campaignId: string): Promise<RewardsDto["party"]> {
    const rows = await Characters.find({ campaignId, active: true }).select("memberId sheet.name").sort({ createdAt: 1, _id: 1 }).lean()
    const members = await joinedMembers(campaignId, rows.map((row) => row.memberId))
    const labels = await userLabels(members.map((row) => row.userId))
    const player = new Map(members.map((row) => [String(row._id), labels.get(row.userId)?.name ?? "Usuário"]))
    return rows.flatMap((row) => (player.has(row.memberId) ? [{ id: String(row._id), name: String((row.sheet as { name?: string } | undefined)?.name ?? "").trim() || "Personagem sem nome", player: player.get(row.memberId)! }] : []))
}

function rewardDto(blockId: string, block: RewardBlock | undefined, doc: RewardDoc | undefined): RewardDto {
    const planned = block ? linesOf(block.content).map((line) => ({ ...line, id: lineKey(doc?.lines ?? {}, line) })) : []
    const lines = planned.map(({ id, name, type, ref, count, coins }): RewardLineDto => {
        const holdings = doc?.lines[id]?.holdings ?? []
        return { id, name, type, ref, total: { count, coins }, remaining: remainingOf({ count, coins }, holdings), holders: holdings.map(holder) }
    })
    const known = new Set(planned.map((line) => line.id))
    const left = Object.entries(doc?.lines ?? {}).flatMap(([id, { name, type, ref, holdings }]): RewardLineDto[] => (known.has(id) || !holdings.length ? [] : [{ id, name, type, ref, total: null, remaining: { count: 0, coins: null }, holders: holdings.map(holder) }]))
    return { blockId, sceneId: block?.sceneId ?? doc?.sceneId ?? null, title: block?.content.title || doc?.title || "Recompensa", revision: doc?.revision ?? 0, recipients: doc?.recipients ?? [], lines: [...lines, ...left], gone: !block }
}
const holder = ({ characterId, name, count, coins }: RewardDoc["lines"][string]["holdings"][number]) => ({ characterId, name, count, coins })

const moveDto = ({ _id: id, blockId, title, kind, at, changes, recordOnly, undoneBy }: RewardMoveDoc, present: ReadonlySet<string>): RewardMoveDto => ({
    id, blockId, title, kind, at, recordOnly, settled: kind === "undo" || !!undoneBy,
    changes: changes.map(({ lineId, name, type, from, to, count, coins }) => ({ lineId, name, type, from: from?.name ?? null, fromLeft: !!from && !present.has(from.characterId), to: to?.name ?? null, count, coins })),
})

export async function readRewards(master: Master, sessionId: string): Promise<RewardsDto> {
    const { campaignId } = master
    const play = await openPlay(campaignId)
    const [{ blocks, known }, docs, moves, party] = await Promise.all([
        rewardBlocks(campaignId, sessionId, play),
        rewards().find({ campaignId, sessionId }).toArray(),
        rewardMoves().find({ campaignId, sessionId }).sort({ at: -1, _id: 1 }).limit(L.history).toArray(),
        partyOf(campaignId),
    ])
    if (!known && !docs.length) throw sessionMissing()
    const byBlock = new Map(docs.map((doc) => [doc._id, doc]))
    const live = new Set(blocks.map((block) => block.id))
    const present = new Set(party.map((person) => person.id))
    const left = docs.filter((doc) => !live.has(doc._id) && Object.values(doc.lines).some((line) => line.holdings.length))
    return {
        campaignId,
        canEdit: master.status === "active",
        sessionId,
        playing: play?.sessionId === sessionId,
        party,
        rewards: [...blocks.map((block) => rewardDto(block.id, block, byBlock.get(block.id))), ...left.map((doc) => rewardDto(doc._id, undefined, doc))].filter((reward) => reward.lines.length),
        moves: moves.map((move) => moveDto(move, present)),
    }
}
