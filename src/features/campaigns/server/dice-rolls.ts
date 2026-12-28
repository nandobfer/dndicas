import mongoose from "mongoose"
import { createHash } from "node:crypto"
import { z } from "zod"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { recordAudit } from "@/lib/db"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { rollDice } from "@/features/dice-roller/server/dice-engine"
import { answer, intent, type Entry } from "../dice/schema"
import { linked } from "../combat/schema"
import { DiceRolls, type RecordRoll } from "../models/dice-rolls"
import { missing, requireCampaignMember } from "./access"
import { requireFloor } from "./floors/access"
import { resolveActing } from "./acting"
import { publicRoll } from "./dice-dto"
import { canReadRoll, readableRolls, resolveDestination, type RollReader } from "./dice-access"
import { privateHeaders } from "./table"
import { requirePlayable } from "./adventures/playable"
import { measureCampaign } from "./telemetry"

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
                requirePlayable(campaign)
                if (campaign.accessVersion !== accessVersion || campaign.table?.version !== version) throw conflict()
                await requireFloor(campaign, member, sceneId, session)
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
                // Ordem interna e única, que inclui as restritas: nunca sai do servidor. Cada leitor recebe `rollPosition`.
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
                return saveOf(row, false, test?.initiative)
            },
            { readConcern: { level: "snapshot" } },
        )
    const roll = () =>
        transact().catch((error) => {
            if (error?.code === 11000 && error.keyPattern?.operation) return transact(true)
            throw error
        })
    const saved = await measureCampaign("dice.roll", roll, { skip: (value) => value.repeated })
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

/** `visibility` e `readers` acompanham o resultado para a sala decidir cada entrega. `ordered`: a resposta preencheu a ordem do combate. */
function saveOf(row: RecordRoll, repeated: boolean, ordered = false) {
    return { entry: publicRoll(row), order: row.sequence, repeated, visibility: row.visibility ?? "public", readers: row.readers, ordered }
}

/**
 * Posição da rolagem de ordem interna `order` entre as que a pessoa pode ler, começando em 1. É o único número entregue:
 * não muda por causa de rolagens que ela não vê, seja qual for o relógio. Rolagens nunca são apagadas nem inseridas no meio.
 * Sem `order`, é a posição da última, usada como corte da entrada na sala.
 */
export function rollPosition(campaignId: string, who: RollReader, order?: number) {
    return DiceRolls.countDocuments({ campaignId, ...(order === undefined ? {} : { sequence: { $lte: order } }), ...readableRolls(who) })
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
const PAGE = 30
const cursor = z.coerce.number().int().nonnegative().optional()
const page = z.strictObject({ before: cursor, after: cursor }).refine((p) => p.before === undefined || p.after === undefined)
export const historyRoute = withRoute<{ id: string }>(async ({ params, req }) => {
    const who = await reader(params.id)
    const { campaignId, memberId } = who.author
    const parsed = page.safeParse(Object.fromEntries(new URL(req.url).searchParams))
    if (!parsed.success) throw new DomainError(400, "Página de rolagens inválida.")
    const { before, after } = parsed.data
    const reading = { memberId, owner: who.owner }
    // Os cursores são posições entre as rolagens legíveis: nem elas nem `more` contam o que o leitor não vê.
    const total = await rollPosition(campaignId, reading)
    const end = after !== undefined ? Math.min(after + PAGE, total) : Math.min((before ?? Infinity) - 1, total)
    const start = after ?? Math.max(0, end - PAGE)
    const rows =
        end > start
            ? await DiceRolls.find({ campaignId, ...readableRolls(reading) })
                  .sort({ sequence: 1 })
                  .skip(start)
                  .limit(end - start)
                  .lean()
            : []
    await recheck(who)
    const items: Entry[] = rows.map((row, i) => ({ sequence: start + i + 1, ...publicRoll(row) }))
    if (after === undefined) items.reverse()
    return ok({ items, more: after !== undefined ? end < total && end > start : start > 0 && end > start }, { headers: privateHeaders })
})
export const lookupRoute = withRoute<{ id: string; operationId: string }>(async ({ params }) => {
    const who = await reader(params.id)
    if (!z.uuid().safeParse(params.operationId).success) throw missing()
    const row = await DiceRolls.findOne({ ...who.author, operation: params.operationId }).lean()
    const reading = { memberId: who.author.memberId, owner: who.owner }
    const sequence = row && canReadRoll(row, reading) ? await rollPosition(who.author.campaignId, reading, row.sequence) : undefined
    await recheck(who)
    // No teste às cegas, o autor sabe que a rolagem foi registrada e não a reenvia, mas não recebe o resultado.
    if (row && sequence === undefined) return ok({ entry: null, recorded: true }, { headers: privateHeaders })
    return ok({ entry: row ? { sequence, ...publicRoll(row) } : null }, { headers: privateHeaders })
})
