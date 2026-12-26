import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { CampaignModel, MemberModel } from "../models"
import { DiceRolls } from "../models/dice-rolls"
import { plays } from "../models/plays"
import { Characters } from "../models/preparation"
import type { ReadinessCharacter, ReadinessDto } from "../readiness/types"
import { readyWith, type StoredReadiness } from "../readiness/view"
import { requireCampaignMember } from "./access"
import { requirePlayable } from "./adventures/playable"
import { hold } from "./hold"
import { invitedCharacters } from "./presentation/queries"
import { changed } from "./realtime"
import { countReadinessEnded, measureCampaign, observeFirstReady } from "./telemetry"

/** Prontidão do grupo (DND-171): avisa o mestre e o grupo. Não bloqueia nada nem liga ninguém à chamada. */

/** O histórico reconstruído não conta: ele conta o que já foi jogado, e nenhuma partida acabou agora. */
async function lastPlayEnd(campaignId: string, session: ClientSession | null = null): Promise<number | null> {
    const [last] = await plays()
        .find({ campaignId, status: "closed", origin: { $ne: "import" }, endedAt: { $gt: 0 } }, { ...(session ? { session } : {}), projection: { endedAt: 1 } })
        .sort({ endedAt: -1 })
        .limit(1)
        .toArray()
    return last?.endedAt ?? null
}
async function sheetsOf(campaignId: string, memberIds: readonly string[], session: ClientSession | null = null) {
    const rows = await Characters.find({ campaignId, active: true, memberId: { $in: [...memberIds] } })
        .select("memberId sheet.name sheet.level")
        .sort({ createdAt: 1, _id: 1 })
        .session(session)
        .lean()
    const sheets = new Map<string, ReadinessCharacter[]>(memberIds.map((id) => [id, []]))
    for (const row of rows) sheets.get(row.memberId)?.push({ id: String(row._id), name: row.sheet?.name || "Personagem sem nome", level: row.sheet?.level ?? null })
    return sheets
}

export async function readReadiness(campaignId: string, userId: string): Promise<ReadinessDto> {
    const { campaign, member } = await requireCampaignMember(campaignId, userId)
    const id = String(campaign._id)
    const owner = campaign.ownerId === userId && member.role === "owner"
    const players = await MemberModel.find({ campaignId: campaign._id, status: "joined", role: "player" }).select("readiness").sort({ joinedAt: 1, _id: 1 }).lean()
    const [ended, sheets] = await Promise.all([lastPlayEnd(id), sheetsOf(id, players.map((row) => String(row._id)))])
    const rows = players.map((row) => {
        const memberId = String(row._id),
            characters = sheets.get(memberId)!
        return { memberId, characters, ready: readyWith(row.readiness as StoredReadiness | undefined, characters.map((sheet) => sheet.id), ended) }
    })
    const mine = owner ? undefined : rows.find((row) => row.memberId === String(member._id))
    return {
        members: rows.map(({ memberId, ready, characters }) => ({ memberId, ready, ...(owner ? { characters } : {}) })),
        me: mine ? { ...mine, pregens: (await invitedCharacters(campaign)).pregens } : null,
    }
}

export async function setReady(campaignId: string, userId: string, ready: boolean): Promise<ReadinessDto> {
    await dbConnect()
    const save = () =>
        mongoose.connection.transaction(async (session) => {
            const { campaign, member } = await requireCampaignMember(campaignId, userId, session)
            requirePlayable(campaign)
            if (member.role === "owner") throw new DomainError(403, "Só os jogadores avisam que estão prontos.", "PLAYERS_ONLY")
            const id = String(campaign._id),
                saved = member.readiness as StoredReadiness | undefined
            // Tirar a ficha da mesa, sair e arquivar também escrevem na campanha: um dos dois espera, e "pronto" nunca fica sem ficha.
            await hold(CampaignModel, { _id: campaign._id }, session)
            if (!ready) {
                if (saved) await MemberModel.updateOne({ _id: member._id }, { $unset: { readiness: 1 } }, { session })
                return { id, changed: !!saved }
            }
            const characterIds = (await sheetsOf(id, [String(member._id)], session)).get(String(member._id))!.map((sheet) => sheet.id)
            if (!characterIds.length) throw new DomainError(409, "Você ainda não tem um personagem nesta campanha. Escolha um antes de avisar que está pronto.", "CHARACTER_REQUIRED")
            if (readyWith(saved, characterIds, await lastPlayEnd(id, session))) return { id, changed: false }
            const at = new Date()
            await MemberModel.updateOne({ _id: member._id }, { $set: { readiness: { characterIds, at }, ...(member.readiedAt ? {} : { readiedAt: at }) } }, { session })
            return { id, changed: true, ...(member.readiedAt ? {} : { since: member.joinedAt }) }
        })
    const done: { id: string; changed: boolean; since?: Date } = await (ready ? measureCampaign("lobby.ready", save, { skip: (value) => !value.changed }) : save())
    if (done.changed) {
        if (done.since) observeFirstReady(done.since)
        if (!ready) countReadinessEnded("player")
        await changed(done.id, userId, "ATUALIZAR", { ready }, "readiness", undefined, false)
    }
    return readReadiness(done.id, userId)
}

/**
 * A pessoa já jogou nesta participação? Não depende de ela ter confirmado prontidão, que é opcional. Vale uma rolagem dela na mesa ou
 * uma partida conduzida ou registrada pelo mestre enquanto ela tinha ficha na campanha. O histórico importado não conta.
 */
export async function hasPlayed(campaignId: string, member: { _id: unknown; joinedAt: Date }, session: ClientSession): Promise<boolean> {
    const memberId = String(member._id)
    if (await DiceRolls.exists({ campaignId, memberId, createdAt: { $gte: member.joinedAt } }).session(session)) return true
    const sheets = await Characters.find({ campaignId, memberId }).select("active createdAt updatedAt").session(session).lean<{ active: boolean; createdAt: Date; updatedAt: Date }[]>()
    if (!sheets.length) return false
    const during = sheets.map(({ active, createdAt, updatedAt }) => {
        const since = Math.max(+member.joinedAt, +createdAt)
        return {
            // A partida registrada depois pode não ter a hora do fim: sem ela, vale o começo.
            $or: [{ status: "open" as const }, { endedAt: { $gt: since } }, { startedAt: { $gt: since } }],
            // Fora da mesa: a última mudança da ficha foi a retirada.
            ...(active ? {} : { startedAt: { $lte: +updatedAt } }),
        }
    })
    return !!(await plays().findOne({ campaignId, origin: { $ne: "import" }, $or: during }, { session, projection: { _id: 1 } }))
}

/** A ficha saiu da mesa: na mesma transação, a pessoa deixa de estar pronta. Reabrir a ficha não devolve. `true`: ela estava. */
export const endReadiness = async (memberId: string, session: ClientSession) => (await MemberModel.updateOne({ _id: memberId, readiness: { $exists: true } }, { $unset: { readiness: 1 } }, { session })).modifiedCount > 0
/** A partida acabou: a próxima sessão pede outra confirmação de todos. */
export const endGroupReadiness = async (campaignId: string, session: ClientSession) => (await MemberModel.updateMany({ campaignId, readiness: { $exists: true } }, { $unset: { readiness: 1 } }, { session })).modifiedCount > 0
