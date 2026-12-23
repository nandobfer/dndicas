import { z } from "zod"
import { UserNpcModel } from "@/features/monsters/models/user-npc"
import { MonsterModel } from "@/features/monsters/models/monster"
import { createMonsterSchema, instanceChangesSchema } from "@/features/monsters/api/validation"
import { getMonsterHitPointAverage } from "@/features/monsters/utils/monster-calculations"
import { parseHpDiceFormula, parseStaticHpValue } from "@/features/dice-roller/utils/hp-dice"
import { rollDice } from "@/features/dice-roller/server/dice-engine"
import { HpPreviews, Npcs } from "../models/preparation"
import { MemberModel } from "../models"
import { type Context, type Result, checkVersion, operation, objectId, invalid, forbidden, conflict, sourceKey } from "./preparation"
import { missing } from "./access"
import { adjust } from "../combat/rules"
import { lifeOf, recordHp } from "./combat-facts"
import type { HpSource } from "../models/combat-facts"
import { followSheet, linkRecord } from "./world/links"

const life = z.number().int().min(0).max(1000000)
const hp = z.strictObject({
    delta: z.number().int().min(-1000000).max(1000000).optional(),
    hpTemp: life.optional(),
    hpMax: life.min(1).optional(),
})
const create = z.strictObject({
    operation,
    sourceKind: z.enum(["monster", "userNpc", "custom"]),
    sourceId: objectId.optional(),
    statBlock: createMonsterSchema.optional(),
    method: z.enum(["manual", "roll", "average"]),
    preview: z.literal(true).optional(),
    skipPortrait: z.literal(true).optional(),
    /** Registro do mundo que passa a ter esta ficha. */
    entryId: objectId.optional(),
    rollId: objectId.optional(),
    value: life.optional(),
    hpTemp: life.optional(),
})
const notes = z.string().max(20000)
const control = z.strictObject({
    memberId: objectId.nullable(),
    permissions: z.strictObject({ read: z.boolean(), edit: z.boolean(), move: z.boolean() }),
})
type Npc = InstanceType<typeof Npcs>
export function npcAccess(ctx: Pick<Context, "owner" | "memberId" | "editable">, doc: Pick<Npc, "controllerMemberId" | "permissions">) {
    const delegated = ctx.memberId === doc.controllerMemberId,
        read = ctx.owner || !!(delegated && doc.permissions?.read)
    return {
        read,
        edit: ctx.editable && read && (ctx.owner || !!doc.permissions?.edit),
        move: ctx.editable && (ctx.owner || !!(delegated && doc.permissions?.move)),
    }
}
function dto(doc: Npc, ctx: Context) {
    const { hpCurrent, hpMax, hpTemp, instanceNumber, revision } = doc
    const id = String(doc._id)
    return {
        id,
        hpCurrent,
        hpMax,
        hpTemp,
        instanceNumber,
        revision,
        sourceKind: doc.sourceKind === "monster" ? "monster" : "userNpc",
        source: { ...doc.statBlock, _id: id },
        access: npcAccess(ctx, doc),
        ...(ctx.owner
            ? {
                  masterNotes: doc.masterNotes ?? "",
                  controllerMemberId: doc.controllerMemberId ?? null,
                  permissions: doc.permissions,
                  roll: doc.roll,
              }
            : {}),
    }
}
export function initialLife(
    block: Pick<z.infer<typeof createMonsterSchema>, "attributes" | "hitPointsFormula">,
    input: Pick<z.infer<typeof create>, "method" | "value">,
) {
    const formula = block.hitPointsFormula
    if (input.method === "manual") return { value: life.min(1).parse(input.value) }
    if (input.method === "average") return { value: life.parse(parseStaticHpValue(formula) ?? getMonsterHitPointAverage(formula)) }
    const dice = parseHpDiceFormula(formula)
    if (!dice) throw invalid()
    const count = dice.terms.reduce((sum, t) => sum + t.quantity, 0)
    if (count > 1000) throw invalid()
    const roll = rollDice({
        ...dice,
        modifier: dice.modifier || Math.floor((block.attributes.constitution - 10) / 2) * count,
        mode: "normal",
    })
    return { value: life.parse(Math.max(0, roll.total)), roll }
}
async function add(ctx: Context): Promise<Result> {
    if (!ctx.owner) throw forbidden()
    const input = create.parse(ctx.body),
        { sourceKind, sourceId } = input
    const filter = { campaignId: ctx.id, createdBy: ctx.userId, operation: input.operation }
    const existing = await Npcs.findOne(filter).session(ctx.session)
    if (existing) {
        if (!existing.active || existing.sourceKind !== sourceKind || existing.sourceId !== sourceId) throw conflict()
        return { data: dto(existing, ctx), revision: existing.revision }
    }
    if (sourceKind === "custom" ? !input.statBlock || sourceId : !sourceId || input.statBlock) throw invalid()
    // Projete apenas campos públicos do bloco, sem identificadores, dono ou metadados da origem.
    const fields = [...Object.keys(createMonsterSchema.shape), "-_id"]
    const source =
        sourceKind === "custom"
            ? null
            : sourceKind === "monster"
              ? await MonsterModel.findOne({ _id: sourceId, status: "active" }).select(fields).session(ctx.session)
              : await UserNpcModel.findOne({ _id: sourceId, userId: ctx.userId, status: "active" }).select(fields).session(ctx.session)
    // O formulário já validou o bloco custom. Origens persistidas seguem o modelo do catálogo,
    // que também aceita descrições curtas e expressões de dano do seed.
    const statBlock = input.statBlock ?? source?.toObject({ virtuals: false, flattenMaps: true, flattenObjectIds: true, versionKey: false })
    if (!statBlock) throw missing()
    if (sourceKind === "custom" || input.skipPortrait) statBlock.image = ""
    const binding = {
        ...filter,
        sourceKind,
        sourceId,
        formula: statBlock.hitPointsFormula,
        constitution: statBlock.attributes.constitution,
    }
    if (input.preview) {
        if (input.method !== "roll" || input.rollId) throw invalid()
        const { roll } = initialLife(statBlock, input)
        const preview = new HpPreviews({ ...binding, roll, expiresAt: new Date(Date.now() + 30 * 60_000) })
        await preview.save({ session: ctx.session })
        return { preview: true, data: { roll, rollId: String(preview._id) } }
    }
    if (ctx.preflight) return { data: null, sourceImage: statBlock.image }
    if (sourceKey(statBlock.image, "npcs") !== ctx.originalKey) throw conflict()
    const preview =
        input.rollId && input.method === "roll"
            ? await HpPreviews.findOneAndDelete({ ...binding, _id: input.rollId, expiresAt: { $gt: new Date() } }).session(ctx.session)
            : null
    if (input.rollId && !preview) throw conflict()
    const { value, roll } = preview
        ? { value: life.parse(Math.max(0, preview.roll.total)), roll: preview.roll }
        : initialLife(statBlock, input)
    const instanceNumber = 1 + (await Npcs.countDocuments({ campaignId: ctx.id, sourceKind, sourceId }).session(ctx.session))
    const doc = new Npcs({
        ...filter,
        updatedBy: ctx.userId,
        sourceKind,
        sourceId,
        instanceNumber,
        statBlock,
        hpMax: value,
        hpCurrent: value,
        hpTemp: input.hpTemp,
        roll,
    })
    if (ctx.portraitKey) {
        doc.portraitKey = ctx.portraitKey
        doc.statBlock.image = `/api/campaigns/${ctx.id}/npcs/${doc._id}/portrait?v=1`
    }
    await doc.save({ session: ctx.session })
    const linked = input.entryId ? await linkRecord({ campaignId: ctx.id, userId: ctx.userId }, input.entryId, { kind: "npc", id: String(doc._id) }, null, ctx.session) : null
    return {
        data: dto(doc, ctx),
        records: linked ? { changes: [linked], action: "vincular" } : undefined,
        effect: { id: String(doc._id), members: [], revision: doc.revision, after: { sourceKind, sourceId, instanceNumber, hpMax: value } },
    }
}
export async function npcs(ctx: Context): Promise<Result> {
    const {
        id: campaignId,
        resource,
        action,
        req: { method },
        session,
        owner,
    } = ctx
    const filter = { campaignId, active: true, ...(owner ? {} : { controllerMemberId: ctx.memberId, "permissions.read": true }) }
    if (!resource) {
        if (method === "POST") return add(ctx)
        if (ctx.write) throw invalid()
        const docs = await Npcs.find(filter)
            .select(owner ? "-roll" : "-masterNotes -roll")
            .session(session)
        return { data: docs.map((doc) => dto(doc, ctx)) }
    }
    if (ctx.row) throw missing()
    const doc = await Npcs.findOne({ ...filter, _id: resource }).session(session)
    if (!doc) throw missing()
    const access = npcAccess(ctx, doc)
    if (!access.read) throw missing()
    if (!ctx.write) {
        if (action === "portrait") return { data: null, key: doc.portraitKey }
        if (action) throw missing()
        return { data: dto(doc, ctx), revision: doc.revision }
    }
    if (!access.edit || (!owner && (action === "control" || (!action && method === "DELETE")))) throw forbidden()
    const summary = () => ({
        active: doc.active,
        hp: doc.hpCurrent,
        max: doc.hpMax,
        temp: doc.hpTemp,
        controller: doc.controllerMemberId,
        permissions: doc.toObject().permissions,
    })
    const before = summary(),
        lifeBefore = lifeOf(doc),
        face = () => ({ name: String(doc.statBlock.name ?? ""), portraitKey: doc.portraitKey }),
        faceBefore = face()
    let previous: string | null | undefined
    let source: HpSource = "set"
    if (action === "hp" && method === "PATCH") {
        const change = hp.parse(ctx.body)
        if (change.hpTemp === undefined && change.hpMax === undefined && change.delta) source = change.delta < 0 ? "damage" : "heal"
        doc.hpMax = change.hpMax ?? doc.hpMax
        // PATCH composto legado define simultaneamente os dois saldos de PV.
        if (change.hpTemp !== undefined) doc.hpCurrent = Math.max(0, Math.min(doc.hpMax, doc.hpCurrent + (change.delta ?? 0)))
        else adjust(doc, change.delta ?? 0)
        doc.hpTemp = change.hpTemp ?? doc.hpTemp
    } else {
        checkVersion(ctx, doc.revision)
        if (action === "control" && method === "PUT") {
            const { memberId, permissions } = control.parse(ctx.body)
            if (permissions.edit && !permissions.read) throw invalid()
            if (memberId && !(await MemberModel.exists({ _id: memberId, campaignId, status: "joined", role: "player" }).session(session)))
                throw missing()
            doc.controllerMemberId = memberId
            doc.set("permissions", memberId ? permissions : undefined)
        } else if (action === "portrait" && ["DELETE", "POST"].includes(method)) {
            if (ctx.preflight) return { data: null }
            previous = doc.portraitKey
            const choice=ctx.body as import('../media/schema').Selection|null
            doc.portraitAsset=choice?.assetId;doc.portraitFrame=choice?.framing
            doc.portraitKey = ctx.portraitKey
            doc.statBlock = {
                ...doc.statBlock,
                image: ctx.portraitKey ? `/api/campaigns/${campaignId}/npcs/${resource}/portrait?v=${doc.revision + 1}` : "",
            }
        } else if (!action && method === "DELETE") {
            previous = doc.portraitKey
            doc.portraitKey = undefined
            doc.portraitAsset=undefined;doc.portraitFrame=undefined
            doc.active = false
            doc.controllerMemberId = null
            doc.set("permissions", undefined)
        } else if (!action && method === "PATCH") {
            const patch = z
                .strictObject({ statBlock: instanceChangesSchema(doc.statBlock).optional(), masterNotes: notes.optional() })
                .parse(ctx.body)
            if (patch.masterNotes !== undefined) {
                if (!owner) throw forbidden()
                doc.masterNotes = patch.masterNotes
            }
            if (patch.statBlock) {
                const next = { ...doc.statBlock }
                for (const [key, value] of Object.entries(patch.statBlock)) {
                    if (key === "image") continue
                    if (value === null) delete next[key]
                    else next[key] = value
                }
                doc.statBlock = next
            }
        } else throw invalid()
    }
    doc.updatedBy = ctx.userId
    doc.revision++
    await doc.save({ session })
    await recordHp(campaignId, { key: `npc:${resource}`, name: String(doc.statBlock.name ?? "") }, source, lifeBefore, lifeOf(doc), session)
    // A ficha que saiu da mesa não mexe no que os jogadores já leem.
    const followed = doc.active ? await followSheet({ campaignId, userId: ctx.userId, owner: ctx.owner }, { kind: "npc", id: resource }, faceBefore, face(), session) : []
    return {
        records: { changes: followed, action: "acompanhar" },
        data: doc.active ? dto(doc, ctx) : { success: true },
        effect: {
            id: resource,
            revision: doc.revision,
            members:
                action === "control" ? [before.controller, doc.controllerMemberId] : before.permissions?.read ? [before.controller] : [],
            before,
            after: { ...summary(), fields: ctx.body && typeof ctx.body === "object" ? Object.keys(ctx.body) : [] },
            previous,
            event: action === "control" ? "control" : undefined,
        },
    }
}
