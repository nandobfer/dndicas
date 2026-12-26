import mongoose, { type ClientSession } from "mongoose"
import { budgetOf, fitOf, type Fit } from "../../format/budget"
import { partsOf } from "../../structure/timing"
import { nameScore, type WikiRecord } from "../../analysis/matching"
import { structureItems, type ItemDoc } from "../../models/structure"
import { isSheet } from "../../structure/constants"
import { keepClauseIds, mergeItem, mergeStructure } from "../../structure/merge"
import type { StructureContent, StructureItem } from "../../structure/types"
import { recordOf } from "../analysis/records"
import { commit, type Job } from "./job"
import { newId, type Generated } from "./stages"
import type { StructureDraft } from "../../structure/merge"

/** Itens da proposta (DND-128): leitura, gravação de uma rodada e a quem cada ficha se refere agora. */

export type StoredItem = StructureItem & Pick<ItemDoc, "applied">
export const itemOf = ({ _id, campaignId: _campaign, at: _at, updatedAt: _updated, ...item }: ItemDoc): StoredItem => ({ id: _id, ...item })

export async function loadItems(campaignId: string, session?: ClientSession): Promise<StoredItem[]> {
    return (await structureItems().find({ campaignId }, { session }).sort({ at: 1, _id: 1 }).toArray()).map(itemOf)
}

type Settling = Pick<StructureItem, "status" | "target" | "options" | "picked"> & { kind: string; machine: Pick<StructureContent, "title" | "aliases">; edit: Partial<StructureContent> | null }
const recordKinds = (kind: string) => (kind === "npc" ? ["npc", "character"] : [kind])
/**
 * Destino da ficha com os registros de agora. O vínculo automático cai quando surge outro registro tão provável quanto ele; o que o
 * mestre escolheu fica. "Novo" só vale se não surgiu depois um registro com o mesmo nome que o mestre ainda
 * não viu entre as opções; registro excluído pede outra escolha. `own` são os itens da proposta: a ficha que ela mesma criou não é
 * homônimo de surpresa.
 */
export function settleItem<T extends Settling>(item: T, records: WikiRecord[], own: ReadonlySet<string>, sheet: (kind: string) => boolean = isSheet): T {
    if (!sheet(item.kind) || item.status === "approved") return item
    const options = [...new Set(item.options.flatMap((id) => recordOf(records, id)?.id ?? []))]
    const record = recordOf(records, item.target)
    const kinds = recordKinds(item.kind)
    const { title, aliases } = { ...item.machine, ...item.edit }
    const score = (row: WikiRecord) => nameScore(title, row)
    const others = records.filter((row) => row.id !== record?.id && !(row.entry && own.has(row.entry.id)) && kinds.includes(row.kind))
    if (record) {
        const rivals = item.picked ? [] : others.filter((row) => (score(row) > 0 && score(row) >= score(record)) || aliases.some((name) => nameScore(name, row) === 1)).map((row) => row.id)
        return { ...item, target: rivals.length ? null : record.id, options: [...new Set([record.id, ...options, ...rivals])] }
    }
    if (item.target !== "new") return { ...item, target: null, options }
    const twins = others.filter((row) => !options.includes(row.id) && score(row) === 1).map((row) => row.id)
    return { ...item, target: twins.length ? null : "new", options: [...options, ...twins] }
}

async function store(campaignId: string, before: readonly StoredItem[], after: readonly StoredItem[], session: ClientSession) {
    const updatedAt = Date.now()
    const kept = new Set(after.map((item) => item.id))
    const gone = before.filter((item) => !kept.has(item.id)).map((item) => item.id)
    if (gone.length) await structureItems().deleteMany({ campaignId, _id: { $in: gone } }, { session })
    if (after.length) await structureItems().bulkWrite(after.map(({ id, ...item }, at) => ({ replaceOne: { filter: { _id: id }, replacement: { ...item, campaignId, at, updatedAt }, upsert: true } })), { session, ordered: false })
}

/** Resultado de uma rodada inteira, sobre os itens como estão agora: o que o mestre decidiu enquanto ela corria continua valendo. */
export async function saveRound(job: Job, { drafts, contradictions, gaps, settle, doubts, cuts }: Generated): Promise<{ missing: number; fit?: Fit }> {
    const campaignId = job.doc._id
    return mongoose.connection.transaction(async (session) => {
        const before = await loadItems(campaignId, session)
        // `mergeStructure` devolve os próprios itens, com `applied` junto.
        const { items, missing } = settle(mergeStructure(before, drafts, (draft) => draft.id ?? newId(draft.kind)))
        await commit(job, { state: "ready", attempts: 0, contradictions, gaps, missing, doubts, ...(cuts ? { cuts } : {}), trimmed: 0, finishedAt: Date.now() }, { unset: ["failure", "redo", ...(cuts ? [] : ["cuts" as const])], bump: true, session })
        await store(campaignId, before, items, session)
        const { oneShot } = job.doc.config
        return { missing: missing.length, ...(oneShot ? { fit: fitOf(partsOf(items), budgetOf({ ...oneShot, ...job.doc.time }).total).fit } : {}) }
    })
}

export async function saveRedo(job: Job, id: string, [draft, ...more]: StructureDraft[]) {
    await mongoose.connection.transaction(async (session) => {
        const items = await loadItems(job.doc._id, session)
        const item = items.find((row) => row.id === id)
        await commit(job, { state: "ready", attempts: 0, finishedAt: Date.now() }, { unset: ["failure", "redo"], bump: true, session })
        if (!item || !draft) return
        await writeItem(job.doc._id, mergeItem(item, { ...draft, content: keepClauseIds(item.machine, draft.content) }), session)
        // Continuações de uma ficha grande demais.
        for (const page of more) {
            const old = items.find((row) => row.id === page.id)
            if (old) await writeItem(job.doc._id, mergeItem(old, page), session)
            else await addItem(job.doc._id, { id: page.id!, kind: page.kind, content: page.content }, items.length, session)
        }
    })
}

export async function writeItem(campaignId: string, { id, ...item }: StoredItem, session: ClientSession) {
    await structureItems().updateOne({ _id: id, campaignId }, { $set: { ...item, updatedAt: Date.now() } }, { session })
}

export async function dropItem(campaignId: string, id: string, session: ClientSession) {
    await structureItems().deleteOne({ _id: id, campaignId }, { session })
}

/** Ficha nova fora de uma rodada. */
export async function addItem(campaignId: string, { id, kind, content, included }: { id: string; kind: StructureItem["kind"]; content: StructureContent; included?: true }, at: number, session: ClientSession) {
    await structureItems().insertOne({ _id: id, campaignId, at, updatedAt: Date.now(), kind, section: null, machine: content, edit: null, update: null, news: false, alerts: [], status: "pending", locked: false, target: "new", options: [], ...(included ? { included } : {}) }, { session })
}
