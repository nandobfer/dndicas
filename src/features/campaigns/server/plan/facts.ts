import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { PLAN_LIMITS } from "../../plan/constants"
import type { PlanContent, PlanFactDto } from "../../plan/types"
import { excerptOf } from "../world/records"

/**
 * O que aconteceu na campanha (DND-126): entradas publicadas do diário, lidas na hora e nunca gravadas no plano. Título, resumo
 * e citações vêm da publicação; o rascunho do mestre ainda não é fato.
 */
const published = (campaignId: string) => ({ campaignId, deletedAt: null, publication: { $ne: null } })
type FactRow = Pick<JournalEntryDoc, "_id" | "publication" | "createdAt">
const select = { "publication.kind": 1, "publication.title": 1, "publication.body": 1, "publication.timeline": 1, "publication.refs": 1, createdAt: 1 } as const

const linked = (content: Pick<PlanContent, "nodes">) => [...new Set(content.nodes.flatMap((node) => node.entryId ?? []))]

export async function readFacts(campaignId: string, content: Pick<PlanContent, "nodes">): Promise<PlanFactDto[]> {
    const ids = linked(content)
    const [placed, others] = await Promise.all([
        ids.length ? JournalEntries.find({ ...published(campaignId), _id: { $in: ids } }).select(select).lean<FactRow[]>() : [],
        JournalEntries.find({ ...published(campaignId), _id: { $nin: ids }, $or: [{ "publication.kind": { $in: ["chapter", "event"] } }, { "publication.timeline": { $ne: null } }] })
            .sort({ createdAt: -1, _id: -1 })
            .limit(PLAN_LIMITS.facts)
            .select(select)
            .lean<FactRow[]>(),
    ])
    const order = (row: FactRow) => row.publication!.timeline?.order ?? Infinity
    return [...placed, ...others]
        .sort((a, b) => (order(a) === order(b) ? a.createdAt.getTime() - b.createdAt.getTime() : order(a) - order(b)))
        .map(({ _id, publication }) => ({
            entryId: String(_id),
            kind: publication!.kind,
            title: publication!.title,
            excerpt: excerptOf(publication!.body, 280),
            label: publication!.timeline?.label ?? "",
            refs: publication!.refs ?? [],
        }))
}

/** Só quais itens do plano já aconteceram. */
export async function livedEntries(campaignId: string, content: Pick<PlanContent, "nodes">): Promise<Set<string>> {
    const ids = linked(content)
    return new Set(ids.length ? (await JournalEntries.distinct("_id", { ...published(campaignId), _id: { $in: ids } })).map(String) : [])
}
