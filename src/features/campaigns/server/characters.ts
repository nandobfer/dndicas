import { Types } from "mongoose"
import { z } from "zod"
import * as schemas from "@/features/character-sheets/types/character-sheet.types"
import { CharacterSheet } from "@/features/character-sheets/models/character-sheet"
import { Characters } from "../models/preparation"
import { lifeOf, recordHp } from "./combat-facts"
import { followSheet } from "./world/links"
import { missing } from "./access"
import { type Context, type Result, checkVersion, invalid, objectId, operation, conflict, sourceKey } from "./preparation"
import { SUMMARY_FIELDS, changedFields, copyRows, editSheet, freshSheet, personalRows, sheetDto, sheetSummary, type SheetDoc } from "./sheet-aggregate"

type Character = InstanceType<typeof Characters>
const create = z.union([
    z.strictObject({ operation, sourceSheetId: objectId }),
    schemas.CreateAssistedSheetSchema.extend({ operation }).strict(),
])
const portraitUrl = (campaignId: string, id: unknown, version: number) => `/api/campaigns/${campaignId}/characters/${id}/portrait?v=${version}`
export function characterAccess(owner: boolean, memberId: string, responsible: string) {
    return owner || memberId === responsible
}
function dto(doc: Character, ctx: Context) {
    return { ...sheetDto(doc as SheetDoc), memberId: doc.memberId, canEdit: ctx.editable, canMove: ctx.editable }
}
async function createCharacter(ctx: Context): Promise<Result> {
    const input = create.parse(ctx.body),
        filter = { campaignId: ctx.id, memberId: ctx.memberId }
    const sourceSheetId = "sourceSheetId" in input ? input.sourceSheetId : undefined
    const existing = await Characters.findOne({ ...filter, operation: input.operation }).session(ctx.session)
    if (existing && (!existing.active || existing.sourceSheetId !== sourceSheetId)) throw conflict()
    let doc = existing ?? (sourceSheetId ? await Characters.findOne({ ...filter, sourceSheetId }).session(ctx.session) : null)
    if (doc?.active) return { data: dto(doc, ctx), revision: doc.revision }
    if (doc) {
        if (ctx.preflight) return { data: null }
        doc.active = true
        doc.revision++
    } else {
        const _id = new Types.ObjectId()
        const original =
            "sheet" in input
                ? input.sheet
                : await CharacterSheet.findOne({ _id: input.sourceSheetId, userId: ctx.userId }).session(ctx.session).lean()
        if (!original) throw missing()
        if (ctx.preflight) return { data: null, sourceImage: sourceSheetId ? original.photo : null }
        if (sourceSheetId && sourceKey(original.photo) !== ctx.originalKey) throw conflict()
        doc = new Characters({
            ...filter,
            _id,
            createdBy: ctx.userId,
            operation: input.operation,
            sourceSheetId,
            sheet: freshSheet(original, { _id, slug: `campanha-${_id}`, userId: ctx.userId, photo: sourceSheetId ? original.photo : null }),
        })
        if (sourceSheetId) {
            if (ctx.portraitKey) {
                doc.portraitKey = ctx.portraitKey
                doc.sheet.photo = portraitUrl(ctx.id, _id, 1)
            }
            copyRows(doc as SheetDoc, await personalRows(sourceSheetId, ctx.session))
        }
    }
    doc.updatedBy = ctx.userId
    await doc.save({ session: ctx.session })
    return {
        data: dto(doc, ctx),
        effect: { id: String(doc._id), members: [ctx.memberId], revision: doc.revision, after: { sourceSheetId, active: true } },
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
        const docs = await Characters.find(filter).select(`memberId ${SUMMARY_FIELDS}`).session(session).lean()
        return { data: docs.map((d) => ({ ...sheetSummary(d), memberId: d.memberId })) }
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
    if (unlink) {
        doc.active = false
        doc.portraitAsset = undefined
    }
    const { data, source, recordId, previous } = unlink
        ? { data: { success: true }, source: "set" as const, recordId: row, previous: undefined }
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
            after: { ...summary(), fields, recordId },
        },
    }
}
