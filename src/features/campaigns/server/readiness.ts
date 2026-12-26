import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { dbConnect } from "@/lib/db"
import { logger } from "@/lib/logger"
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
import { countLeftBeforeReady, countReadinessEnded, measureCampaign, measuring, observeFirstReady } from "./telemetry"

/** Teto das leituras que só servem à medição. */
const LEAVING_MS = 2_000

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

export interface EndedMembership {
    campaignId: string
    memberId: string
    joinedAt: Date
    leftAt: Date
    /** Tinha NPC sob controle ao sair: podia jogar sem ficha. */
    controlled: boolean
}
/**
 * Conta a saída de quem nunca ficou pronto. Chame depois do commit e não espere: a leitura serve só à medição, e falhar ou demorar perde ou
 * atrasa a amostra, não a saída. Nunca rejeita.
 * Quem rolou dados na mesa jogou, e não conta. Dos outros não se afirma que jogaram ou não: ter ficha durante uma partida não prova presença,
 * e não haver partida no Escudo não prova ausência. O que se registra é se tiveram personagem.
 */
export async function countLeaving({ campaignId, memberId, joinedAt, leftAt, controlled }: EndedMembership): Promise<void> {
    try {
        if (!measuring()) return
        const mine = { campaignId, memberId }
        const [rolled, sheet] = await Promise.all([
            DiceRolls.exists({ ...mine, createdAt: { $gte: joinedAt, $lte: leftAt } }).maxTimeMS(LEAVING_MS),
            // Uma ficha que já estava fora da mesa antes desta participação não foi mudada desde então.
            Characters.exists({ ...mine, createdAt: { $lte: leftAt }, $or: [{ active: true }, { updatedAt: { $gte: joinedAt } }] }).maxTimeMS(LEAVING_MS),
        ])
        if (!rolled) countLeftBeforeReady(sheet || controlled ? "had" : "none")
    } catch (error) {
        logger.warn({ reason: (error as Error)?.name }, "Saída da campanha sem medição: a leitura falhou")
    }
}

/** A ficha saiu da mesa: na mesma transação, a pessoa deixa de estar pronta. Reabrir a ficha não devolve. `true`: ela estava. */
export const endReadiness = async (memberId: string, session: ClientSession) => (await MemberModel.updateOne({ _id: memberId, readiness: { $exists: true } }, { $unset: { readiness: 1 } }, { session })).modifiedCount > 0
/** A partida acabou: a próxima sessão pede outra confirmação de todos. */
export const endGroupReadiness = async (campaignId: string, session: ClientSession) => (await MemberModel.updateMany({ campaignId, readiness: { $exists: true } }, { $unset: { readiness: 1 } }, { session })).modifiedCount > 0
