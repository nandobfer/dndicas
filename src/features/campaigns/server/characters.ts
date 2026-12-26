import { Types } from "mongoose"
import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { Characters } from "../models/preparation"
import { lifeOf, recordHp } from "./combat-facts"
import { followSheet } from "./world/links"
import { missing } from "./access"
import { briefFor, copyBrief, editBrief } from "./pregen-brief"
import type { CharacterOption } from "../character-options"
import { claimSlot, claimable, freeSlot, portraitSource, pregenRows, requireSwap, shelve } from "./pregens"
import { type Context, type Result, checkVersion, invalid, objectId, operation, conflict, sourceKey } from "./preparation"
import { endReadiness } from "./readiness"
import { SUMMARY_FIELDS, changedFields, copyRows, editSheet, freshSheet, personalRows, sheetCreation, sheetDto, sheetOrigin, sheetSummary, type SheetDoc } from "./sheet-aggregate"

type Character = InstanceType<typeof Characters>
const create = z.union([
    ...sheetCreation.options,
    /** Escolha de um personagem preparado. `replaces`: a cópia que o jogador devolve na troca. */
    z.strictObject({ operation, pregenId: objectId, replaces: objectId.optional() }),
])
const REFUSED: Record<Exclude<CharacterOption, "swap">, string> = {
    create: "O mestre não permite criar personagens nesta campanha.",
    link: "O mestre não permite vincular fichas próprias nesta campanha.",
    pregens: "O mestre não oferece personagens preparados nesta campanha.",
}
function requireOption(ctx: Context, option: keyof typeof REFUSED) {
    if (!ctx.owner && !ctx.options[option]) throw new DomainError(403, REFUSED[option], "OPTION_DISABLED")
}
const portraitUrl = (campaignId: string, id: unknown, version: number) => `/api/campaigns/${campaignId}/characters/${id}/portrait?v=${version}`
export function characterAccess(owner: boolean, memberId: string, responsible: string) {
    return owner || memberId === responsible
}
function dto(doc: Character, ctx: Context) {
    return { ...sheetDto(doc as SheetDoc), memberId: doc.memberId, pregenId: doc.pregenId ?? null, brief: briefFor(doc.brief, "holder"), canEdit: ctx.editable, canMove: ctx.editable }
}
async function createCharacter(ctx: Context): Promise<Result> {
    const input = create.parse(ctx.body),
        filter = { campaignId: ctx.id, memberId: ctx.memberId }
    const sourceSheetId = "sourceSheetId" in input ? input.sourceSheetId : undefined,
        pregenId = "pregenId" in input ? input.pregenId : undefined
    // Um pedido já atendido só devolve a ficha que criou ou reabriu. Se ela saiu da mesa depois, repetir não a traz de volta.
    const existing = await Characters.findOne({ ...filter, $or: [{ operation: input.operation }, { reopenedBy: input.operation }] }).session(ctx.session)
    if (existing) {
        if (existing.sourceSheetId !== sourceSheetId || existing.pregenId !== pregenId) throw conflict()
        if (!existing.active) {
            ctx.repeating()
            throw pregenId ? new DomainError(409, "A sua escolha valeu, mas a vaga foi liberada depois. Confira a lista e escolha de novo.", "PREGEN_CHANGED") : conflict()
        }
        return { data: dto(existing, ctx), revision: existing.revision }
    }
    requireOption(ctx, pregenId ? "pregens" : sourceSheetId ? "link" : "create")
    let doc = sourceSheetId || pregenId ? await Characters.findOne({ ...filter, ...(pregenId ? { pregenId } : { sourceSheetId }) }).session(ctx.session) : null
    if (doc?.active && !("replaces" in input && input.replaces)) return { data: dto(doc, ctx), revision: doc.revision }
    const claim = "pregenId" in input ? await claimable(ctx, input.pregenId, input.replaces) : null
    if (doc) {
        if (ctx.preflight) return { data: null }
        doc.active = true
        doc.reopenedBy.push(input.operation)
        doc.revision++
    } else {
        const _id = new Types.ObjectId()
        const original = "pregenId" in input ? claim!.pregen.sheet : await sheetOrigin(ctx, input)
        const sourceImage = sourceSheetId ? original.photo : null,
            pregenImage = claim ? (claim.pregen.portraitKey ?? portraitSource(original.photo)) : undefined
        if (ctx.preflight) return { data: null, sourceImage, sourceKey: pregenImage }
        if ((pregenImage ?? sourceKey(sourceImage)) !== ctx.originalKey)
            throw claim ? new DomainError(409, "O mestre acabou de mudar este personagem. Confira a ficha e escolha de novo.", "PREGEN_CHANGED") : conflict()
        doc = new Characters({
            ...filter,
            _id,
            createdBy: ctx.userId,
            operation: input.operation,
            sourceSheetId,
            pregenId,
            portraitKey: ctx.portraitKey,
            brief: claim ? copyBrief(claim.pregen.brief) : undefined,
            sheet: freshSheet(original, {
                _id,
                slug: `campanha-${_id}`,
                userId: ctx.userId,
                photo: ctx.portraitKey ? portraitUrl(ctx.id, _id, 1) : sourceImage,
            }),
        })
        if (claim) copyRows(doc as SheetDoc, pregenRows(claim.pregen))
        else if (sourceSheetId) copyRows(doc as SheetDoc, await personalRows(sourceSheetId, ctx.session))
    }
    doc.updatedBy = ctx.userId
    const id = String(doc._id),
        left = claim?.current
    let unready = false
    if (left) {
        // Na troca, o atual só sai se o novo entrar: a transação é uma só.
        await shelve(left, ctx.userId, ctx.session)
        left.revision++
        await left.save({ session: ctx.session })
        unready = await endReadiness(ctx.memberId, ctx.session)
    }
    if (pregenId) await claimSlot(ctx, pregenId, id)
    await doc.save({ session: ctx.session })
    return {
        data: dto(doc, ctx),
        effect: {
            id,
            members: [ctx.memberId],
            revision: doc.revision,
            after: { sourceSheetId, pregenId, active: true },
            ...(pregenId ? { pregens: "all" as const } : {}),
            unready,
            ...(left ? { left: { id: String(left._id), revision: left.revision, pregenId: left.pregenId } } : {}),
        },
    }
}

export async function characters(ctx: Context): Promise<Result> {
    const {
        id: campaignId,
        memberId,
        resource,
        action,
        req: { method },
        session,
        row,
    } = ctx
    const filter = { campaignId, active: true, ...(ctx.owner ? {} : { memberId }) }
    if (!resource) {
        if (method === "POST") return createCharacter(ctx)
        if (ctx.write) throw invalid()
        const docs = await Characters.find(filter).select(`memberId pregenId ${SUMMARY_FIELDS}`).session(session).lean()
        return { data: docs.map((d) => ({ ...sheetSummary(d), memberId: d.memberId, pregenId: d.pregenId ?? null })) }
    }
    const doc = await Characters.findOne({ ...filter, _id: resource }).session(session)
    if (!doc || !characterAccess(ctx.owner, memberId, doc.memberId)) throw missing()
    if (ctx.write) checkVersion(ctx, doc.revision)
    if (action === "portrait" && !row) {
        if (!ctx.write) return { data: null, key: doc.portraitKey }
        if (ctx.preflight) return { data: null }
    }
    const summary = () => ({
        level: doc.sheet.level,
        experience: doc.sheet.experience,
        hp: doc.sheet.hpCurrent,
        active: doc.active,
        revision: doc.revision,
    })
    const before = summary(),
        lifeBefore = lifeOf(doc.sheet),
        face = () => ({ name: doc.sheet.name ?? "", portraitKey: doc.portraitKey }),
        faceBefore = face()
    const unlink = method === "DELETE" && !action
    let unready = false
    if (unlink) {
        if (doc.pregenId) {
            ctx.releasing()
            requireSwap(ctx)
            await freeSlot(doc, session)
        }
        doc.active = false
        doc.portraitAsset = undefined
        unready = await endReadiness(doc.memberId, session)
    }
    const { data, source, recordId, previous } = unlink
        ? { data: { success: true }, source: "set" as const, recordId: row, previous: undefined }
        : action === "brief" && !row && ctx.write
          ? editBrief(doc as SheetDoc, ctx, false)
          : await editSheet(doc as SheetDoc, ctx, (version) => portraitUrl(campaignId, resource, version))
    if (!ctx.write) return { data: data ?? dto(doc, ctx), revision: doc.revision }
    doc.revision++
    doc.updatedBy = ctx.userId
    const fields = changedFields(doc as SheetDoc)
    await doc.save({ session })
    await recordHp(campaignId, { key: `character:${resource}`, name: doc.sheet.name ?? "", member: doc.memberId }, source, lifeBefore, lifeOf(doc.sheet), session)
    // A ficha que saiu da mesa não mexe no que os jogadores já leem.
    const followed = doc.active ? await followSheet({ campaignId, userId: ctx.userId, owner: ctx.owner }, { kind: "character", id: resource }, faceBefore, face(), session) : []
    return {
        records: { changes: followed, action: "acompanhar" },
        data: data ?? dto(doc, ctx),
        effect: {
            id: resource,
            members: [doc.memberId],
            revision: doc.revision,
            previous,
            before,
            after: { ...summary(), fields, recordId, ...(unlink && doc.pregenId ? { pregenId: doc.pregenId } : {}) },
            unready,
            ...(unlink && doc.pregenId ? { pregens: "all" as const, released: true } : {}),
        },
    }
}
