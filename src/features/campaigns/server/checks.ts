import mongoose, { type ClientSession, type QueryFilter } from "mongoose"
import { createHash, randomUUID } from "node:crypto"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { recordAudit } from "@/lib/db"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { checkCancel, checkDismiss, checkInitiative, checkOpen, knownChecks, MAX_KNOWN, type CheckView } from "../checks/schema"
import { compose } from "../combat/rolls"
import { step } from "../combat/rules"
import { intent, type Answer } from "../dice/schema"
import { MemberModel } from "../models"
import { CheckRequests, type RecordCheck } from "../models/check-requests"
import { DiceRolls } from "../models/dice-rolls"
import { Characters } from "../models/preparation"
import { Tokens } from "../models/tokens"
import { visible } from "../tokens/permissions"
import type { Token } from "../tokens/schema"
import { missing, requireCampaignMember } from "./access"
import { requireFloor } from "./floors/access"
import { saveFight } from "./combat"
import { rollTarget, roster } from "./combat-dto"
import { canReadRoll, type RollReader } from "./dice-access"
import { publicRoll } from "./dice-dto"
import { awaitsInitiative, initiativeBlock } from "./initiative-requests"
import { forbidden, invalid } from "./preparation"
import { privateHeaders } from "./table"
import { requirePlayable } from "./adventures/playable"
import { measureCampaign } from "./telemetry"

type Scope = { id: string; sceneId: string; version: number; accessVersion: number }
type Actor = { id: string; realUserId: string }
type Sheet = Extract<Parameters<typeof compose>[1], { sheet: unknown }>
/** Pedido alterado e vínculos cuja visão mudou, além do mestre. */
export type CheckChange = { campaignId: string; check: string; members: string[] }
const conflict = () => new DomainError(409, "O pedido de teste mudou. Confira o estado atual.", "CHECK_CHANGED")
/** Pedidos abertos ao mesmo tempo em uma campanha. Um esquecido nunca trava a mesa, mas precisa ser cancelado. */
const MAX_OPEN = 60
const RECENT = 20

async function master(scope: Scope, actor: Actor, session: ClientSession) {
    const { campaign, member } = await requireCampaignMember(scope.id, actor.id, session)
    requirePlayable(campaign)
    if (campaign.ownerId !== actor.id || member.role !== "owner") throw forbidden()
    if (campaign.accessVersion !== scope.accessVersion || campaign.table?.version !== scope.version)
        throw conflict()
    await requireFloor(campaign, member, scope.sceneId, session)
    return String(campaign._id)
}
/** A auditoria não registra a dificuldade, nem que ela existe. */
function audit(actor: Actor, check: string, acao: "CRIAR" | "ATUALIZAR", depois: Record<string, unknown>) {
    return recordAudit({ userId: actor.id, entidade: "TesteCampanha", entidadeId: check, acao, depois: { ...depois, realUserId: actor.realUserId } })
}

export async function openCheck(scope: Scope, actor: Actor, input: unknown): Promise<CheckChange> {
    const parsed = checkOpen.parse(input)
    const { operation, characters, ...fields } = parsed
    return request(scope, actor, parsed, characters, { ...fields, showDc: fields.dc !== undefined && !!fields.showDc })
}
/** Pede a iniciativa a um jogador. Não rola nem mexe na ordem: a posição só é preenchida pela resposta. */
export async function openInitiative(scope: Scope, actor: Actor, input: unknown): Promise<CheckChange> {
    const parsed = checkInitiative.parse(input)
    const { character, encounter } = parsed
    return request(scope, actor, parsed, [character], {
        kind: "initiative",
        choice: "",
        mode: "normal",
        modifierParts: [],
        visibility: "public",
        showDc: false,
        encounter,
    })
}
type Fields = Pick<RecordCheck, "kind" | "choice" | "mode" | "modifierParts" | "visibility" | "reason" | "dc" | "showDc" | "encounter">
async function request(scope: Scope, actor: Actor, parsed: { operation: string }, characters: string[], fields: Fields): Promise<CheckChange> {
    const { operation } = parsed
    const signature = createHash("sha256")
        .update(JSON.stringify([actor.id, parsed]))
        .digest("hex")
    const transact = () =>
        mongoose.connection.transaction(async (session) => {
            const campaignId = await master(scope, actor, session)
            const old = await CheckRequests.findOne({ campaignId, operation }).session(session).lean()
            if (old) {
                if (old.signature !== signature) throw conflict()
                return { campaignId, check: String(old._id), members: old.targets.map((t) => t.memberId), repeated: true, expired: 0 }
            }
            const chars = await Characters.find({ campaignId, _id: { $in: characters }, active: true })
                .select("memberId sheet.name")
                .session(session)
                .lean()
            const members = [...new Set(chars.map((c) => c.memberId))]
            const joined = await MemberModel.countDocuments({ campaignId, _id: { $in: members }, status: "joined", role: "player" }).session(session)
            if (chars.length !== characters.length || joined !== members.length) throw invalid()
            const { encounter } = fields
            if (encounter) {
                const reason = await initiativeBlock({ campaignId, sceneId: scope.sceneId }, { characterId: characters[0], memberId: members[0], encounter }, session)
                if (reason) throw new DomainError(409, reason, "CHECK_CHANGED")
            }
            const waiting = { campaignId, "targets.status": "pending" as const }
            let expired = 0
            if ((await CheckRequests.countDocuments(waiting).session(session)) >= MAX_OPEN) expired = await expireOrphans(campaignId, session)
            if ((await CheckRequests.countDocuments(waiting).session(session)) >= MAX_OPEN)
                throw new DomainError(409, "Há testes demais em aberto. Cancele os que não serão respondidos.")
            const row = await new CheckRequests({
                ...fields,
                campaignId,
                operation,
                signature,
                actor: actor.id,
                realUserId: actor.realUserId,
                revision: 1,
                createdAt: new Date(),
                targets: characters.map((id) => {
                    const char = chars.find((c) => String(c._id) === id)!
                    return {
                        operation: randomUUID(),
                        memberId: char.memberId,
                        characterId: id,
                        name: char.sheet?.name?.trim() || "Personagem",
                        status: "pending" as const,
                    }
                }),
            } satisfies RecordCheck).save({ session })
            return { campaignId, check: String(row._id), members, repeated: false, expired }
        })
    const ask = () =>
        transact().catch((error) => {
            // Outra sala gravou a mesma operação primeiro: a segunda leitura encontra o pedido.
            if (error?.code === 11000) return transact()
            throw error
        })
    const { repeated, expired, ...change } = await measureCampaign("dice.check", ask, { skip: (value) => value.repeated })
    if (expired) await audit(actor, change.check, "ATUALIZAR", { campaignId: change.campaignId, operation, action: "expire", targets: expired })
    if (!repeated)
        await audit(actor, change.check, "CRIAR", {
            campaignId: change.campaignId,
            operation,
            kind: fields.kind,
            choice: fields.choice,
            encounter: fields.encounter,
            visibility: fields.visibility,
            targets: characters.length,
        })
    return change
}

export async function cancelCheck(scope: Scope, actor: Actor, input: unknown): Promise<CheckChange> {
    const { operation, check, target } = checkCancel.parse(input)
    const cancel = () => mongoose.connection.transaction(async (session) => {
        const campaignId = await master(scope, actor, session)
        const row = await CheckRequests.findOne({ campaignId, _id: check }).session(session)
        if (!row || (target && !row.targets.some((t) => t.operation === target))) throw missing()
        // Quem já respondeu mantém o resultado: vale a gravação que chegou primeiro.
        const open = row.targets.filter((t) => t.status === "pending" && (!target || t.operation === target))
        for (const t of open) Object.assign(t, { status: "cancelled", closedAt: new Date() })
        if (open.length) {
            row.revision++
            await row.save({ session })
        }
        return { campaignId, check, members: open.map((t) => t.memberId) }
    })
    const change = await measureCampaign("dice.check", cancel, { skip: (value) => !value.members.length })
    if (change.members.length)
        await audit(actor, check, "ATUALIZAR", { campaignId: change.campaignId, operation, action: "cancel", targets: change.members.length })
    return change
}

/**
 * Fecha a confirmação de um alvo do próprio jogador. Fica no servidor, por alvo: vale em todas as abas e aparelhos,
 * e a confirmação de um teste às cegas volta até ser fechada, por mais antigo que seja o pedido.
 */
export async function dismissCheck(scope: Scope, actor: Actor, input: unknown): Promise<CheckChange> {
    const { check, target } = checkDismiss.parse(input)
    const { campaign, member } = await requireCampaignMember(scope.id, actor.id)
    const campaignId = String(campaign._id),
        memberId = String(member._id)
    const mine = { operation: target, memberId, status: "done" as const }
    const { matchedCount } = await CheckRequests.updateOne(
        { campaignId, _id: check, targets: { $elemMatch: { ...mine, dismissedAt: null } } },
        { $set: { "targets.$.dismissedAt": new Date() } },
    )
    if (!matchedCount && !(await CheckRequests.exists({ campaignId, _id: check, targets: { $elemMatch: mine } }))) throw missing()
    return { campaignId, check, members: [memberId] }
}

type Target = RecordCheck["targets"][number]
/** Ficha de cada alvo pendente. Sem ela, o jogador saiu ou a ficha foi desativada ou trocou de responsável: ninguém mais pode responder. */
async function sheetsOf(campaignId: string, targets: Target[], session: ClientSession | null = null) {
    const open = targets.filter((t) => t.status === "pending")
    const members = await MemberModel.find({ campaignId, _id: { $in: open.map((t) => t.memberId) }, status: "joined" })
        .select("_id")
        .session(session)
        .lean()
    const chars = await Characters.find({ campaignId, _id: { $in: open.map((t) => t.characterId) }, active: true })
        .session(session)
        .lean()
    const joined = new Set(members.map((m) => String(m._id)))
    return (t: Target) => chars.find((c) => String(c._id) === t.characterId && c.memberId === t.memberId && joined.has(t.memberId))
}
/** Grava o cancelamento que a leitura já mostra: sem isso, alvos que ninguém pode responder ocupariam o limite de pedidos. */
async function expireOrphans(campaignId: string, session: ClientSession) {
    const rows = await CheckRequests.find({ campaignId, "targets.status": "pending" }).session(session)
    const sheetOf = await sheetsOf(campaignId, rows.flatMap((r) => r.targets), session)
    let expired = 0
    for (const row of rows) {
        const orphans = row.targets.filter((t) => t.status === "pending" && !sheetOf(t))
        if (!orphans.length) continue
        for (const t of orphans) Object.assign(t, { status: "cancelled", closedAt: new Date() })
        row.revision++
        await row.save({ session })
        expired += orphans.length
    }
    return expired
}

/** Fórmula da ficha atual somada às parcelas do pedido. */
function formulaOf(row: Pick<RecordCheck, "kind" | "choice" | "mode" | "modifierParts">, operation: string, characterId: string, source: Sheet) {
    const { kind, choice, mode } = row
    const base = compose({ operation, key: `character:${characterId}`, revision: 1, mode, roll: kind, choice }, source)
    if (!base) throw invalid()
    return { ...base, formula: intent.parse({ ...base.formula, modifierParts: [...base.formula.modifierParts, ...row.modifierParts] }) }
}

/** Resposta do jogador dentro da transação de `commitRoll`, que grava a rolagem e o alvo juntos. */
export async function resolveAnswer(campaignId: string, sceneId: string, memberId: string, input: Answer, session: ClientSession) {
    const row = await CheckRequests.findOne({ campaignId, _id: input.check }).session(session)
    const target = row?.targets.find((t) => t.operation === input.operation && t.memberId === memberId)
    if (!row || target?.status !== "pending") throw conflict()
    const { characterId } = target
    const char = await Characters.findOne({ campaignId, _id: characterId, memberId, active: true }).session(session).lean()
    if (!char) throw conflict()
    const { label, formula } = formulaOf(row, input.operation, characterId, char)
    // A ordem é relida aqui: a resposta não vale em outro encontro nem sobre um valor já informado.
    const combat = row.kind === "initiative" ? await roster(campaignId, sceneId, session) : undefined
    if (combat && !awaitsInitiative(combat.fight, row.encounter, characterId)) throw conflict()
    // A mesma regra da rolagem direta: o token pode ter sido ocultado depois do pedido.
    const combatant = combat && rollTarget(combat, memberId, false, `character:${characterId}`).token
    if (combat && !combatant) throw conflict()
    const placed = await Tokens.find({ campaignId, sceneId, "live.kind": "character", "live.characterId": characterId }).session(session).lean()
    const token = placed.map((t) => t.live as Token | null).find((t) => t && visible(t) && t.name?.trim())
    return {
        label,
        formula,
        initiative: !!combat,
        author: (combatant ?? token)?.name.trim() || char.sheet.name?.trim() || target.name,
        access: { visibility: row.visibility, ...(row.visibility === "private" ? { readers: [memberId] } : {}) },
        async apply(total: number, user: string) {
            Object.assign(target, { status: "done", closedAt: new Date() })
            row.revision++
            await row.save({ session })
            if (!combat) return
            // Depois de concluir o alvo: `saveFight` encerra os pedidos pendentes de quem já tem valor.
            if (!step(combat.fight, { action: "initiative", key: `character:${characterId}`, total }, combat.dex, "")) throw conflict()
            await saveFight(campaignId, combat.fight, user, session)
        },
    }
}

/** Carrega os pedidos uma vez e devolve a visão de cada leitor. */
export async function checkViews(campaignId: string, filter: QueryFilter<RecordCheck>, limit = MAX_OPEN) {
    const rows = await CheckRequests.find({ ...filter, campaignId })
        .sort({ createdAt: -1 })
        .limit(limit)
        .lean()
    const targets = rows.flatMap((r) => r.targets)
    const [sheetOf, rolls] = await Promise.all([
        sheetsOf(campaignId, targets),
        DiceRolls.find({ campaignId, operation: { $in: targets.filter((t) => t.status === "done").map((t) => t.operation) } }).lean(),
    ])
    const results = new Map(rolls.map((r) => [r.operation, r]))
    return (reader: RollReader): CheckView[] =>
        rows.flatMap((row) => {
            const { owner, memberId } = reader
            const mine = owner ? row.targets : row.targets.filter((t) => t.memberId === memberId)
            if (!mine.length) return []
            const dc = owner || row.showDc ? row.dc : undefined
            const views = mine.map((t) => {
                const char = t.status === "pending" ? sheetOf(t) : undefined
                const orphan = t.status === "pending" && !char
                const roll = results.get(t.operation)
                const result = roll && canReadRoll(roll, reader) ? publicRoll(roll) : undefined
                return {
                    operation: t.operation,
                    memberId: t.memberId,
                    ...(owner ? { characterId: t.characterId } : {}),
                    name: t.name,
                    status: orphan ? ("cancelled" as const) : t.status,
                    ...(result ? { result } : {}),
                    ...(result && dc != null ? { success: result.result.total >= dc } : {}),
                    ...(!owner && t.dismissedAt ? { dismissed: true } : {}),
                    ...(!owner && char ? { parts: preview(row, t, char) } : {}),
                }
            })
            return [
                {
                    id: String(row._id),
                    // A revisão do pedido contaria ao jogador que outras pessoas responderam: ele recebe só a do próprio alvo.
                    revision: owner ? row.revision : 1 + mine.filter((t) => t.status !== "pending").length + mine.filter((t) => t.dismissedAt).length,
                    createdAt: row.createdAt.toISOString(),
                    kind: row.kind,
                    choice: row.choice,
                    mode: row.mode,
                    modifierParts: row.modifierParts,
                    visibility: row.visibility,
                    ...(row.reason ? { reason: row.reason } : {}),
                    ...(dc != null ? { dc } : {}),
                    ...(owner && dc != null ? { dcShown: row.showDc } : {}),
                    targets: views,
                },
            ]
        })
}
function preview(row: RecordCheck, { operation, characterId }: { operation: string; characterId: string }, char: Sheet) {
    try {
        return formulaOf(row, operation, characterId, char).formula.modifierParts
    } catch {
        return
    }
}

async function reader(id: string) {
    const actor = await requirePermissionActor("campaigns.play")
    const { campaign, member } = await requireCampaignMember(id, actor.id)
    return {
        campaignId: String(campaign._id),
        memberId: String(member._id),
        owner: campaign.ownerId === actor.id && member.role === "owner",
    }
}
/**
 * Pedidos em aberto e os mais recentes, para a entrada na mesa e a reconexão. `known` traz os que a tela ainda mostra em aberto:
 * o desfecho deles volta mesmo fora dos recentes. O teste às cegas respondido volta até o jogador fechar a confirmação, sem limite:
 * ele não aparece no histórico de quem rolou.
 */
export const checksRoute = withRoute<{ id: string }>(async ({ params, req }) => {
    const known = knownChecks.safeParse(new URL(req.url).searchParams.get("known") ?? undefined)
    if (!known.success) throw invalid()
    const who = await reader(params.id)
    const { campaignId, memberId, owner } = who
    const mine = owner ? {} : { "targets.memberId": memberId }
    const blind = { targets: { $elemMatch: { memberId, status: "done" as const, dismissedAt: null } } }
    const [open, recent, followed, unseen] = await Promise.all([
        checkViews(campaignId, { targets: { $elemMatch: { status: "pending", ...(owner ? {} : { memberId }) } } }),
        checkViews(campaignId, mine, RECENT),
        checkViews(campaignId, { ...mine, _id: { $in: known.data } }, MAX_KNOWN),
        owner ? () => [] : checkViews(campaignId, { ...blind, visibility: "secret" }, 0),
    ])
    const current = await reader(params.id)
    if (current.memberId !== memberId || current.owner !== owner) throw missing()
    const items = new Map([...unseen(who), ...followed(who), ...recent(who), ...open(who)].map((c) => [c.id, c]))
    return ok({ items: [...items.values()] }, { headers: privateHeaders })
})
