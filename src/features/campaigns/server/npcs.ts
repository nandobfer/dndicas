import { z } from "zod"
import { createMonsterSchema, instanceChangesSchema } from "@/features/monsters/api/validation"
import { HpPreviews, Npcs } from "../models/preparation"
import { MemberModel } from "../models"
import { type Context, type Result, checkVersion, operation, objectId, invalid, forbidden, conflict, sourceKey } from "./preparation"
import { missing } from "./access"
import { adjust } from "../combat/rules"
import { lifeOf, recordHp } from "./combat-facts"
import type { HpSource } from "../models/combat-facts"
import { renameRecords } from "./world/links"
import { createNpc, initialLife, life, setPortrait, sourceBlock } from "./npc-create"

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
    // O formulário já validou o bloco custom. Origens persistidas seguem o modelo do catálogo,
    // que também aceita descrições curtas e expressões de dano do seed.
    const statBlock = input.statBlock ?? (sourceKind === "custom" ? null : await sourceBlock(sourceKind, sourceId!, ctx.userId, ctx.session))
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
    const doc = await createNpc(
        { ...filter, userId: ctx.userId, sourceKind, sourceId, statBlock, hp: value, hpTemp: input.hpTemp, roll, portraitKey: ctx.portraitKey, entryId: input.entryId },
        ctx.session,
    )
    return {
        data: dto(doc, ctx),
        records: input.entryId ? { ids: [input.entryId], action: "vincular" } : undefined,
        effect: { id: String(doc._id), members: [], revision: doc.revision, after: { sourceKind, sourceId, instanceNumber: doc.instanceNumber, hpMax: value } },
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
        nameBefore = String(doc.statBlock.name ?? "")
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
            const choice = ctx.body as import("../media/schema").Selection | null
            previous = setPortrait(doc, { key: ctx.portraitKey, asset: choice?.assetId, frame: choice?.framing })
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
    const renamed = await renameRecords({ campaignId, userId: ctx.userId }, { kind: "npc", id: resource }, nameBefore, String(doc.statBlock.name ?? ""), session)
    return {
        records: { ids: renamed, action: "renomear" },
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
