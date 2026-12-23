import type { ClientSession } from "mongoose"
import { chapterParts, type ChapterPartDoc } from "../../models/chapters"
import type { ChapterPart } from "../../chapters/types"

/** Partes da proposta de um capítulo (DND-129): leitura e gravação. */
export type StoredPart = ChapterPart & Pick<ChapterPartDoc, "applied">
const partOf = ({ _id, campaignId: _campaign, chapterId: _chapter, at: _at, updatedAt: _updated, ...part }: ChapterPartDoc): StoredPart => ({ id: _id, ...part })

export async function loadParts(campaignId: string, chapterId: string, session?: ClientSession): Promise<StoredPart[]> {
    return (await chapterParts().find({ campaignId, chapterId }, { session }).sort({ at: 1, _id: 1 }).toArray()).map(partOf)
}

/** A proposta inteira do capítulo passa a ser esta. */
export async function storeParts(campaignId: string, chapterId: string, parts: readonly StoredPart[], session: ClientSession) {
    const updatedAt = Date.now()
    await chapterParts().deleteMany({ campaignId, chapterId, _id: { $nin: parts.map((part) => part.id) } }, { session })
    if (parts.length) await chapterParts().bulkWrite(parts.map(({ id, ...part }, at) => ({ replaceOne: { filter: { _id: id }, replacement: { ...part, campaignId, chapterId, at, updatedAt }, upsert: true } })), { session, ordered: false })
}
