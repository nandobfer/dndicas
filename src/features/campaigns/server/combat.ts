import mongoose, { type ClientSession } from "mongoose"
import { createHash, randomUUID } from "node:crypto"
import { recordAudit } from "@/lib/db"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { Combats, CombatOps } from "../models/combats"
import { request, type Fight } from "../combat/schema"
import { step } from "../combat/rules"
import { requireCampaignMember, missing } from "./access"
import { requireFloor, sequenceOf, wantedScene } from "./floors/access"
import { conflict, forbidden, notifySheet } from "./preparation"
import { roster, snapshot } from "./combat-dto"
import { updateState } from "./combat-state"
import { recordFight } from "./combat-facts"
import { closeInitiativeRequests } from "./initiative-requests"
import { privateHeaders } from "./table"
import { z } from "zod"
import { requirePlayable } from "./adventures/playable"
import { measureFightEnd } from "./encounters/measure"
import { measureCampaign } from "./telemetry"

/** Única escrita da luta: os pedidos de iniciativa que ela invalida são encerrados na mesma transação. */
export async function saveFight(campaignId: string, fight: Fight, updatedBy: string, session: ClientSession) {
    await Combats.updateOne({ campaignId }, { $set: { fight, updatedBy } }, { upsert: true, session })
    await closeInitiativeRequests(campaignId, fight, session)
}
export async function detach(campaignId: string, key: string, user: string, session: ClientSession) {
    const row = await Combats.findOne({ campaignId }).session(session).lean()
    if (row && step(row.fight, { action: "remove", key }, new Map(), "")) await saveFight(campaignId, row.fight, user, session)
}
export async function commitCombat(
    scope: { id: string; sceneId: string; version: number; accessVersion: number },
    actor: { id: string; realUserId: string },
    input: unknown,
) {
    const msg = request.parse(input),
        { cmd, operation } = msg
    const commit = () => mongoose.connection.transaction(async (session) => {
        const { campaign, member } = await requireCampaignMember(scope.id, actor.id, session)
        requirePlayable(campaign)
        if (campaign.accessVersion !== scope.accessVersion || campaign.table?.version !== scope.version) throw conflict()
        await requireFloor(campaign, member, scope.sceneId, session)
        const campaignId = String(campaign._id),
            owner = campaign.ownerId === actor.id && member.role === "owner"
        const who = { actor: actor.id, realUserId: actor.realUserId, memberId: String(member._id) }
        const signature = createHash("sha256")
            .update(JSON.stringify([scope, who, msg]))
            .digest("hex")
        const old = await CombatOps.findOne({ campaignId, operation }).session(session)
        if (old) {
            if (old.signature !== signature) throw conflict()
            return { revision: old.revision!, repeat: true }
        }
        campaign.revision++
        await campaign.save({ session, timestamps: false })
        let effect, revision: number, ended: string | undefined
        if (cmd.action === "state") {
            effect = await updateState(campaignId, { ...who, owner }, cmd.key, msg.revision, cmd.change, session, operation)
            revision = effect.revision
        } else {
            if (!owner) throw forbidden()
            const { fight, dex, chars, npcs } = await roster(campaignId, scope.sceneId, session)
            const before = { status: fight.status, encounter: fight.encounter, round: fight.round, slots: [...fight.slots] }
            if (fight.revision !== msg.revision || !step(fight, cmd, dex, randomUUID())) throw conflict()
            await saveFight(campaignId, fight, actor.id, session)
            const names = new Map([
                ...chars.map((c) => [`character:${c._id}`, c.sheet.name ?? ""] as const),
                ...npcs.map((n) => [`npc:${n._id}`, n.statBlock.name ?? ""] as const),
            ])
            await recordFight(campaignId, operation, cmd.action, before, fight, names, session)
            revision = fight.revision
            if (cmd.action === "end") ended = before.encounter
        }
        await new CombatOps({ ...who, campaignId, operation, signature, revision }).save({ session })
        return { revision, repeat: false, effect, ended, campaignId, ownerId: campaign.ownerId }
    })
    const saved = await measureCampaign("combat.command", commit, { skip: (value) => value.repeat })
    if (!saved.repeat) {
        if (saved.ended) await measureFightEnd(saved.campaignId!, saved.ended)
        const e = saved.effect
        if (e) await notifySheet(saved.campaignId!, saved.ownerId!, e.kind, [e.member])
        await recordAudit({
            userId: actor.id,
            entidade: "Campanha",
            entidadeId: scope.id,
            acao: "ATUALIZAR",
            depois: {
                operation,
                realUserId: actor.realUserId,
                revision: saved.revision,
                action: cmd.action === "state" ? cmd.change.action : cmd.action,
                target: "key" in cmd ? cmd.key : undefined,
            },
        })
    }
    return saved.revision
}
export const combatRoute = withRoute<{ id: string; operationId?: string }>(async ({ params, req }) => {
    const actor = await requirePermissionActor("campaigns.play")
    const { member, campaign } = await requireCampaignMember(params.id, actor.id)
    requirePlayable(campaign)
    if (params.operationId && !z.uuid().safeParse(params.operationId).success) throw missing()
    const { sceneId } = await requireFloor(campaign, member, wantedScene(req))
    const row = params.operationId
        ? await CombatOps.findOne({
              campaignId: String(campaign._id),
              operation: params.operationId,
              memberId: String(member._id),
              actor: actor.id,
              realUserId: actor.realUserId ?? actor.id,
          }).lean()
        : null
    const result = params.operationId ? { revision: row?.revision ?? null } : await snapshot(params.id, actor.id, sceneId)
    const current = await requireCampaignMember(params.id, actor.id)
    if (
        String(current.member._id) !== String(member._id) ||
        sequenceOf(current.campaign, sceneId) !== sequenceOf(campaign, sceneId) ||
        current.campaign.accessVersion !== campaign.accessVersion ||
        current.campaign.table?.version !== campaign.table?.version
    )
        throw conflict()
    return ok(result, { headers: privateHeaders })
})
