import { z } from "zod"
import { Types, type ClientSession, type HydratedDocument } from "mongoose"
import * as schemas from "@/features/character-sheets/types/character-sheet.types"
import { computeSheetArmorClass, type ArmorClassSheet, type ArmorClassItem } from "@/features/character-sheets/utils/armor-class"
import { CharacterSheet } from "@/features/character-sheets/models/character-sheet"
import { CharacterItem } from "@/features/character-sheets/models/character-item"
import { CharacterSpell } from "@/features/character-sheets/models/character-spell"
import { CharacterAttack } from "@/features/character-sheets/models/character-attack"
import { CharacterFeat } from "@/features/character-sheets/models/character-feat"
import { CharacterTrait } from "@/features/character-sheets/models/character-trait"
import { loadLevelUpContext, LevelUpError, type LevelUpSheetDoc } from "@/features/character-sheets/level-up/level-up-context"
import { levelUpChoicesSchema } from "@/features/character-sheets/level-up/level-up-schemas"
import type { SheetAggregate } from "../models/preparation"
import { hpAdjustment } from "../combat/schema"
import { adjust } from "../combat/rules"
import type { HpSource } from "../models/combat-facts"
import type { Selection } from "../media/schema"
import { missing } from "./access"
import { type Context, invalid, objectId, operation } from "./preparation"

/** Uma ficha inteira num documento só, do personagem da campanha ou do banco de preparados (DND-168): mesma cópia, mesma edição. */
export type SheetDoc = HydratedDocument<SheetAggregate>

const collections = {
    items: [CharacterItem, schemas.CreateItemSchema, schemas.PatchItemSchema],
    spells: [CharacterSpell, schemas.CreateSpellSchema, schemas.PatchSpellSchema],
    attacks: [CharacterAttack, schemas.CreateAttackSchema, schemas.PatchAttackSchema],
    traits: [CharacterTrait, schemas.CreateTraitSchema, schemas.CreateTraitSchema.partial()],
    feats: [CharacterFeat, schemas.CreateFeatSchema, schemas.CreateFeatSchema.partial()],
} as const
type Collection = keyof typeof collections
const kinds = Object.keys(collections) as Collection[]
type Row = { _id?: unknown } & Record<string, unknown>
export type SheetRows = Record<Collection, Row[]>

/** Ficha nova: cópia de uma ficha pessoal de quem pede ou o resultado do assistente. */
export const sheetCreation = z.union([
    z.strictObject({ operation, sourceSheetId: objectId }),
    schemas.CreateAssistedSheetSchema.extend({ operation }).strict(),
])
export async function sheetOrigin(ctx: Context, input: z.infer<typeof sheetCreation>) {
    if ("sheet" in input) return input.sheet
    const original = await CharacterSheet.findOne({ _id: input.sourceSheetId, userId: ctx.userId }).session(ctx.session).lean()
    if (!original) throw missing()
    return original
}

export const SUMMARY_FIELDS =
    "revision sheet._id sheet.slug sheet.name sheet.class sheet.race sheet.photo sheet.level sheet.origin sheet.subclass sheet.hpCurrent sheet.hpMax sheet.hpTemp sheet.updatedAt sheet.strength sheet.dexterity sheet.constitution sheet.intelligence sheet.wisdom sheet.charisma sheet.armorClassOverride sheet.armorClassBonuses sheet.unarmoredDefense items.name items.equipped items.catalogItemType items.catalogAcType items.catalogAc items.catalogAcBonus items.catalogArmorType"

/** O que o card mostra. `doc` vem de um `lean` com `SUMMARY_FIELDS`. */
export function sheetSummary(doc: { sheet: object; items: object[]; revision: number }) {
    return {
        ...doc.sheet,
        computedArmorClass: computeSheetArmorClass(doc.sheet as ArmorClassSheet, doc.items as ArmorClassItem[]),
        revision: doc.revision,
    }
}

export function sheetDto(doc: SheetDoc) {
    const { items, spells, attacks, traits, feats } = doc
    return { ...doc.sheet.toObject({ flattenMaps: true }), items, spells, attacks, traits, feats, revision: doc.revision }
}

/** Campos da ficha nova. A foto só passa quando quem chama já decidiu de quem ela é. */
export const freshSheet = (original: object, own: { _id: Types.ObjectId; slug: string; userId: string; photo: unknown }) => ({
    ...original,
    ...own,
    checkEffects: undefined,
    maddoxHpWrites: undefined,
})

/** Itens, magias, ataques, traços e talentos de uma ficha pessoal. */
export async function personalRows(sheetId: string, session: ClientSession): Promise<SheetRows> {
    const rows = {} as SheetRows
    for (const kind of kinds)
        rows[kind] = await collections[kind][0].collection.find({ sheetId: new Types.ObjectId(sheetId) }, { session }).toArray()
    return rows
}

/** Copia os registros com identidade nova: nada na cópia aponta para a origem. */
export function copyRows(doc: SheetDoc, source: SheetRows) {
    const replacements = new Map<string, string>()
    for (const kind of kinds)
        doc.set(
            kind,
            source[kind].map((row) => {
                const id = new Types.ObjectId()
                replacements.set(String(row._id), String(id))
                return { ...row, _id: id, sheetId: doc._id }
            }),
        )
    // Recursos podem apontar para registros da própria ficha, além das referências de catálogo.
    doc.set(
        "sheet.resourceCharges",
        JSON.parse(JSON.stringify(doc.sheet.resourceCharges ?? []).replace(/[a-f\d]{24}/g, (id) => replacements.get(id) ?? id)),
    )
}

async function levelUp(doc: SheetDoc, ctx: Context) {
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

export interface SheetEdit {
    /** Ausente: a resposta é a ficha inteira. */
    data?: unknown
    source: HpSource
    recordId?: string
    /** Retrato substituído, que quem grava descarta depois do commit. */
    previous?: string | null
}

/** Lê ou altera a ficha em memória; quem chama grava. `portraitUrl` diz de onde o retrato desta ficha é servido. */
export async function editSheet(doc: SheetDoc, ctx: Context, portraitUrl: (version: number) => string): Promise<SheetEdit> {
    const { action, row, body } = ctx,
        { method } = ctx.req
    const edit: SheetEdit = { source: "set", recordId: row }
    if (action && kinds.includes(action as Collection)) {
        const kind = action as Collection,
            rows = doc[kind],
            item = row ? rows.id(row) : null
        if (row && !item) throw missing()
        if (!ctx.write) edit.data = item ?? rows
        else if (method === "POST" && !row) {
            rows.push({ ...collections[kind][1].parse(body), sheetId: doc._id })
            edit.data = rows.at(-1)
            edit.recordId = String(rows.at(-1)?._id)
        } else if (method === "PATCH" && item) {
            item.set(collections[kind][2].parse(body))
            edit.data = item
        } else if (method === "DELETE" && item) {
            item.deleteOne()
            edit.data = { success: true }
        } else throw invalid()
    } else if (row) throw missing()
    else if (action === "hp" && method === "PATCH") {
        const change = hpAdjustment.parse(body)
        edit.source = change.action === "damage" ? "damage" : "heal"
        if (!adjust(doc.sheet, change.action === "damage" ? -change.amount : change.amount)) throw invalid()
    } else if (action === "level-up" && ["GET", "POST"].includes(method)) edit.data = await levelUp(doc, ctx)
    else if (action === "portrait" && ["POST", "DELETE"].includes(method)) {
        edit.previous = doc.portraitKey
        const choice = body as Selection | null
        doc.portraitAsset = choice?.assetId
        doc.portraitFrame = choice?.framing
        doc.portraitKey = ctx.portraitKey
        doc.sheet.photo = ctx.portraitKey ? portraitUrl(doc.revision + 1) : null
    } else if (action) throw missing()
    else if (method === "PATCH") {
        doc.sheet.set(schemas.PatchSheetSchema.omit({ photo: true }).strict().parse(body))
        if (doc.sheet.hpCurrent != null) doc.sheet.hpCurrent = Math.max(0, Math.min(doc.sheet.hpCurrent, doc.sheet.hpMax ?? Infinity))
    } else if (ctx.write) throw invalid()
    return edit
}

/** Campos da ficha alterados, para a auditoria. */
export const changedFields = (doc: SheetDoc) =>
    doc
        .modifiedPaths()
        .filter((path) => path.startsWith("sheet."))
        .map((path) => path.split(".")[1])
