import mongoose from "mongoose"
import { scheduleReview } from "@/features/livekit/server/events"
import { dbConnect } from "@/lib/db"
import { DomainError } from "@/lib/api/route"
import { MemberModel } from "../models"
import { missing, requireActiveCampaign, requireCampaignMember } from "./access"
import { changed } from "./realtime"
import { Npcs } from "../models/preparation"
import { clearTools } from "./tool-realtime"
import { countCampaign, countReadinessEnded, measureCampaign } from "./telemetry"

export async function setMyColor(id: string, userId: string, primaryColor: string) {
    await dbConnect()
    await mongoose.connection.transaction(async (session) => {
        const { campaign, member } = await requireCampaignMember(id, userId, session)
        requireActiveCampaign(campaign.status)
        campaign.revision++
        await campaign.save({ session })
        member.primaryColor = primaryColor
        await member.save({ session })
    })
    await changed(id, userId, "ATUALIZAR", { primaryColor }, "color")
    return { primaryColor }
}

/** Diário (DND-102): quem perde o vínculo tem a resposta em andamento do Agente Opex naquela campanha interrompida. */
async function abortJournalAgentTurns(campaignId: string, userId: string) {
    try {
        const [{ OpexSession }, { abortTurn }] = await Promise.all([import("@/lib/db/models/Opex"), import("@/features/opex-agent/server/hub")])
        const running = await OpexSession.find({ userId, campaignId, status: "running" }).select({ _id: 1 }).lean()
        for (const session of running) abortTurn(String(session._id), "Acesso à campanha encerrado")
    } catch {
        // O turno também é negado na próxima ferramenta (revalidação do escopo).
    }
}

/** Sem alvo, a operação é uma saída voluntária. Só o mestre pode remover por id. */
export async function removeMember(requestId: string, userId: string, memberId?: string) {
    await dbConnect()
    const status = memberId === undefined ? "left" : "removed"
    const remove = () => mongoose.connection.transaction(async (session) => {
        const { campaign, member } = await requireCampaignMember(requestId, userId, session)
        const id = String(campaign._id)
        let target = member
        if (memberId !== undefined) {
            if (campaign.ownerId !== userId || member.role !== "owner") throw new DomainError(403, "Só o mestre pode remover jogadores.")
            requireActiveCampaign(campaign.status)
            if (!mongoose.isObjectIdOrHexString(memberId)) throw missing()
            const player = await MemberModel.findOne({
                _id: memberId,
                campaignId: id,
                status: "joined",
            }).session(session)
            if (!player) throw missing()
            target = player
        }
        if (target.role === "owner" || target.userId === campaign.ownerId)
            throw new DomainError(409, "O mestre não pode sair ou ser removido da campanha.")
        campaign.accessVersion++
        await campaign.save({ session })
        const wasReady = !!target.readiness,
            neverReady = status === "left" && !target.readiedAt
        target.status = status
        target.set({ readiness: undefined })
        if (status === "left") target.leftAt = new Date()
        else target.removedAt = new Date()
        await target.save({ session })
        const { Shares } = await import("../models/media")
        await Shares.updateMany(
            { campaignId: id, recipients: String(target._id) },
            { $pull: { recipients: String(target._id) }, $inc: { revision: 1 } },
            { session },
        )
        // Diário (DND-102): quem sai perde as concessões por destinatário; voltar por convite não as devolve.
        const { JournalEntries } = await import("../models/journal")
        await JournalEntries.updateMany(
            { campaignId: id, "visibility.memberIds": String(target._id) },
            { $pull: { "visibility.memberIds": String(target._id) }, $inc: { revision: 1 } },
            { session },
        )
        const { JournalMoments } = await import("../models/journal-moments")
        await JournalMoments.updateMany({ campaignId: id, $or: [{ readers: String(target._id) }, { "before.readers": String(target._id) }] }, { $pull: { readers: String(target._id), "before.readers": String(target._id) } }, { session })
        // O que ele sabia (DND-142) também não volta com um novo convite.
        await (await import("./journal/knowledge")).forgetMember(id, String(target._id), userId, session)
        // Análises de sessão (DND-103): o mesmo vale para os itens em revisão e para as versões publicadas.
        const { items, versions } = await import("../models/session-analysis")
        const gone = String(target._id)
        await items().updateMany({ campaignId: id, "visibility.memberIds": gone }, { $pull: { "visibility.memberIds": gone }, $inc: { revision: 1 } }, { session })
        await versions().updateMany({ campaignId: id, "items.visibility.memberIds": gone }, { $pull: { "items.$[].visibility.memberIds": gone } } as object, { session })
        // Atlas (DND-140): lugares, marcas, viagens e o que ficou retido de um lugar removido.
        const { Atlases, AtlasJourneys, AtlasMarks, AtlasNodes } = await import("../models/atlas")
        const reads = { campaignId: id, "visibility.memberIds": gone },
            revoke = { $pull: { "visibility.memberIds": gone }, $inc: { revision: 1 }, $set: { updatedBy: userId } }
        await AtlasNodes.updateMany(reads, revoke, { session })
        await AtlasMarks.updateMany(reads, revoke, { session })
        await AtlasJourneys.updateMany(reads, revoke, { session })
        await Atlases.updateOne({ campaignId: id, "withheld.visibility.memberIds": gone }, { $pull: { "withheld.$[].visibility.memberIds": gone } }, { session })
        // Elenco (DND-135): a ficha que ainda vai ser criada também não é dele.
        const { castMembers } = await import("../models/cast")
        await castMembers().updateMany({ campaignId: id, "control.memberId": gone }, { $set: { control: (await import("./cast/sync")).uncontrolled() }, $inc: { revision: 1 } }, { session })
        await (await import("./exploration")).forget({ campaignId: id, memberId: String(target._id) }, session)
        const { FloorSeats, Transitions } = await import("../models/floors")
        await FloorSeats.deleteOne({ campaignId: id, memberId: gone }, { session })
        await Transitions.updateMany(
            { campaignId: id, memberId: gone, status: "pending" },
            { $set: { status: "cancelled", closedBy: userId, closedAt: new Date() } },
            { session },
        )
        // Personagem preparado (DND-168): a cópia fica guardada para ele, e a vaga volta ao grupo.
        const released = await (await import("./pregens")).releaseMember(id, gone, userId, session)
        const filter = { campaignId: id, controllerMemberId: String(target._id) }
        const controls = await Npcs.distinct("_id", filter).session(session)
        await Npcs.updateMany(
            filter,
            {
                $unset: { controllerMemberId: 1, permissions: 1 },
                $inc: { revision: 1 },
                $set: { updatedBy: userId },
            },
            { session },
        )
        await (await import("./exploration")).exploreFloors(campaign, session)
        return { id, userId: target.userId, controls, released, wasReady, unready: neverReady ? { campaignId: id, memberId: gone, joinedAt: target.joinedAt, leftAt: target.leftAt!, controlled: controls.length > 0 } : null }
    })
    const revoked = await measureCampaign(memberId === undefined ? "member.leave" : "member.remove", remove)
    if (revoked.released) countCampaign("pregen.release", "ok")
    if (revoked.wasReady) countReadinessEnded("left")
    // Corre junto com os avisos, sem atrasá-los. Nunca rejeita.
    const measured = revoked.unready && (await import("./readiness")).countLeaving(revoked.unready)
    clearTools(revoked.id)
    scheduleReview(revoked.id)
    await abortJournalAgentTurns(revoked.id, revoked.userId)
    await changed(
        revoked.id,
        userId,
        "ATUALIZAR",
        { member: revoked.userId, status, revokedControls: revoked.controls, ...(revoked.released ? { releasedCharacter: revoked.released } : {}) },
        "members",
        revoked.userId,
    )
    await measured
    return { status }
}
