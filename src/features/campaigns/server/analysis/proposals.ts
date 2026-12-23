import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import type { AnalysisAlert } from "../../analysis/constants"
import { nameScore, type WikiRecord } from "../../analysis/matching"
import type { WikiProposal } from "../../analysis/types"
import { contradicts, nextBody, wikiGroupOf, type WikiContent } from "../../analysis/wiki"
import { mentions, mergeAliases, nameKey } from "../../journal/aliases"
import { isStoryFact, JOURNAL_LIMITS as L } from "../../journal/constants"
import { journalEntryInputSchema, type JournalEntryInput } from "../../journal/schema"
import { JournalEntries, type JournalEntryDoc, type JournalSource } from "../../models/journal"
import type { ItemDoc } from "../../models/session-analysis"
import { missing } from "../access"
import { subjectRef } from "../journal/subjects"
import { createEntryIn, updateEntryIn } from "../journal/entries"
import type { JournalViewer } from "../journal/visibility"
import { effective } from "./dto"
import { recordOf } from "./records"

/** Propostas para o diário (DND-103): como estão diante do diário de agora, e a aplicação na entrada. */
export const wikiOf = (item: Pick<ItemDoc, "machine" | "edit">) => effective(item) as unknown as WikiContent

/**
 * Destino da proposta com os registros de agora. "Entrada nova" só vale se não surgiu, depois da proposta ou da última
 * edição do mestre, um registro com o mesmo nome; registro excluído pede outra escolha.
 */
export function settleProposal(item: Pick<ItemDoc, "machine" | "edit" | "applied">, records: WikiRecord[]) {
    const content = wikiOf(item)
    const known = (id: string) => recordOf(records, id)?.id
    const options = [...new Set(content.options.flatMap((id) => known(id) ?? []))]
    const applied = item.applied && records.find((record) => record.entry?.id === item.applied!.entryId)
    if (applied) return { content, record: applied, target: applied.id as string | null, options }
    const record = recordOf(records, content.target)
    if (record) return { content, record, target: record.id as string | null, options }
    if (content.target !== "new") return { content, record: undefined, target: null, options }
    const twins = records.filter((r) => !options.includes(r.id) && wikiGroupOf(r.kind) === wikiGroupOf(content.kind) && nameScore(content.title, r) === 1).map((r) => r.id)
    return { content, record: undefined, target: twins.length ? null : "new", options: [...options, ...twins] }
}

export function proposalDto(item: ItemDoc, records: WikiRecord[]): { proposal: WikiProposal; alerts: AnalysisAlert[] } {
    const { content, record, target, options } = settleProposal(item, records)
    const entry = record?.entry ?? null
    const open = item.status === "pending"
    const alerts: AnalysisAlert[] = [
        ...item.alerts.filter((alert) => alert === "evidence"),
        ...(open && !target ? (["ambiguous"] as const) : []),
        ...(open && entry && (content.conflict || contradicts(entry.status, content.status)) ? (["divergent"] as const) : []),
        ...(open && entry && !item.applied && content.base !== null && content.base !== entry.revision ? (["changed"] as const) : []),
    ]
    return {
        proposal: {
            title: content.title,
            kind: content.kind,
            text: content.text,
            status: content.status,
            aliases: content.aliases.map(({ name, secret }) => ({ name, secret })),
            relations: content.relations.map(({ name, label }) => ({ name, label, known: !!entryNamed(records, name) })),
            timeline: content.timeline ? { order: content.timeline.order, label: content.timeline.label } : null,
            attachments: [...content.attachments],
            mode: content.mode,
            target,
            options: [...new Set([...(record ? [record.id] : []), ...options])].flatMap((id) => {
                const option = recordOf(records, id)
                return option ? [{ id, title: option.title, kind: option.kind, entry: !!option.entry }] : []
            }),
            conflict: content.conflict,
            current: entry && record ? { entryId: entry.id, revision: entry.revision, kind: record.kind, title: record.title, body: entry.body, status: entry.status, pending: entry.pending, visibility: entry.visibility.mode } : null,
            applied: item.applied ? { entryId: item.applied.entryId } : null,
        },
        alerts,
    }
}

/** Entrada única com esse nome; mais de uma, ou nenhuma, deixa a relação de fora. */
function entryNamed(records: WikiRecord[], name: string) {
    const found = records.filter((record) => record.entry && nameScore(name, record) === 1)
    return found.length === 1 ? found[0]! : undefined
}

export type SensitiveNames = { unpublished: { name: string; key: string }[]; secret: { name: string; key: string }[] }
/** Nomes que os jogadores podem não conhecer: NPC sem entrada que eles vejam e apelido secreto. */
export function sensitiveNames(records: WikiRecord[]): SensitiveNames {
    const named = (names: string[]) => names.map((name) => ({ name, key: nameKey(name) })).filter(({ key }) => key.length > 1)
    const secrets = (record: WikiRecord) => (record.entry?.aliases ?? []).filter((alias) => alias.secret).map((alias) => alias.name)
    return {
        unpublished: records
            .filter((record) => record.kind === "npc" && (!record.entry || record.entry.visibility.mode === "master"))
            .flatMap((record) => named(record.names.filter((name) => !secrets(record).includes(name)))),
        secret: records.flatMap((record) => named(secrets(record))),
    }
}
export function nameAlerts(texts: (string | undefined)[], names: SensitiveNames): AnalysisAlert[] {
    const text = texts.filter(Boolean).join("\n")
    const key = nameKey(text)
    const cited = (list: SensitiveNames["secret"]) => list.some((row) => key.includes(row.key) && mentions(text, row.name))
    return [...(cited(names.unpublished) ? (["unpublished"] as const) : []), ...(cited(names.secret) ? (["secret"] as const) : [])]
}

const uniqueSources = (sources: JournalSource[]) => sources.filter((source, i) => sources.findIndex((other) => other.recordingId === source.recordingId && other.at === source.at && other.lineId === source.lineId) === i).slice(0, L.sources)
const stale = () => new DomainError(409, "O diário mudou desde que você abriu a proposta. Confira a comparação e aprove de novo.", "REVISION_CONFLICT")

/** Leva a proposta à entrada, na transação da revisão. `seen` é a revisão da entrada que o mestre comparou; `revision`, a que resultou. */
export async function applyProposal(viewer: JournalViewer, session: ClientSession, item: ItemDoc, records: WikiRecord[], seen: number | null) {
    const { content, record, target } = settleProposal(item, records)
    if (!target) throw new DomainError(409, "Escolha a que registro a proposta se refere antes de aprovar.", "AMBIGUOUS")
    if ((record?.entry?.revision ?? null) !== seen) throw stale()
    const before = record?.entry ? await JournalEntries.findOne({ campaignId: viewer.campaignId, _id: record.entry.id, deletedAt: null }).session(session).lean<JournalEntryDoc>() : null
    if (record?.entry && !before) throw missing()
    const draft = before?.draft
    const body = draft?.body ?? ""
    const title = !draft || item.edit?.title ? content.title : draft.title
    const kind = before?.kind ?? content.kind
    const relations = content.relations.flatMap(({ name, label }) => {
        const id = entryNamed(records, name)?.entry?.id
        return id && id !== record?.entry?.id ? [{ entryId: id, label }] : []
    })
    const merged = [...(draft?.relations ?? []).map((r) => ({ entryId: r.entryId, label: r.label ?? "" })), ...relations]
    const timeline = draft?.timeline ? { order: draft.timeline.order, label: draft.timeline.label ?? "" } : content.timeline ? { order: content.timeline.order ?? (await nextOrder(viewer.campaignId, session)), label: content.timeline.label } : null
    const parsed = journalEntryInputSchema.safeParse({
        kind,
        title,
        // Aprovada, reaberta e aprovada de novo: o texto que já está lá não entra duas vezes.
        body: content.mode === "append" && content.text && nameKey(body).includes(nameKey(content.text)) ? body : nextBody(body, content),
        status: content.status ?? draft?.status ?? null,
        tags: [...(draft?.tags ?? [])],
        aliases: mergeAliases((draft?.aliases ?? []).map(({ name, secret }) => ({ name, secret })), content.aliases, title).slice(0, L.aliases),
        relations: merged.filter((relation, i) => merged.findIndex((other) => other.entryId === relation.entryId) === i).slice(0, L.relations),
        attachments: [...new Set([...(draft?.attachments ?? []), ...content.attachments])].slice(0, L.attachments),
        subject: draft ? (draft.subject ? subjectRef(draft.subject) : null) : (record?.subject ?? null),
        catalog: draft?.catalog ? { kind: draft.catalog.kind, id: draft.catalog.id } : null,
        sources: uniqueSources([
            ...(draft?.sources ?? []).map((s) => ({ kind: "recording" as const, recordingId: s.recordingId, at: s.at ?? null, lineId: s.lineId ?? null })),
            ...item.evidence.map(({ at, lineId }) => ({ kind: "recording" as const, recordingId: item.session, at, lineId })),
        ]),
        timeline,
        details: draft?.details ?? null,
        // A entrada que já existe mantém quem a vê; a nova segue a escolha feita na revisão.
        visibility: before ? { mode: before.visibility.mode, memberIds: [...before.visibility.memberIds] } : { mode: item.visibility.mode, memberIds: item.visibility.memberIds },
        // Veio do que foi jogado; o que não é acontecimento mantém a marca que tinha.
        happened: isStoryFact(kind, timeline) || (before?.happened ?? false),
    })
    if (!parsed.success) throw new DomainError(400, parsed.error.issues[0]?.message ?? "Proposta inválida.")
    const input: JournalEntryInput = parsed.data
    if (before) return { entryId: String(before._id), revision: before.revision + 1, change: await updateEntryIn(viewer, session, String(before._id), before.revision, input) }
    const { id } = await createEntryIn(viewer, session, `analysis:${item._id}:${item.revision}`, input)
    return { entryId: id, revision: 1, change: null }
}

async function nextOrder(campaignId: string, session: ClientSession) {
    const last = await JournalEntries.findOne({ campaignId, deletedAt: null, "draft.timeline": { $ne: null } })
        .sort({ "draft.timeline.order": -1 })
        .select({ "draft.timeline": 1 })
        .session(session)
        .lean<Pick<JournalEntryDoc, "draft">>()
    return Math.min(1_000_000, (last?.draft.timeline?.order ?? 0) + 1)
}
