import type { Types } from "mongoose"
import type { PregenAggregate } from "../../../models/pregens"
import { idsOf } from "../../../adventures/refs"
import { without, type CleanContext } from "./common"
import { cleanTexts } from "./text"

/**
 * Personagens preparados (DND-179): o modelo como o mestre o deixou, com a vaga livre e fora da vista dos jogadores. A evolução de quem o
 * jogou está na cópia dele, em `campaign_characters`, que nunca vai.
 */
type SheetRow = { _id: unknown } & Record<string, unknown>
const ROWS = ["items", "spells", "attacks", "traits", "feats"] as const
/** Lido direto da coleção: objetos simples, e não documentos do Mongoose. */
export type PregenRow = Omit<PregenAggregate, "sheet" | (typeof ROWS)[number]> & { _id: Types.ObjectId; createdAt: Date; updatedAt: Date; sheet: { name: string; photo?: string | null } & Record<string, unknown> } & Record<(typeof ROWS)[number], SheetRow[] | undefined>

/** Os ids das linhas da ficha: só existem dentro dela, e os recursos apontam para eles. */
export const sheetIds = (doc: PregenRow) => idsOf(ROWS.flatMap((kind) => (doc[kind] ?? []).map((row) => row._id)))

/** Em revisão, ainda é uma proposta da IA: o rascunho que a acompanha não vai. */
export const pregenGoes = (doc: Pick<PregenRow, "active" | "review">) => doc.active && !doc.review

export function cleanPregen(doc: PregenRow, ctx: CleanContext): PregenRow | null {
    if (!pregenGoes(doc)) return null
    // As linhas da ficha vão com ela: um campo que as cita não pode perder o id.
    const inner = sheetIds(doc)
    const own: CleanContext = { ...ctx, foreign: (id) => ctx.foreign(id) && !inner.has(id) }
    // Sem a imagem de onde ele saiu, não há como saber que o retrato é "Só mestre": ele não vai.
    const pictured = Boolean(doc.portraitKey) && (!doc.portraitAsset || ctx.has(doc.portraitAsset))
    const { claimedBy: _claimed, characterId: _character, claimedAt: _at, review: _review, sourceSheetId: _source, focus: _focus, ...rest } = pictured ? doc : without(doc, "portraitKey", "portraitAsset", "portraitFrame")
    // `userId`, `checkEffects` e `maddoxHpWrites`: de quem escreveu a ficha e do que já rolou com ela.
    const { checkEffects: _effects, maddoxHpWrites: _writes, ...sheet } = doc.sheet
    return cleanTexts(
        {
            ...rest,
            sheet: { ...sheet, name: doc.sheet.name, userId: ctx.ownerId, photo: pictured ? doc.sheet.photo : null },
            available: false,
            conditions: [],
            createdBy: ctx.ownerId,
            updatedBy: ctx.ownerId,
            operation: `copy:${String(doc._id)}`,
            revision: 1,
            updatedAt: new Date(ctx.now),
        },
        own,
    )
}
