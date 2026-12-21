import mongoose from "mongoose"
import { createHash } from "node:crypto"
import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { recordAudit } from "@/lib/db"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { rollDice } from "@/features/dice-roller/server/dice-engine"
import { intent } from "../dice/schema"
import { linked } from "../combat/schema"
import { DiceRolls, type RecordRoll } from "../models/dice-rolls"
import { missing, requireActiveCampaign, requireCampaignMember } from "./access"
import { resolveActing } from "./acting"
import { publicRoll } from "./dice-dto"
import { privateHeaders } from "./table"

type Scope = { id: string; sceneId: string; version: number; accessVersion: number }
const conflict = () => new DomainError(409, "A mesa ou a rolagem mudou. Confira a composição.")

/** Entrada exclusiva da sala, após verificar sessão e Perfix do remetente. */
export async function commitRoll(scope: Scope, actor: { id: string; realUserId: string }, input: unknown) {
    const parsed = z.union([intent, linked]).parse(input)
    const { operation, ...formula } = parsed
    const { sceneId, version, accessVersion } = scope
    const campaignId = String((await requireCampaignMember(scope.id, actor.id)).campaign._id)
    const key = { campaignId, operation }
    let result: ReturnType<typeof rollDice> | undefined
    const transact = (readWinner = false) =>
        mongoose.connection.transaction(
            async (session) => {
                const { campaign, member } = await requireCampaignMember(campaignId, actor.id, session)
                requireActiveCampaign(campaign.status)
                if (
                    campaign.accessVersion !== accessVersion ||
                    campaign.table?.version !== version ||
                    campaign.table.activeScene?.sceneId !== sceneId
                )
                    throw conflict()
                const who = { memberId: String(member._id), actor: actor.id, realUserId: actor.realUserId, sceneId, version, accessVersion }
                const signature = createHash("sha256")
                    .update(JSON.stringify([who, formula]))
                    .digest("hex")
                const old = await DiceRolls.findOne(key).session(session).lean()
                if (old) {
                    if (old.signature !== signature) throw conflict()
                    return { entry: publicRoll(old), repeated: true }
                }
                if (readWinner) throw conflict()
                // Disputar a escrita antes de sortear. O perdedor relê a operação no retry do Mongo.
                const sequence = ++campaign.revision
                await campaign.save({ session, timestamps: false })
                const owner = campaign.ownerId === actor.id && member.role === "owner"
                const origin =
                    "key" in parsed
                        ? await (
                              await import("./combat-rolls")
                          ).resolveRoll(
                              campaignId,
                              sceneId,
                              who.memberId,
                              owner,
                              parsed,
                              session,
                          )
                        : null
                const { terms, mode, modifierParts } = "terms" in parsed ? parsed : origin!.formula
                const modifier = modifierParts.reduce((n, p) => n + p.value, 0)
                // O nome sai da seleção congelada no pedido, conferida com as permissões atuais.
                const name =
                    origin?.author ??
                    (await resolveActing(
                        { campaignId, sceneId },
                        { memberId: who.memberId, userId: actor.id, owner },
                        "as" in parsed ? parsed.as : undefined,
                        session,
                    ))
                result ??= rollDice({ terms, mode, modifierParts, modifier })
                await origin?.apply(result.total, actor.id)
                const row: RecordRoll = {
                    ...key,
                    ...who,
                    signature,
                    label: origin?.label,
                    sequence,
                    result,
                    rollId: result.rollId,
                    createdAt: new Date(result.createdAt),
                    author: { memberId: who.memberId, name, primaryColor: member.primaryColor },
                }
                await new DiceRolls(row).save({ session })
                return { entry: publicRoll(row), repeated: false }
            },
            { readConcern: { level: "snapshot" } },
        )
    const saved = await transact().catch((error) => {
        if (error?.code === 11000 && error.keyPattern?.operation) return transact(true)
        throw error
    })
    if (!saved.repeated)
        await recordAudit({
            userId: actor.id,
            entidade: "RolagemCampanha",
            entidadeId: saved.entry.result.rollId,
            acao: "CRIAR",
            depois: {
                campaignId,
                sceneId,
                operation,
                realUserId: actor.realUserId,
                as: "as" in parsed ? parsed.as : undefined,
                author: saved.entry.author.name,
            },
        })
    return saved
}

async function reader(id: string) {
    const actor = await requirePermissionActor("campaigns.play")
    const { campaign, member } = await requireCampaignMember(id, actor.id)
    return { campaignId: String(campaign._id), memberId: String(member._id), actor: actor.id, realUserId: actor.realUserId ?? actor.id }
}
async function recheck(who: Awaited<ReturnType<typeof reader>>) {
    const current = await reader(who.campaignId)
    if (current.memberId !== who.memberId || current.actor !== who.actor || current.realUserId !== who.realUserId) throw missing()
}
const cursor = z.coerce.number().int().nonnegative().optional()
const page = z.strictObject({ before: cursor, after: cursor }).refine((p) => p.before === undefined || p.after === undefined)
export const historyRoute = withRoute<{ id: string }>(async ({ params, req }) => {
    const who = await reader(params.id)
    const { campaignId } = who
    const parsed = page.safeParse(Object.fromEntries(new URL(req.url).searchParams))
    if (!parsed.success) throw new DomainError(400, "Página de rolagens inválida.")
    const { before, after } = parsed.data
    const filter = after !== undefined ? { sequence: { $gt: after } } : before !== undefined ? { sequence: { $lt: before } } : {}
    const rows = await DiceRolls.find({ campaignId, ...filter })
        .sort({ sequence: after !== undefined ? 1 : -1 })
        .limit(31)
        .lean()
    await recheck(who)
    return ok({ items: rows.slice(0, 30).map(publicRoll), more: rows.length > 30 }, { headers: privateHeaders })
})
export const lookupRoute = withRoute<{ id: string; operationId: string }>(async ({ params }) => {
    const who = await reader(params.id)
    if (!z.uuid().safeParse(params.operationId).success) throw missing()
    const row = await DiceRolls.findOne({ ...who, operation: params.operationId }).lean()
    await recheck(who)
    return ok({ entry: row ? publicRoll(row) : null }, { headers: privateHeaders })
})
