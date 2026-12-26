import { DomainError } from "@/lib/api/route"
import { CONCLUSION_ENTRY_KIND } from "../../conclusion/constants"
import type { ConclusionPublishInput } from "../../conclusion/schema"
import { journalEntryInputSchema } from "../../journal/schema"
import { conclusionItems, conclusions, type ConclusionItemDoc } from "../../models/conclusion"
import { JournalEntries } from "../../models/journal"
import type { ClientSession } from "mongoose"
import { entriesFactChanged } from "../facts-changed"
import { createEntryIn, entryCreated, ownerTransaction } from "../journal/entries"
import { subjectIds } from "../journal/subjects"
import type { Master } from "../materials/access"
import { countSuggestions } from "../preparation-telemetry"
import { observeStoryReview } from "../telemetry"
import { isWithdrawn, itemsChanged, loadItem, touchConclusion } from "./commands"

/**
 * Publicar o final (DND-173). O texto vira uma entrada do Diário, na mesma transação que liga as duas: é ela que os jogadores leem, com o
 * filtro de sempre, e é nela que o mestre corrige, muda quem vê ou exclui. Os outros textos continuam só dele.
 */
async function relationOf(item: ConclusionItemDoc, session: ClientSession) {
    if (!item.subject) return []
    // Só o jogador que já lê o registro ligado vê a ligação: o Diário a esconde dos outros.
    const filter = item.subject.kind === "npc" ? { _id: item.subject.id } : { "draft.subject.kind": "character", "draft.subject.id": subjectIds([item.subject.id]) }
    const entry = await JournalEntries.findOne({ campaignId: item.campaignId, deletedAt: null, ...filter }).select({ _id: 1 }).session(session).lean()
    return entry ? [{ entryId: String(entry._id) }] : []
}

/** Tudo ou nada: se um dos textos mudou em outra janela ou um destinatário saiu, nenhum é publicado. */
export async function publishItems(master: Master, { items }: ConclusionPublishInput, operation: string): Promise<{ repeated: boolean }> {
    const { campaignId, userId } = master
    const done = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const ids = items.map((item) => item.id)
        if ((await conclusionItems().countDocuments({ campaignId, _id: { $in: ids }, published: operation }, { session })) === ids.length) return null
        const { reviewing } = await touchConclusion(campaignId, session)
        const made: { entryId: string; item: ConclusionItemDoc }[] = []
        for (const { id, revision, audience } of items) {
            const item = await loadItem(campaignId, id, revision, session)
            if (item.status === "discarded" || (item.status === "published" && !(await isWithdrawn(item, session)))) throw new DomainError(409, "Um dos textos já foi publicado ou descartado. Confira a lista.", "CONCLUSION_PUBLISHED")
            const input = journalEntryInputSchema.parse({ kind: CONCLUSION_ENTRY_KIND[item.section], title: item.title, body: item.body, visibility: audience, happened: true, relations: await relationOf(item, session) })
            const { id: entryId } = await createEntryIn(viewer, session, `${operation}:${id}`, input)
            await conclusionItems().updateOne({ _id: id, campaignId }, { $set: { status: "published", entryId, published: operation, updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
            made.push({ entryId, item })
        }
        // Só a primeira sugestão publicada encerra a medida: um texto escrito à mão não diz nada sobre a revisão.
        const suggested = made.filter(({ item }) => item.origin === "ai" && !item.entryId)
        if (reviewing && suggested.length) await conclusions().updateOne({ _id: campaignId }, { $unset: { reviewing: 1 } }, { session })
        return { viewer, made, suggested, reviewing }
    })
    if (!done) return { repeated: true }
    for (const { entryId } of done.made) await entryCreated(done.viewer, entryId)
    const { suggested } = done
    const adjusted = suggested.filter(({ item }) => item.edited).length
    countSuggestions("conclusion", "accepted", suggested.length - adjusted)
    countSuggestions("conclusion", "adjusted", adjusted)
    if (done.reviewing && suggested.length) observeStoryReview(done.reviewing)
    await entriesFactChanged(campaignId, done.viewer.ownerId, done.made.map((row) => row.entryId))
    await itemsChanged(master, "publicar", { items: done.made.length })
    return { repeated: false }
}
