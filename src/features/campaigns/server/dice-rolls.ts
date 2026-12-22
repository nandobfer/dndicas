import mongoose from "mongoose"
import { createHash } from "node:crypto"
import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { recordAudit } from "@/lib/db"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { rollDice } from "@/features/dice-roller/server/dice-engine"
import { answer, intent } from "../dice/schema"
import { linked } from "../combat/schema"
import { DiceRolls, type RecordRoll } from "../models/dice-rolls"
import { missing, requireActiveCampaign, requireCampaignMember } from "./access"
import { resolveActing } from "./acting"
import { publicRoll } from "./dice-dto"
import { canReadRoll, readableRolls, resolveDestination, type RollReader } from "./dice-access"
import { privateHeaders } from "./table"

type Scope = { id: string; sceneId: string; version: number; accessVersion: number }
const conflict = () => new DomainError(409, "A mesa ou a rolagem mudou. Confira a composição.")

/** Entrada exclusiva da sala, após verificar sessão e Perfix do remetente. */
export async function commitRoll(scope: Scope, actor: { id: string; realUserId: string }, input: unknown) {
    const parsed = z.union([intent, linked, answer]).parse(input)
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
                // O UUID do teste vem do servidor e serve a todas as abas e reconexões do jogador, inclusive após a troca de cena.
                const signature = createHash("sha256")
                    .update(JSON.stringify("check" in parsed ? ["check", who.memberId, parsed.check] : [who, formula]))
                    .digest("hex")
                const old = await DiceRolls.findOne(key).session(session).lean()
                if (old) {
                    if (old.signature !== signature) throw conflict()
                    return saveOf(old, true)
                }
                if (readWinner) throw conflict()
                const owner = campaign.ownerId === actor.id && member.role === "owner"
                const test =
                    "check" in parsed
                        ? await (await import("./checks")).resolveAnswer(campaignId, sceneId, who.memberId, parsed, session)
                        : null
                const access =
                    test?.access ??
                    (await resolveDestination(campaignId, { memberId: who.memberId, owner }, "to" in parsed ? parsed.to : undefined, session))
                // Disputar a escrita antes de sortear. O perdedor relê a operação no retry do Mongo.
                // A ordem segue o relógio, e não um contador: o intervalo entre duas rolagens públicas não conta as restritas.
                const sequence = Math.max(Date.now(), (campaign.rollSequence ?? 0) + 1)
                campaign.rollSequence = sequence
                // A revisão da mesa chega a todos (quadro e combate): só a rolagem pública pode avançá-la.
                if (access.visibility === "public") campaign.revision++
                await campaign.save({ session, timestamps: false })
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
                        : test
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
                    ...access,
                    check: "check" in parsed ? parsed.check : undefined,
                    label: origin?.label,
                    sequence,
                    result,
                    rollId: result.rollId,
                    createdAt: new Date(result.createdAt),
                    author: { memberId: who.memberId, name, primaryColor: member.primaryColor },
                }
                await new DiceRolls(row).save({ session })
                return saveOf(row, false)
            },
            { readConcern: { level: "snapshot" } },
        )
    const saved = await transact().catch((error) => {
        if (error?.code === 11000 && error.keyPattern?.operation) return transact(true)
        throw error
    })
    const open = saved.visibility === "public"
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
                // Fora da rolagem pública, a auditoria não identifica a criatura nem o token.
                as: open && "as" in parsed ? parsed.as : undefined,
                author: open ? saved.entry.author.name : undefined,
                visibility: open ? undefined : saved.visibility,
                check: "check" in parsed ? parsed.check : undefined,
            },
        })
    return saved
}

/** `visibility` e `readers` acompanham o resultado para a sala decidir cada entrega. */
function saveOf(row: RecordRoll, repeated: boolean) {
    return { entry: publicRoll(row), repeated, visibility: row.visibility ?? "public", readers: row.readers }
}

/** Corte da entrada na sala: a última rolagem que a própria pessoa pode ler, para não revelar uma restrita mais recente. */
export async function lastSequence(campaignId: string, who: RollReader) {
    const row = await DiceRolls.findOne({ campaignId, ...readableRolls(who) })
        .sort({ sequence: -1 })
        .select("sequence")
        .lean()
    return row?.sequence ?? 0
}

async function reader(id: string) {
    const actor = await requirePermissionActor("campaigns.play")
    const { campaign, member } = await requireCampaignMember(id, actor.id)
    return {
        author: { campaignId: String(campaign._id), memberId: String(member._id), actor: actor.id, realUserId: actor.realUserId ?? actor.id },
        owner: campaign.ownerId === actor.id && member.role === "owner",
    }
}
async function recheck(who: Awaited<ReturnType<typeof reader>>) {
    const { author, owner } = await reader(who.author.campaignId)
    if (
        author.memberId !== who.author.memberId ||
        author.actor !== who.author.actor ||
        author.realUserId !== who.author.realUserId ||
        owner !== who.owner
    )
        throw missing()
}
const cursor = z.coerce.number().int().nonnegative().optional()
const page = z.strictObject({ before: cursor, after: cursor }).refine((p) => p.before === undefined || p.after === undefined)
export const historyRoute = withRoute<{ id: string }>(async ({ params, req }) => {
    const who = await reader(params.id)
    const { campaignId, memberId } = who.author
    const parsed = page.safeParse(Object.fromEntries(new URL(req.url).searchParams))
    if (!parsed.success) throw new DomainError(400, "Página de rolagens inválida.")
    const { before, after } = parsed.data
    const filter = after !== undefined ? { sequence: { $gt: after } } : before !== undefined ? { sequence: { $lt: before } } : {}
    // O filtro entra na consulta: `more` não pode contar rolagens que o leitor não vê.
    const rows = await DiceRolls.find({ campaignId, ...filter, ...readableRolls({ memberId, owner: who.owner }) })
        .sort({ sequence: after !== undefined ? 1 : -1 })
        .limit(31)
        .lean()
    await recheck(who)
    return ok({ items: rows.slice(0, 30).map(publicRoll), more: rows.length > 30 }, { headers: privateHeaders })
})
export const lookupRoute = withRoute<{ id: string; operationId: string }>(async ({ params }) => {
    const who = await reader(params.id)
    if (!z.uuid().safeParse(params.operationId).success) throw missing()
    const row = await DiceRolls.findOne({ ...who.author, operation: params.operationId }).lean()
    await recheck(who)
    // No teste às cegas, o autor sabe que a rolagem foi registrada e não a reenvia, mas não recebe o resultado.
    if (row && !canReadRoll(row, { memberId: who.author.memberId, owner: who.owner }))
        return ok({ entry: null, recorded: true }, { headers: privateHeaders })
    return ok({ entry: row ? publicRoll(row) : null }, { headers: privateHeaders })
})
