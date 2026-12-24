import { randomUUID } from "node:crypto"
import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { resolveTarget, type WikiRecord } from "../../analysis/matching"
import { isOpen } from "../../history/constants"
import { targetItem } from "../../history/identity"
import { mergeHistory } from "../../history/merge"
import { effective, type HistoryItem } from "../../history/types"
import { historyItems, type HistoryItemDoc } from "../../models/history"
import { recordOf } from "../analysis/records"
import { commit, type HistoryJob } from "./job"
import type { Round } from "./stages"

/** Itens da proposta (DND-145): leitura, gravação de uma rodada e a quem cada um se refere agora. */
export const historyConflict = () => new DomainError(409, "Este item mudou em outra janela. Confira como ele está agora e tente de novo.", "REVISION_CONFLICT")
export const historyMissing = () => new DomainError(404, "Este item não está mais na proposta.", "NOT_FOUND")

export const itemOf = ({ _id, campaignId: _campaign, pos: _pos, updatedAt: _updated, ...item }: HistoryItemDoc): HistoryItem => ({ id: _id, ...item })

export const loadItems = async (campaignId: string, session?: ClientSession): Promise<HistoryItem[]> => (await historyItems().find({ campaignId }, { session }).sort({ pos: 1, _id: 1 }).toArray()).map(itemOf)

/** Grava só sobre a revisão lida. */
export async function writeItem(campaignId: string, before: HistoryItem, change: Partial<Omit<HistoryItem, "id" | "revision">>, session: ClientSession): Promise<HistoryItem> {
    const saved = await historyItems().updateOne({ _id: before.id, campaignId, revision: before.revision }, { $set: { ...change, updatedAt: Date.now() }, $inc: { revision: 1 } }, { session })
    if (!saved.matchedCount) throw historyConflict()
    return { ...before, ...change, revision: before.revision + 1 }
}

/** A rodada inteira ou nada: a proposta e o fim dela entram na mesma transação, sobre o que o mestre já decidiu até agora. */
export async function saveRound(job: HistoryJob, { drafts, kinds, facts }: Round) {
    const campaignId = job.doc._id
    await mongoose.connection.transaction(async (session) => {
        await commit(job, { state: "ready", attempts: 0, finishedAt: Date.now(), ...facts }, { unset: ["failure"], bump: true, session })
        const { items, removed } = mergeHistory(await loadItems(campaignId, session), drafts, randomUUID, kinds)
        if (removed.length) await historyItems().deleteMany({ campaignId, _id: { $in: removed } }, { session })
        if (!items.length) return
        const now = Date.now()
        await historyItems().bulkWrite(
            items.map(({ id, ...item }, pos) => ({ replaceOne: { filter: { _id: id }, replacement: { ...item, campaignId, pos, updatedAt: now }, upsert: true } })),
            { session },
        )
    })
}

/**
 * A quem o item se refere com os registros de agora. "Novo" só vale enquanto não surgir um registro com o mesmo nome que o mestre não viu,
 * e um registro excluído pede outra escolha. `own`: entradas que a própria proposta criou, que não são homônimos de surpresa.
 */
export function settleItem(item: HistoryItem, records: WikiRecord[], own: ReadonlySet<string>): HistoryItem {
    if ((item.kind !== "entity" && item.kind !== "event") || !isOpen(item.status)) return item
    const alive = (target: string) => target === "new" || targetItem(target) !== null || recordOf(records, target) !== undefined
    const options = item.options.filter(alive)
    if (item.target && !alive(item.target)) return { ...item, target: null, chosen: false, options }
    if (item.target !== "new" || item.chosen) return { ...item, options }
    const others = records.filter((record) => (record.kind === "event") === (item.kind === "event") && !(record.entry && own.has(record.entry.id)))
    const found = resolveTarget({ name: effective(item).title, aliases: [], claimed: null }, others)
    if (found.target === "new") return { ...item, options }
    return { ...item, target: null, options: [...new Set([...(found.target ? [found.target] : found.options), ...options])] }
}
export const ownEntries = (items: readonly HistoryItem[]) => new Set(items.flatMap((item) => (item.applied?.entry?.created ? [item.applied.entry.id] : [])))
