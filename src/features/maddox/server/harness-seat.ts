import { Types } from "mongoose"
import { AcaoAuditoria, dbConnect, recordAudit } from "@/lib/db"
import { DomainError } from "@/lib/api/route"
import { loggerFor } from "@/lib/logger"
import { MADDOX_CAMPAIGN_AUDIT_ENTITY, MADDOX_HARNESS_SINGLEPLAYER_MESSAGE, MADDOX_OPEX_USER_PREFIX } from "../constants"
import { MaddoxCampaignMemberModel, MaddoxCampaignModel, type IMaddoxCampaign } from "../models"

/**
 * Assento do mestre pelo terminal e a regra singleplayer (DND-28) — SOMENTE servidor.
 *
 * - O MCP das campanhas só opera campanhas em que o usuário é o dono E o único humano ativo (Personagens Opex não contam).
 * - `masterEngine: "harness"`: a IA do terminal do dono é o mestre. A campanha recusa humanos novos (convite e entrada).
 * - Cada chamada do dono pelo MCP renova `masterSeat.lastSeenAt` (prazo da reversão ao Maddox do servidor).
 */

const log = loggerFor({ module: "maddox", feature: "harness-seat" })

export const HARNESS_SINGLEPLAYER_MESSAGE = MADDOX_HARNESS_SINGLEPLAYER_MESSAGE

type CampaignDoc = IMaddoxCampaign

const isHuman = (userId: string) => !userId.startsWith(MADDOX_OPEX_USER_PREFIX)

/** Outro humano ativo na campanha (além do dono). */
export async function otherHumanMembers(campaignId: Types.ObjectId, ownerId: string): Promise<number> {
    const members = await MaddoxCampaignMemberModel.find({ campaignId, status: "joined", userId: { $ne: ownerId } }).select("userId kind").lean<{ userId: string; kind?: string | null }[]>()
    return members.filter((member) => member.kind !== "opex" && isHuman(member.userId)).length
}

/**
 * Guarda do MCP das campanhas (D0): não-membro = 404; membro que não é dono = 403 `MCP_OWNER_ONLY`; campanha do dono com
 * outro humano = 409 `HARNESS_SINGLEPLAYER`.
 */
export async function assertSingleplayerOwner(campaignId: string, userId: string): Promise<CampaignDoc> {
    if (!Types.ObjectId.isValid(campaignId)) throw new DomainError(404, "Campanha não encontrada", "NOT_FOUND")
    await dbConnect()
    const _id = new Types.ObjectId(campaignId)
    const campaign = await MaddoxCampaignModel.findById(_id).lean<CampaignDoc>()
    if (!campaign) throw new DomainError(404, "Campanha não encontrada", "NOT_FOUND")
    if (campaign.ownerId !== userId) {
        const member = await MaddoxCampaignMemberModel.exists({ campaignId: _id, userId, status: "joined" })
        if (!member) throw new DomainError(404, "Campanha não encontrada", "NOT_FOUND")
        throw new DomainError(403, "Pelo terminal você joga só as suas campanhas singleplayer (você é jogador desta, não o dono). Jogue esta pela web.", "MCP_OWNER_ONLY")
    }
    if ((await otherHumanMembers(_id, userId)) > 0) throw new DomainError(409, "Esta campanha tem outros jogadores humanos: pelo terminal só dá para jogar campanhas singleplayer (você e Personagens Opex). Jogue esta pela web.", "HARNESS_SINGLEPLAYER")
    return campaign
}

/** Campanhas elegíveis ao MCP (dono e único humano), entre as indicadas. */
export async function singleplayerCampaignIds(ownerId: string, campaignIds: readonly string[]): Promise<Set<string>> {
    const ids = campaignIds.filter((id) => Types.ObjectId.isValid(id)).map((id) => new Types.ObjectId(id))
    if (!ids.length) return new Set()
    const owned = await MaddoxCampaignModel.find({ _id: { $in: ids }, ownerId }).select("_id").lean<{ _id: Types.ObjectId }[]>()
    const others = await MaddoxCampaignMemberModel.find({ campaignId: { $in: owned.map((item) => item._id) }, status: "joined", userId: { $ne: ownerId } }).select("campaignId userId kind").lean<{ campaignId: Types.ObjectId; userId: string; kind?: string | null }[]>()
    const crowded = new Set(others.filter((member) => member.kind !== "opex" && isHuman(member.userId)).map((member) => String(member.campaignId)))
    return new Set(owned.map((item) => String(item._id)).filter((id) => !crowded.has(id)))
}

/** Sinal do terminal: renova o prazo da reversão (só o dono com o assento). Nunca lança. */
export async function touchMasterSeat(campaignId: string, userId: string): Promise<void> {
    try {
        await MaddoxCampaignModel.updateOne({ _id: campaignId, ownerId: userId, masterEngine: "harness" }, { $set: { "masterSeat.lastSeenAt": new Date() } }, { timestamps: false })
    } catch (error) {
        log.warn({ campaignId, err: error instanceof Error ? error.message : String(error) }, "[maddox] falha ao renovar o sinal do mestre do terminal")
    }
}

/** Valores do assento para uma campanha que nasce (ou passa a ser) narrada pelo terminal. */
export const harnessSeat = (userId: string, now = new Date()) => ({ userId, takenAt: now, lastSeenAt: now, revertedAt: null, revertReason: null })

/**
 * O dono assume o mestre pelo terminal (`take_master_seat`): exige o Agente Maddox disponível (a reversão volta para ele)
 * e nenhum outro humano. A geração do servidor em curso termina; o próximo job já usa o terminal. Auditado.
 */
export async function takeMasterSeat(campaignId: string, userId: string): Promise<{ masterEngine: "harness"; changed: boolean }> {
    const campaign = await assertSingleplayerOwner(campaignId, userId)
    const { loadMaddoxSettings, maddoxAvailability } = await import("./settings")
    const { settings } = await loadMaddoxSettings()
    const availability = await maddoxAvailability(settings, campaign.rigor)
    if (!availability.available) throw new DomainError(409, availability.reason ?? 'O "Agente Maddox" não está disponível. Fale com um administrador.', "MADDOX_UNAVAILABLE")
    const now = new Date()
    if (campaign.masterEngine === "harness") {
        await MaddoxCampaignModel.updateOne({ _id: campaign._id }, { $set: { "masterSeat.lastSeenAt": now } }, { timestamps: false })
        return { masterEngine: "harness", changed: false }
    }
    await MaddoxCampaignModel.updateOne({ _id: campaign._id }, { $set: { masterEngine: "harness", masterSeat: harnessSeat(userId, now) } })
    await recordAudit({ userId, entidade: MADDOX_CAMPAIGN_AUDIT_ENTITY, entidadeId: campaignId, acao: AcaoAuditoria.ATUALIZAR, antes: { masterEngine: campaign.masterEngine ?? "server" }, depois: { masterEngine: "harness" } })
    log.info({ campaignId }, "[maddox] o dono assumiu o mestre pelo terminal")
    const { publishGameChanged } = await import("./game")
    await publishGameChanged(campaign._id)
    return { masterEngine: "harness", changed: true }
}

/** Convite e entrada recusados enquanto a campanha é narrada pelo terminal (409 `HARNESS_SINGLEPLAYER`). */
export function assertAcceptsHumans(campaign: Pick<IMaddoxCampaign, "masterEngine">): void {
    if (campaign.masterEngine === "harness") throw new DomainError(409, HARNESS_SINGLEPLAYER_MESSAGE, "HARNESS_SINGLEPLAYER")
}
