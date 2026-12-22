import { JournalEntries, type JournalEntryDoc } from "@/features/campaigns/models/journal"

const BATCH = 200

/**
 * Preenche `refs` (entradas citadas no texto e nas relações, DND-125) nas entradas gravadas antes do campo. Roda a cada boot
 * e só toca onde falta: não muda revisão, data nem conteúdo.
 */
export async function journalEntryRefs(): Promise<{ updated: number }> {
    const { bodyIndex } = await import("@/features/campaigns/server/journal/dto")
    let updated = 0
    for (;;) {
        const docs = await JournalEntries.find({ $or: [{ "draft.refs": { $exists: false } }, { publication: { $ne: null }, "publication.refs": { $exists: false } }] })
            .limit(BATCH)
            .lean<JournalEntryDoc[]>()
        if (!docs.length) return { updated }
        const result = await JournalEntries.bulkWrite(
            docs.map((doc) => ({
                updateOne: {
                    // Editada enquanto a migração roda: o salvamento já gravou as referências dela.
                    filter: { _id: doc._id, revision: doc.revision },
                    update: { $set: { "draft.refs": bodyIndex(doc.draft).refs, ...(doc.publication ? { "publication.refs": bodyIndex(doc.publication).refs } : {}) } },
                },
            })),
            { timestamps: false },
        )
        updated += result.modifiedCount
        if (docs.length < BATCH) return { updated }
    }
}
