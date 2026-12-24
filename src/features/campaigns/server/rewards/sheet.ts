import { Types, type ClientSession } from "mongoose"
import { MemberModel } from "../../models"
import { Characters } from "../../models/preparation"
import { escapeHtmlText, mentionParagraphHtml, resolveCatalogItemType } from "@/features/character-sheets/utils/sheet-rules"
import { addCoins, takeCoins, type Amount } from "../../rewards/rules"
import { COINS, type Coins } from "../../rewards/constants"
import { hold } from "../hold"

/** A ficha da campanha na entrega (DND-138). Só mexe no documento carregado na transação; quem chama grava uma vez, no fim. */
export type Sheet = InstanceType<typeof Characters>
export const sheetName = (doc: Sheet) => String(doc.sheet.name ?? "").trim() || "Personagem sem nome"

export async function loadSheets(campaignId: string, ids: readonly string[], session: ClientSession): Promise<Map<string, Sheet>> {
    const docs = await Characters.find({ campaignId, active: true, _id: { $in: [...new Set(ids)] } }).session(session)
    return new Map(docs.map((doc) => [String(doc._id), doc]))
}

/** Quem ainda participa da campanha. Sair dela não desativa a ficha, então só a ficha não diz quem pode receber. */
export const joinedMembers = (campaignId: string, ids: readonly string[]) => MemberModel.find({ campaignId, status: "joined", _id: { $in: [...new Set(ids)] } }).select("userId").lean()
/**
 * Das fichas carregadas, as que podem receber. As outras ainda devolvem o que têm. O vínculo fica seguro até o fim da transação: quem sai
 * ao mesmo tempo colide com a entrega, e ela é refeita já sem essa pessoa.
 */
export async function receiversOf(campaignId: string, sheets: ReadonlyMap<string, Sheet>, session: ClientSession): Promise<Map<string, Sheet>> {
    const joined = new Set<string>()
    for (const memberId of new Set([...sheets.values()].map((sheet) => sheet.memberId))) if (await hold(MemberModel, { _id: memberId, campaignId, status: "joined" }, session)) joined.add(memberId)
    return new Map([...sheets].filter(([, sheet]) => joined.has(sheet.memberId)))
}

/** O que a linha do prêmio vira na ficha. Com um item do catálogo, leva a imagem e os dados de armadura dele. */
export async function itemFields(name: string, catalogId: string | null, session: ClientSession): Promise<Record<string, unknown>> {
    const own = { catalogItemId: null, name: `<p>${escapeHtmlText(name)}</p>`, image: null }
    if (!catalogId) return own
    const { ItemModel } = await import("@/features/items/database/item")
    const row = await ItemModel.findById(catalogId).session(session).lean<{ _id: Types.ObjectId; name: string; type?: string; image?: string; ac?: number; acType?: string; armorType?: string; acBonus?: number } | null>()
    if (!row) return own
    return {
        catalogItemId: row._id,
        name: mentionParagraphHtml({ id: String(row._id), entityType: "Item", label: row.name }),
        image: row.image || null,
        catalogItemType: resolveCatalogItemType({ type: row.type ?? null }),
        catalogAc: row.ac ?? null,
        catalogAcType: row.acType ?? null,
        catalogArmorType: ["leve", "média", "pesada"].includes(row.armorType ?? "") ? row.armorType : null,
        catalogAcBonus: row.acBonus ?? null,
    }
}

export function pushItem(doc: Sheet, fields: Record<string, unknown>, quantity: number): string {
    const _id = new Types.ObjectId()
    doc.items.push({ notes: "", ...fields, _id, sheetId: doc._id, quantity, equipped: false })
    return String(_id)
}
const coinsOf = (doc: Sheet): Coins => {
    const own = (doc.sheet.coins ?? {}) as Partial<Coins>
    return Object.fromEntries(COINS.map((coin) => [coin, own[coin] ?? 0])) as Coins
}
export const addSheetCoins = (doc: Sheet, coins: Coins) => void doc.set("sheet.coins", addCoins(coinsOf(doc), coins))

/** O que saiu de uma ficha, para entrar na outra. */
export interface Taken {
    fields: Record<string, unknown>
}
/** Tira da ficha exatamente o que foi entregue. `null`: ela não tem mais tudo isso, e nada mudou nela. */
export function takeFromSheet(doc: Sheet, rowId: string | null, { count, coins }: Amount): Taken | null {
    if (coins) {
        const left = takeCoins(coinsOf(doc), coins)
        if (!left) return null
        doc.set("sheet.coins", left)
        return { fields: {} }
    }
    const row = rowId ? doc.items.id(rowId) : null
    if (!row || (row.quantity ?? 0) < count) return null
    const { _id, sheetId, quantity, equipped, createdAt, updatedAt, __v, ...fields } = row.toObject() as unknown as Record<string, unknown> & { quantity: number; equipped?: boolean }
    void [_id, sheetId, createdAt, updatedAt, __v]
    if (quantity > count) row.set("quantity", quantity - count)
    else {
        // Como ao desequipar na tela: o ataque que a arma criou sai junto.
        const weapon = equipped && fields.catalogItemType === "arma" && fields.catalogItemId ? String(fields.catalogItemId) : null
        if (weapon) doc.attacks.find((attack) => attack.name?.includes(`data-id="${weapon}"`))?.deleteOne()
        row.deleteOne()
    }
    return { fields }
}
/** Junta à linha que a mesma entrega já criou na ficha, se o jogador não a apagou. */
export function addItem(doc: Sheet, rowId: string | null, fields: Record<string, unknown>, count: number): string {
    const row = rowId ? doc.items.id(rowId) : null
    if (!row) return pushItem(doc, fields, count)
    row.set("quantity", (row.quantity ?? 0) + count)
    return String(row._id)
}
