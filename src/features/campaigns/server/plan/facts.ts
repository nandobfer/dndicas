import type { ClientSession } from "mongoose"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { PLAN_LIMITS } from "../../plan/constants"
import type { PlanContent, PlanFactDto } from "../../plan/types"
import { publicOf } from "../journal/visibility"
import { excerptOf } from "../world/records"

/**
 * O que aconteceu na campanha (DND-126): entradas que o mestre marcou como acontecidas, lidas na hora e nunca gravadas no plano.
 * O texto é o que os jogadores leem; a entrada só do mestre conta com o dele e vem com `masterOnly`.
 */
const happened = (campaignId: string) => ({ campaignId, deletedAt: null, happened: true })
type FactRow = Pick<JournalEntryDoc, "_id" | "kind" | "draft" | "publication" | "visibility" | "createdAt">
const fields = (root: "draft" | "publication") => ({ [`${root}.title`]: 1, [`${root}.body`]: 1, [`${root}.timeline`]: 1, [`${root}.refs`]: 1 })
const select = { kind: 1, visibility: 1, createdAt: 1, "publication.kind": 1, ...fields("draft"), ...fields("publication") }

const linked = (content: Pick<PlanContent, "nodes">) => [...new Set(content.nodes.flatMap((node) => node.entryId ?? []))]

/** `whole`: todos, com o texto inteiro, para as preparações; a tela lê os mais recentes, com um trecho de cada. */
export async function readFacts(campaignId: string, content: Pick<PlanContent, "nodes">, whole = false): Promise<PlanFactDto[]> {
    const ids = linked(content)
    const [placed, others] = await Promise.all([
        ids.length ? JournalEntries.find({ ...happened(campaignId), _id: { $in: ids } }).select(select).lean<FactRow[]>() : [],
        JournalEntries.find({ ...happened(campaignId), _id: { $nin: ids } })
            .sort({ createdAt: -1, _id: -1 })
            .limit(whole ? 0 : PLAN_LIMITS.facts)
            .select(select)
            .lean<FactRow[]>(),
    ])
    const rows = [...placed, ...others].map((row) => ({ row, read: publicOf(row) }))
    const contentOf = ({ row, read }: (typeof rows)[number]) => read ?? row.draft
    const order = (item: (typeof rows)[number]) => contentOf(item).timeline?.order ?? Infinity
    return rows
        .sort((a, b) => (order(a) === order(b) ? a.row.createdAt.getTime() - b.row.createdAt.getTime() : order(a) - order(b)))
        .map((item) => {
            const { title, body, timeline, refs } = contentOf(item)
            return { entryId: String(item.row._id), kind: item.read?.kind ?? item.row.kind, title, excerpt: excerptOf(body, whole ? Infinity : 280), label: timeline?.label ?? "", refs: refs ?? [], masterOnly: !item.read }
        })
}

/** Só quais itens do plano já aconteceram. */
export async function livedEntries(campaignId: string, content: Pick<PlanContent, "nodes">, session?: ClientSession): Promise<Set<string>> {
    const ids = linked(content)
    return new Set(ids.length ? (await JournalEntries.distinct("_id", { ...happened(campaignId), _id: { $in: ids } }).session(session ?? null)).map(String) : [])
}
