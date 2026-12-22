import { JournalEntries, type JournalEntryContent, type JournalEntryDoc } from "@/features/campaigns/models/journal"

const BATCH = 200
const missing = (field: string) => ({ [field]: { $exists: false } })

/**
 * Preenche `refs` (entradas citadas no texto e nas relações) e `images` (arquivos do texto e dos anexos) nas entradas gravadas
 * antes desses campos (DND-125). Roda a cada boot e só toca onde falta: não muda revisão, data nem conteúdo.
 */
export async function journalEntryRefs(): Promise<{ updated: number }> {
    const { bodyIndex } = await import("@/features/campaigns/server/journal/dto")
    const fields = (root: "draft" | "publication", content: JournalEntryContent) => {
        const { refs, images } = bodyIndex(content)
        return { [`${root}.refs`]: refs, [`${root}.images`]: images }
    }
    let updated = 0
    for (;;) {
        const docs = await JournalEntries.find({ $or: [missing("draft.refs"), missing("draft.images"), { publication: { $ne: null }, $or: [missing("publication.refs"), missing("publication.images")] }] })
            .limit(BATCH)
            .lean<JournalEntryDoc[]>()
        if (!docs.length) return { updated }
        const result = await JournalEntries.bulkWrite(
            docs.map((doc) => ({
                updateOne: {
                    // Editada enquanto a migração roda: o salvamento já gravou os campos dela.
                    filter: { _id: doc._id, revision: doc.revision },
                    update: { $set: { ...fields("draft", doc.draft), ...(doc.publication ? fields("publication", doc.publication) : {}) } },
                },
            })),
            { timestamps: false },
        )
        updated += result.modifiedCount
        if (docs.length < BATCH) return { updated }
    }
}
