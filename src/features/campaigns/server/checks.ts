import mongoose, { type ClientSession, type QueryFilter } from "mongoose"
import { createHash, randomUUID } from "node:crypto"
import { requirePermissionActor } from "@/features/auth/server/actor"
import { recordAudit } from "@/lib/db"
import { DomainError, withRoute } from "@/lib/api/route"
import { ok } from "@/lib/api/responses"
import { checkCancel, checkOpen, type CheckView } from "../checks/schema"
import { compose } from "../combat/rolls"
import { intent, type Answer } from "../dice/schema"
import { MemberModel } from "../models"
import { CheckRequests, type RecordCheck } from "../models/check-requests"
import { DiceRolls } from "../models/dice-rolls"
import { Characters } from "../models/preparation"
import { Tokens } from "../models/tokens"
import { visible } from "../tokens/permissions"
import type { Token } from "../tokens/schema"
import { missing, requireActiveCampaign, requireCampaignMember } from "./access"
import { canReadRoll, type RollReader } from "./dice-access"
import { publicRoll } from "./dice-dto"
import { forbidden, invalid } from "./preparation"
import { privateHeaders } from "./table"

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
    requireActiveCampaign(campaign.status)
    if (campaign.ownerId !== actor.id || member.role !== "owner") throw forbidden()
    if (
        campaign.accessVersion !== scope.accessVersion ||
        campaign.table?.version !== scope.version ||
        campaign.table.activeScene?.sceneId !== scope.sceneId
    )
        throw conflict()
    return String(campaign._id)
}
/** A auditoria não registra a dificuldade, nem que ela existe. */
function audit(actor: Actor, check: string, acao: "CRIAR" | "ATUALIZAR", depois: Record<string, unknown>) {
    return recordAudit({ userId: actor.id, entidade: "TesteCampanha", entidadeId: check, acao, depois: { ...depois, realUserId: actor.realUserId } })
}

export async function openCheck(scope: Scope, actor: Actor, input: unknown): Promise<CheckChange> {
    const parsed = checkOpen.parse(input)
    const { operation, characters, ...fields } = parsed
    const signature = createHash("sha256")
        .update(JSON.stringify([actor.id, parsed]))
        .digest("hex")
    const transact = () =>
        mongoose.connection.transaction(async (session) => {
            const campaignId = await master(scope, actor, session)
            const old = await CheckRequests.findOne({ campaignId, operation }).session(session).lean()
            if (old) {
                if (old.signature !== signature) throw conflict()
                return { campaignId, check: String(old._id), members: old.targets.map((t) => t.memberId), repeated: true }
            }
            const chars = await Characters.find({ campaignId, _id: { $in: characters }, active: true })
                .select("memberId sheet.name")
                .session(session)
                .lean()
            const members = [...new Set(chars.map((c) => c.memberId))]
            const joined = await MemberModel.countDocuments({ campaignId, _id: { $in: members }, status: "joined", role: "player" }).session(session)
            if (chars.length !== characters.length || joined !== members.length) throw invalid()
            if ((await CheckRequests.countDocuments({ campaignId, "targets.status": "pending" }).session(session)) >= MAX_OPEN)
                throw new DomainError(409, "Há testes demais em aberto. Cancele os que não serão respondidos.")
            const row = await new CheckRequests({
                ...fields,
                showDc: fields.dc !== undefined && !!fields.showDc,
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
            return { campaignId, check: String(row._id), members, repeated: false }
        })
    const { repeated, ...change } = await transact().catch((error) => {
        // Outra sala gravou a mesma operação primeiro: a segunda leitura encontra o pedido.
        if (error?.code === 11000) return transact()
        throw error
    })
    if (!repeated)
        await audit(actor, change.check, "CRIAR", {
            campaignId: change.campaignId,
            operation,
            kind: fields.kind,
            choice: fields.choice,
            visibility: fields.visibility,
            targets: characters.length,
        })
    return change
}

export async function cancelCheck(scope: Scope, actor: Actor, input: unknown): Promise<CheckChange> {
    const { operation, check, target } = checkCancel.parse(input)
    const change = await mongoose.connection.transaction(async (session) => {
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
    if (change.members.length)
        await audit(actor, check, "ATUALIZAR", { campaignId: change.campaignId, operation, action: "cancel", targets: change.members.length })
    return change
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
    const placed = await Tokens.find({ campaignId, sceneId, "live.kind": "character", "live.characterId": characterId }).session(session).lean()
    const token = placed.map((t) => t.live as Token | null).find((t) => t && visible(t) && t.name?.trim())
    return {
        label,
        formula,
        author: token?.name.trim() || char.sheet.name?.trim() || target.name,
        access: { visibility: row.visibility, ...(row.visibility === "private" ? { readers: [memberId] } : {}) },
        async apply() {
            Object.assign(target, { status: "done", closedAt: new Date() })
            row.revision++
            await row.save({ session })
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
    const open = targets.filter((t) => t.status === "pending")
    const [members, chars, rolls] = await Promise.all([
        MemberModel.find({ campaignId, _id: { $in: open.map((t) => t.memberId) }, status: "joined" })
            .select("_id")
            .lean(),
        Characters.find({ campaignId, _id: { $in: open.map((t) => t.characterId) }, active: true }).lean(),
        DiceRolls.find({ campaignId, operation: { $in: targets.filter((t) => t.status === "done").map((t) => t.operation) } }).lean(),
    ])
    const joined = new Set(members.map((m) => String(m._id)))
    const sheets = new Map(chars.map((c) => [String(c._id), c]))
    const results = new Map(rolls.map((r) => [r.operation, r]))
    return (reader: RollReader): CheckView[] =>
        rows.flatMap((row) => {
            const { owner, memberId } = reader
            const mine = owner ? row.targets : row.targets.filter((t) => t.memberId === memberId)
            if (!mine.length) return []
            const dc = owner || row.showDc ? row.dc : undefined
            const views = mine.map((t) => {
                const char = sheets.get(t.characterId)
                // O jogador saiu, a ficha foi desativada ou trocou de responsável: ninguém mais pode responder.
                const orphan = t.status === "pending" && (!joined.has(t.memberId) || char?.memberId !== t.memberId)
                const roll = results.get(t.operation)
                const result = roll && canReadRoll(roll, reader) ? publicRoll(roll) : undefined
                return {
                    operation: t.operation,
                    memberId: t.memberId,
                    name: t.name,
                    status: orphan ? ("cancelled" as const) : t.status,
                    ...(result ? { result } : {}),
                    ...(result && dc != null ? { success: result.result.total >= dc } : {}),
                    ...(!owner && !orphan && t.status === "pending" && char ? { parts: preview(row, t, char) } : {}),
                }
            })
            return [
                {
                    id: String(row._id),
                    // A revisão do pedido contaria ao jogador que outras pessoas responderam: ele recebe só a do próprio alvo.
                    revision: owner ? row.revision : 1 + mine.filter((t) => t.status !== "pending").length,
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
/** Pedidos em aberto e os mais recentes, para a entrada na mesa e a reconexão. */
export const checksRoute = withRoute<{ id: string }>(async ({ params }) => {
    const who = await reader(params.id)
    const { campaignId, memberId, owner } = who
    const [open, recent] = await Promise.all([
        checkViews(campaignId, { targets: { $elemMatch: { status: "pending", ...(owner ? {} : { memberId }) } } }),
        checkViews(campaignId, owner ? {} : { "targets.memberId": memberId }, RECENT),
    ])
    const current = await reader(params.id)
    if (current.memberId !== memberId || current.owner !== owner) throw missing()
    const items = new Map([...recent(who), ...open(who)].map((c) => [c.id, c]))
    return ok({ items: [...items.values()] }, { headers: privateHeaders })
})
