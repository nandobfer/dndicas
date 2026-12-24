import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { contribute, type Addition, type EntryFields } from "../../analysis/contribution"
import type { JournalEntryKind } from "../../journal/constants"
import { journalEntryInputSchema, type JournalEntryInput } from "../../journal/schema"
import { sourceOf } from "../../journal/sources"
import { JournalEntries, type JournalEntryDoc, type JournalSource } from "../../models/journal"
import { historyItems } from "../../models/history"
import { items, type Applied, type Evidence, type ItemDoc } from "../../models/session-analysis"
import { createEntryIn, entryCreated, entryUpdated, updateEntryIn } from "../journal/entries"
import { subjectRef } from "../journal/subjects"
import { isPending, type JournalViewer } from "../journal/visibility"
import { readersInput } from "../structure/sheets"
import { editWith, recordEpoch, type Epoch } from "./epochs"
import type { Later } from "./later"
import { recordingOf, type AnalysisSource } from "./source"

/** Ponte entre a contribuição de uma proposta e a entrada do diário (DND-132): toda gravação passa pelos serviços do diário. */
export type Done = () => Promise<void>
export const EMPTY_ADDITION: Addition = { title: null, mode: "append", text: "", status: null, aliases: [], relations: [], attachments: [], sources: [], timeline: null, details: null, happened: false }

export const liveEntry = (campaignId: string, id: string, session: ClientSession) => JournalEntries.findOne({ campaignId, _id: id, deletedAt: null }).session(session).lean<JournalEntryDoc>()

export const fieldsOf = ({ kind, draft, happened }: Pick<JournalEntryDoc, "kind" | "draft" | "happened">): EntryFields => ({
    kind,
    title: draft.title,
    body: draft.body,
    status: draft.status ?? null,
    aliases: (draft.aliases ?? []).map(({ name, secret }) => ({ name, secret })),
    relations: [...new Map(draft.relations.map(({ entryId, label }) => [entryId, { entryId, label: label ?? "" }])).values()],
    attachments: [...draft.attachments],
    sources: draft.sources.map(sourceOf),
    timeline: draft.timeline ? { order: draft.timeline.order, label: draft.timeline.label ?? "" } : null,
    details: draft.details ?? null,
    happened: happened ?? false,
})

export const parsed = (input: Record<string, unknown>): JournalEntryInput => {
    const result = journalEntryInputSchema.safeParse(input)
    if (!result.success) throw new DomainError(400, result.error.issues[0]?.message ?? "Proposta inválida.")
    return result.data
}

/** Numa entrada pendente, só o que a revisão mudou chega aos jogadores: o que o mestre ainda não salvou continua com ele (DND-153). */
function reviewOf(before: JournalEntryDoc, input: JournalEntryInput): JournalEntryInput | undefined {
    if (!isPending(before)) return undefined
    const shared = readersInput(before).details?.shared ?? []
    return { ...input, details: input.details && { ...input.details, shared: input.details.shared.filter((field) => shared.includes(field)) } }
}

/**
 * Grava os campos numa entrada que já existe, sem mexer em quem a vê, e a época da sessão junto (`null`: não há uma, DND-145). `release`: o mestre comparou esta
 * entrada e foi avisado de que os jogadores passam a ler o texto de agora, inclusive o que estava pendente.
 */
export async function saveFields(viewer: JournalViewer, session: ClientSession, before: JournalEntryDoc, fields: EntryFields, epoch: Epoch | null, { release = false } = {}): Promise<Done> {
    const { draft, visibility } = before
    const input = parsed({
        ...fields,
        tags: [...draft.tags],
        subject: draft.subject ? subjectRef(draft.subject) : null,
        catalog: draft.catalog ? { kind: draft.catalog.kind, id: draft.catalog.id } : null,
        visibility: { mode: visibility.mode, memberIds: [...visibility.memberIds] },
    })
    const id = String(before._id)
    const change = await updateEntryIn(viewer, session, id, before.revision, input, { byReview: true, ...(release ? {} : { review: reviewOf(before, input) }) })
    // A entrada que nasceu de um item e em que só a revisão mexeu continua sendo dele, e sai com ele.
    await items().updateMany({ campaignId: viewer.campaignId, "applied.entryId": id, "applied.created": true, "applied.revision": before.revision }, { $set: { "applied.revision": before.revision + 1 } }, { session })
    await historyItems().updateMany({ campaignId: viewer.campaignId, "applied.entry.id": id, "applied.entry.created": true, "applied.entry.revision": before.revision }, { $set: { "applied.entry.revision": before.revision + 1 } }, { session })
    if (epoch) await recordEpoch(viewer.campaignId, id, before, epoch, session)
    return () => entryUpdated(viewer, id, change)
}

/** Entrada que nasce de um item da revisão, para quem o mestre escolheu nele. */
export async function createFrom(viewer: JournalViewer, session: ClientSession, source: Epoch["source"], item: Pick<ItemDoc, "_id" | "revision" | "visibility">, kind: JournalEntryKind, title: string, add: Addition, subject: { kind: "character" | "npc"; id: string } | null = null): Promise<{ applied: Applied; done: Done }> {
    const blank: EntryFields = { kind, title, body: "", status: null, aliases: [], relations: [], attachments: [], sources: [], timeline: null, details: null, happened: false }
    const { entry, contribution } = contribute(blank, { ...add, title: null })
    const input = parsed({ ...entry, subject, visibility: { mode: item.visibility.mode, memberIds: item.visibility.memberIds } })
    const { id } = await createEntryIn(viewer, session, `analysis:${item._id}:${item.revision}`, input)
    await recordEpoch(viewer.campaignId, id, null, { source, item: item._id, made: contribution, edit: editWith(add) }, session)
    return { applied: { entryId: id, at: Date.now(), made: contribution, title, created: true, revision: 1 }, done: () => entryCreated(viewer, id) }
}

/** O instante gravado ou, no que foi escrito, a sessão jogada. O texto entregue no fim não tem um instante próprio. */
export function entrySources({ id, play }: Pick<AnalysisSource, "id" | "play">, evidence: Evidence[]): JournalSource[] {
    return evidence.flatMap((e): JournalSource[] => {
        const recording = recordingOf(id, e)
        if (recording) return [{ kind: "recording", recordingId: recording, at: e.at, lineId: e.lineId }]
        if (play) return [{ kind: "play", playId: play._id, at: !e.from || e.from === "fact" || e.from === "note" ? e.at : null, lineId: null }]
        return e.from ? [{ kind: "recording", recordingId: id, at: null, lineId: null }] : []
    })
}

/** Fim da cronologia ou, com sessões posteriores já nela, logo antes da primeira delas. */
export async function nextOrder(campaignId: string, later: Later, session: ClientSession): Promise<number> {
    const edge = (filter: Record<string, unknown>, direction: 1 | -1) =>
        JournalEntries.findOne({ campaignId, deletedAt: null, "draft.timeline": { $ne: null }, ...filter }).sort({ "draft.timeline.order": direction }).select({ "draft.timeline": 1 }).session(session).lean<Pick<JournalEntryDoc, "draft">>()
    const after = later.timeline.length ? await edge({ _id: { $in: later.timeline } }, 1) : null
    if (after?.draft.timeline) return Math.max(-1_000_000, after.draft.timeline.order - 1)
    return Math.min(1_000_000, ((await edge({}, -1))?.draft.timeline?.order ?? 0) + 1)
}
