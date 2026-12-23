import { Types } from "mongoose"
import { z } from "zod"
import * as schemas from "@/features/character-sheets/types/character-sheet.types"
import { CharacterSheet } from "@/features/character-sheets/models/character-sheet"
import { computeSheetArmorClass, type ArmorClassSheet, type ArmorClassItem } from "@/features/character-sheets/utils/armor-class"
import { CharacterItem } from "@/features/character-sheets/models/character-item"
import { CharacterSpell } from "@/features/character-sheets/models/character-spell"
import { CharacterAttack } from "@/features/character-sheets/models/character-attack"
import { CharacterFeat } from "@/features/character-sheets/models/character-feat"
import { CharacterTrait } from "@/features/character-sheets/models/character-trait"
import { loadLevelUpContext, LevelUpError, type LevelUpSheetDoc } from "@/features/character-sheets/level-up/level-up-context"
import { levelUpChoicesSchema } from "@/features/character-sheets/level-up/level-up-schemas"
import { Characters } from "../models/preparation"
import { hpAdjustment } from "../combat/schema"
import { adjust } from "../combat/rules"
import { lifeOf, recordHp } from "./combat-facts"
import type { HpSource } from "../models/combat-facts"
import { followSheet } from "./world/links"
import { missing } from "./access"
import { type Context, type Result, checkVersion, invalid, objectId, operation, conflict, sourceKey } from "./preparation"

const collections = {
    items: [CharacterItem, schemas.CreateItemSchema, schemas.PatchItemSchema],
    spells: [CharacterSpell, schemas.CreateSpellSchema, schemas.PatchSpellSchema],
    attacks: [CharacterAttack, schemas.CreateAttackSchema, schemas.PatchAttackSchema],
    traits: [CharacterTrait, schemas.CreateTraitSchema, schemas.CreateTraitSchema.partial()],
    feats: [CharacterFeat, schemas.CreateFeatSchema, schemas.CreateFeatSchema.partial()],
} as const
type Collection = keyof typeof collections
type Character = InstanceType<typeof Characters>
const kinds = Object.keys(collections) as Collection[]
const create = z.union([
    z.strictObject({ operation, sourceSheetId: objectId }),
    schemas.CreateAssistedSheetSchema.extend({ operation }).strict(),
])
export function characterAccess(owner: boolean, memberId: string, responsible: string) {
    return owner || memberId === responsible
}
function dto(doc: Character, ctx: Context) {
    const { items, spells, attacks, traits, feats } = doc
    return {
        ...doc.sheet.toObject({ flattenMaps: true }),
        items,
        spells,
        attacks,
        traits,
        feats,
        memberId: doc.memberId,
        revision: doc.revision,
        canEdit: ctx.editable,
        canMove: ctx.editable,
    }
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
            sheet: {
                ...original,
                _id,
                slug: `campanha-${_id}`,
                userId: ctx.userId,
                photo: sourceSheetId ? original.photo : null,
                checkEffects: undefined,
                maddoxHpWrites: undefined,
            },
        })
        if (sourceSheetId) {
            if (ctx.portraitKey) {
                doc.portraitKey = ctx.portraitKey
                doc.sheet.photo = `/api/campaigns/${ctx.id}/characters/${_id}/portrait?v=1`
            }
            const replacements = new Map<string, string>()
            for (const kind of kinds) {
                const model = collections[kind][0]
                const rows = await model.collection.find({ sheetId: new Types.ObjectId(sourceSheetId) }, { session: ctx.session }).toArray()
                doc.set(
                    kind,
                    rows.map((row) => {
                        const id = new Types.ObjectId()
                        replacements.set(String(row._id), String(id))
                        return { ...row, _id: id, sheetId: _id }
                    }),
                )
            }
            // Recursos podem apontar para registros da própria ficha, além das referências de catálogo.
            doc.set(
                "sheet.resourceCharges",
                JSON.parse(JSON.stringify(doc.sheet.resourceCharges ?? []).replace(/[a-f\d]{24}/g, (id) => replacements.get(id) ?? id)),
            )
        }
    }
    doc.updatedBy = ctx.userId
    await doc.save({ session: ctx.session })
    return {
        data: dto(doc, ctx),
        effect: { id: String(doc._id), members: [ctx.memberId], revision: doc.revision, after: { sourceSheetId, active: true } },
    }
}

async function levelUp(doc: Character, ctx: Context) {
    const id = String(doc._id),
        params = new URL(ctx.req.url).searchParams
    const status = { options: null, campaign: null, unavailable: null }
    if (!ctx.write && params.get("situacao") === "1") return status
    try {
        const context = await loadLevelUpContext(id, {
            sheet: doc.sheet.toObject() as unknown as LevelUpSheetDoc,
            spells: doc.spells.map((s) => ({ _id: s._id, catalogSpellId: s.catalogSpellId, circle: s.circle, name: s.name })),
        })
        if (!ctx.write) {
            const { buildLevelUpOptions } = await import("@/features/character-sheets/level-up/level-up-options")
            return { ...status, options: await buildLevelUpOptions(id, { subclassId: params.get("subclasse") }, context) }
        }
        const { applyLevelUp } = await import("@/features/character-sheets/level-up/level-up-apply")
        return applyLevelUp(
            id,
            levelUpChoicesSchema.parse(ctx.body),
            { by: ctx.owner ? "owner" : "player", userId: ctx.userId },
            {
                local: {
                    context,
                    update: (fields) => doc.sheet.set(fields),
                    removeSpell: (id) => doc.spells.id(id)?.deleteOne(),
                    add: (kind, data) => {
                        const _id = new Types.ObjectId()
                        doc[kind].push({ ...data, _id, sheetId: doc._id })
                        return { _id }
                    },
                },
            },
        )
    } catch (err) {
        if (!ctx.write && err instanceof LevelUpError && err.status === 422) return { ...status, unavailable: err.message }
        throw err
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
        const docs = await Characters.find(filter)
            .select(
                "memberId revision sheet._id sheet.slug sheet.name sheet.class sheet.race sheet.photo sheet.level sheet.origin sheet.subclass sheet.hpCurrent sheet.hpMax sheet.hpTemp sheet.updatedAt sheet.strength sheet.dexterity sheet.constitution sheet.intelligence sheet.wisdom sheet.charisma sheet.armorClassOverride sheet.armorClassBonuses sheet.unarmoredDefense items.name items.equipped items.catalogItemType items.catalogAcType items.catalogAc items.catalogAcBonus items.catalogArmorType",
            )
            .session(session)
            .lean()
        return {
            data: docs.map((d) => ({
                ...d.sheet,
                computedArmorClass: computeSheetArmorClass(d.sheet as ArmorClassSheet, d.items as ArmorClassItem[]),
                memberId: d.memberId,
                revision: d.revision,
            })),
        }
    }
    const doc = await Characters.findOne({ ...filter, _id: resource }).session(session)
    if (!doc || !characterAccess(ctx.owner, memberId, doc.memberId)) throw missing()
    if (ctx.write) checkVersion(ctx, doc.revision)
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
    let source: HpSource = "set"
    let data: unknown,
        previous: string | null | undefined,
        recordId = row
    if (action && kinds.includes(action as Collection)) {
        const kind = action as Collection,
            rows = doc[kind],
            item = row ? rows.id(row) : null
        if (row && !item) throw missing()
        if (!ctx.write) data = item ?? rows
        else if (method === "POST" && !row) {
            rows.push({ ...collections[kind][1].parse(ctx.body), sheetId: doc._id })
            data = rows.at(-1)
            recordId = String(rows.at(-1)?._id)
        } else if (method === "PATCH" && item) {
            item.set(collections[kind][2].parse(ctx.body))
            data = item
        } else if (method === "DELETE" && item) {
            item.deleteOne()
            data = { success: true }
        } else throw invalid()
    } else if (row) throw missing()
    else if (action === "hp" && method === "PATCH") {
        const change = hpAdjustment.parse(ctx.body)
        source = change.action === "damage" ? "damage" : "heal"
        if (!adjust(doc.sheet, change.action === "damage" ? -change.amount : change.amount)) throw invalid()
    }
    else if (action === "level-up" && ["GET", "POST"].includes(method)) data = await levelUp(doc, ctx)
    else if (action === "portrait" && ["GET", "POST", "DELETE"].includes(method)) {
        if (!ctx.write) return { data: null, key: doc.portraitKey }
        if (ctx.preflight) return { data: null }
        previous = doc.portraitKey
        const choice=ctx.body as import('../media/schema').Selection|null
        doc.portraitAsset=choice?.assetId;doc.portraitFrame=choice?.framing
        doc.portraitKey = ctx.portraitKey
        doc.sheet.photo = ctx.portraitKey ? `/api/campaigns/${campaignId}/characters/${resource}/portrait?v=${doc.revision + 1}` : null
    } else if (action) throw missing()
    else if (method === "DELETE") {
        doc.active = false
        doc.portraitAsset = undefined
        data = { success: true }
    } else if (method === "PATCH") {
        doc.sheet.set(schemas.PatchSheetSchema.omit({ photo: true }).strict().parse(ctx.body))
        if (doc.sheet.hpCurrent != null) doc.sheet.hpCurrent = Math.max(0, Math.min(doc.sheet.hpCurrent, doc.sheet.hpMax ?? Infinity))
    } else if (ctx.write) throw invalid()
    if (!ctx.write) return { data: data ?? dto(doc, ctx), revision: doc.revision }
    doc.revision++
    doc.updatedBy = ctx.userId
    const fields = doc
        .modifiedPaths()
        .filter((k) => k.startsWith("sheet."))
        .map((k) => k.split(".")[1])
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
