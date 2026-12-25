import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { contribute, isIntact, joinContributions, revise, type Addition, type EntryFields } from "../../analysis/contribution"
import { nameKey } from "../../journal/aliases"
import { isOpen, UNCERTAIN_PREFIX } from "../../history/constants"
import { targetItem } from "../../history/identity"
import type { HistoryApproveInput } from "../../history/schema"
import { updateWithout } from "../../history/notes"
import { effective, type HistoryApplied, type HistoryContent, type HistoryItem } from "../../history/types"
import { conflictsOf, isBatchable, isUndecided, LOST, lostTo, mustBeUncertain, needsSession, sessionPlaces, withNeeded } from "../../history/view"
import { JOURNAL_LIMITS, type JournalEntryKind } from "../../journal/constants"
import { sourceKey } from "../../journal/sources"
import type { JournalEntryDoc } from "../../models/journal"
import { plays, type PlayDoc } from "../../models/plays"
import { emptyClosing } from "../../play/closing"
import { emptyPlay } from "../../play/rules"
import { EMPTY_ADDITION, fieldsOf, liveEntry, parsed, saveFields, type Done } from "../analysis/entry-fields"
import { laterThan } from "../analysis/later"
import { loadRecords, recordOf } from "../analysis/records"
import { JournalEntries } from "../../models/journal"
import { conflict, createEntryIn, entryCreated, ownerTransaction } from "../journal/entries"
import { publicOf, type JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { factsChanged } from "../facts-changed"
import { keepPlayed } from "../plan/versions"
import { notifyPlay } from "../plays/realtime"
import { countItems, countSuggestions, measurePreparation } from "../preparation-telemetry"
import { applyNext, applyPoint, linkEvent, planNode, type PlanSeen } from "./apply-plan"
import { goneNotes, historyConflict, historyMissing, loadItems, ownEntries, requireNotes, settleItem, writeItem } from "./items"
import { historyTimeline } from "./order"
import { auditHistory, notifyHistory } from "./realtime"

/**
 * Aprovação item a item (DND-145). Cada um tem a própria transação: o que mudou desde que o mestre viu para só aquele item, e o que já
 * entrou fica. Toda gravação passa pelos serviços do diário, das partidas e do plano.
 */
export interface ApplyResult {
    applied: string[]
    left: { id: string; reason: string; code?: string }[]
}
const refuse = (message: string, code = "INVALID_STATE") => new DomainError(409, message, code)

/** O que o pedido inteiro já gravou: a revisão que ele mesmo avançou não é conflito. */
interface Context extends PlanSeen {
    entries: Map<string, number>
    share: ReadonlySet<string>
    batch: string
}

export async function approveItems(master: Master, input: HistoryApproveInput, operation: string): Promise<ApplyResult> {
    const { result } = await measurePreparation("history.apply", () => approve(master, input, operation), {
        // O que este mesmo pedido já tinha aprovado não conta de novo.
        skip: ({ result, repeated }) => repeated > 0 && result.applied.length === repeated,
        result: ({ result: { applied, left } }) => (applied.length ? "ok" : left.every((row) => row.code === "REVISION_CONFLICT") ? "conflict" : "refused"),
    })
    return result
}

/** `repeated`: quantos dos aprovados já tinham entrado por este mesmo pedido. */
async function approve(master: Master, input: HistoryApproveInput, operation: string): Promise<{ result: ApplyResult; repeated: number }> {
    const { campaignId, userId } = master
    const all = await loadItems(campaignId)
    const byId = new Map(all.map((item) => [item.id, item]))
    const seen = new Map(input.items.map((row) => [row.id, row.revision]))
    const result: ApplyResult = { applied: [], left: [] }
    const records = await loadRecords(campaignId, null)
    const settled = all.map((item) => settleItem(item, records, ownEntries(all)))
    const wanted: string[] = []
    for (const { id, revision } of input.items) {
        const item = byId.get(id)
        if (item?.applied?.batch === operation) result.applied.push(id)
        else if (!item) result.left.push({ id, reason: historyMissing().message })
        else if (item.revision !== revision) result.left.push({ id, reason: historyConflict().message, code: "REVISION_CONFLICT" })
        else if (input.batch && !isBatchable(settled.find((row) => row.id === id)!, settled)) result.left.push({ id, reason: "Precisa da sua decisão. Abra o item para aprovar." })
        else wanted.push(id)
    }
    const repeated = result.applied.length
    const updates = wanted.filter((id) => byId.get(id)!.status === "approved" && byId.get(id)!.update)
    const order = [...updates, ...withNeeded(wanted.filter((id) => !updates.includes(id)), settled)]
    for (const id of wanted) if (!order.includes(id)) result.left.push({ id, reason: "Este item já foi decidido." })
    const context: Context = { entries: new Map(Object.entries(input.seen.entries)), plan: input.seen.plan, state: input.seen.state, share: new Set(input.share), batch: operation }

    for (const id of order) {
        // O que entra junto por ser necessário não foi conferido pelo mestre: no conjunto, segue a mesma regra dos outros.
        if (input.batch && !seen.has(id) && !isBatchable(settled.find((row) => row.id === id)!, settled)) {
            result.left.push({ id, reason: "Precisa da sua decisão. Abra o item para aprovar." })
            continue
        }
        // Só vale se a transação valer: uma tentativa refeita, ou recusada, parte do que havia antes.
        const before = { entries: new Map(context.entries), plan: context.plan, state: context.state }
        const back = () => Object.assign(context, { ...before, entries: new Map(before.entries) })
        try {
            const done = await ownerTransaction(campaignId, userId, async (viewer, session) => {
                back()
                return applyOne(viewer, session, id, seen.get(id), input.uncertain, context)
            })
            if (done) {
                countItems("history", "created", 1)
                // O que entrou só por ser necessário não foi decidido pelo mestre.
                if (seen.has(id)) countSuggestions("history", !updates.includes(id) && rewritten(byId.get(id)!) ? "adjusted" : "accepted")
                for (const run of done) await run()
            }
            result.applied.push(id)
        } catch (error) {
            back()
            if (!(error instanceof DomainError)) throw error
            result.left.push({ id, reason: error.message, ...(error.code ? { code: error.code } : {}) })
        }
    }
    if (result.applied.length) await notifyHistory(campaignId, userId)
    if (result.applied.some((id) => byId.get(id)?.kind === "event")) await factsChanged(campaignId, userId)
    return { result, repeated }
}
/** O mestre mudou o conteúdo. Só `order` não diz: uma vizinha que muda de lugar também a renumera. */
const rewritten = ({ edit }: HistoryItem) => Object.keys(edit ?? {}).some((key) => key !== "order")

/** Nulo: nada entrou, e a pergunta voltou para o mestre. */
async function applyOne(viewer: JournalViewer, session: ClientSession, id: string, seen: number | undefined, wish: boolean, context: Context): Promise<Done[] | null> {
    const { campaignId } = viewer
    const stored = await loadItems(campaignId, session)
    const records = await loadRecords(campaignId, null, session)
    const items = stored.map((item) => settleItem(item, records, ownEntries(stored)))
    const item = items.find((row) => row.id === id)
    if (!item) throw historyMissing()
    if (seen !== undefined && item.revision !== seen) throw historyConflict()
    const offered = item.status === "approved" ? item.update : null
    if (!offered && !isOpen(item.status)) throw refuse("Este item já foi decidido.")
    // Quem deixou de compartilhar uma nota depois da proposta é respeitado também aqui.
    const gone = await goneNotes(viewer, items, session)
    requireNotes(item, items, gone)
    const update = offered && updateWithout(item, gone)
    if (lostTo(item, items)) throw refuse(LOST, "CONTRADICTION")
    if (update && item.kind === "contradiction") {
        // As fontes mudaram: a pergunta volta para o mestre.
        await writeItem(campaignId, item, { status: "pending", choice: null, machine: update.machine, sources: update.sources, update: null }, session)
        return null
    }
    if (item.kind === "contradiction") throw refuse("Diga qual dos lados vale.")
    if (!update && isUndecided(item)) throw refuse("Diga primeiro a quem ou a que este item se refere.", "UNDECIDED")
    if (needsSession(item)) throw refuse(update ? "A sessão que você tinha escolhido saiu da proposta. Retire este item e escolha outra antes de aprovar de novo." : "Falta dizer em qual sessão isto aconteceu. Escolha uma, ou “Sem sessão definida”, antes de aprovar.", "SESSION_UNDECIDED")
    const uncertain = wish || mustBeUncertain(item, items) || Boolean(update && item.applied?.uncertain)
    if (!uncertain && !update && conflictsOf(item, items).some((row) => row.choice === null)) throw refuse("Há uma contradição sem resposta sobre isto. Resolva-a, ou aprove como não confirmado.", "CONTRADICTION")

    // Na atualização, o texto novo é o que o mestre acabou de comparar; as outras escolhas dele continuam.
    const edit = update && item.edit ? { ...item.edit, text: update.machine.text } : item.edit
    const next: HistoryItem = update ? { ...item, machine: update.machine, sources: update.sources, edit } : item
    const content = effective(next)
    const applied: HistoryApplied = { at: Date.now(), batch: context.batch, uncertain }
    const text = uncertain && content.text ? UNCERTAIN_PREFIX + content.text : content.text
    const ready = { ...content, text }
    const done: Done[] = []
    const run: Run = { viewer, session, item: next, items, content: ready, applied, context, done, uncertain, records }

    if (item.kind === "session") await applySession(run, item.applied)
    else if (item.kind === "entity") await applyEntity(run, item.applied)
    else if (item.kind === "event") await applyEvent(run, item.applied)
    else if (item.kind === "point") await applyPoint(run)
    else await applyNext(run)

    await writeItem(campaignId, item, { machine: next.machine, sources: next.sources, edit, target: item.target, status: "approved", update: null, applied }, session)
    await auditHistory(viewer.userId, campaignId, { action: update ? "atualizar" : "aprovar", kind: item.kind, uncertain }, session)
    return done
}

export interface Run {
    viewer: JournalViewer
    session: ClientSession
    item: HistoryItem
    items: HistoryItem[]
    content: HistoryContent
    applied: HistoryApplied
    context: Context
    done: Done[]
    uncertain: boolean
    records: Awaited<ReturnType<typeof loadRecords>>
}

/* ------------------------------------------------------------------ sessão */

async function applySession({ viewer, session, item, items, content, applied, context, done, uncertain }: Run, before: HistoryApplied | null) {
    const { campaignId, userId, ownerId } = viewer
    done.push(() => notifyPlay(campaignId, ownerId))
    const closing = { ...emptyClosing(), summary: content.text, revision: 1, updatedAt: Date.now() }
    if (before?.play) {
        const { id, revision } = before.play
        const saved = await plays().updateOne({ _id: id, campaignId, revision }, { $set: { title: content.title, closing }, $inc: { revision: 1 } }, { session })
        if (!saved.matchedCount) throw refuse("Esta sessão mudou no Escudo depois da aprovação. Atualize-a por lá.")
        applied.play = { id, revision: revision + 1 }
        return
    }
    const known = await plays().find({ campaignId, status: "closed" }, { session, projection: { startedAt: 1 } }).toArray()
    const now = Date.now()
    const at = sessionPlaces(items, now, new Map(known.map((play) => [play._id, play.startedAt]))).find((row) => row.id === item.id)?.at ?? now
    const planned = content.node ? await planNode(campaignId, content.node, context, session) : null
    const { current, scenes, clues } = emptyPlay()
    const doc: PlayDoc = {
        _id: item.id,
        campaignId,
        sessionId: !uncertain && planned?.node.kind === "session" ? planned.node.id : null,
        origin: "import",
        title: content.title,
        chapter: planned?.chapter ?? "",
        status: "closed",
        versions: [{ version: null, plan: await keepPlayed(viewer, session), at, summary: planned?.node.summary ?? "" }],
        current,
        scenes,
        clues,
        recordings: [],
        closing,
        operations: [`history:${item.id}:${item.revision}`],
        revision: 1,
        startedAt: at,
        when: content.when ?? { precision: "unknown", text: "" },
        endedAt: at,
        createdBy: userId,
    }
    await plays().insertOne(doc, { session })
    applied.play = { id: doc._id, revision: 1 }
}

/* ------------------------------------------------------------------ diário */

/** O texto novo numa entrada que os jogadores já leem fica só para o mestre, a menos que ele tenha liberado. */
const hidden = (text: string) => ["> [!segredo]", ...text.split("\n").map((line) => (line.trim() ? `> ${line}` : ">"))].join("\n")
const textFor = (doc: JournalEntryDoc, text: string, share: ReadonlySet<string>) => (!text || nameKey(doc.draft.body).includes(nameKey(text)) ? "" : publicOf(doc) && !share.has(String(doc._id)) ? hidden(text) : text)

function requireSeen(context: Context, doc: JournalEntryDoc) {
    if (context.entries.get(String(doc._id)) !== doc.revision) throw conflict()
}
async function save({ viewer, session, context, done }: Pick<Run, "viewer" | "session" | "context" | "done">, doc: JournalEntryDoc, fields: EntryFields): Promise<number> {
    if (JSON.stringify(fields) === JSON.stringify(fieldsOf(doc))) return doc.revision
    done.push(await saveFields(viewer, session, doc, fields, null))
    context.entries.set(String(doc._id), doc.revision + 1)
    return doc.revision + 1
}

/** Acrescenta a proposta à entrada escolhida ou cria uma, que nasce só do mestre. */
async function contributeTo(run: Run, before: HistoryApplied | null, to: { entryId: string | null; kind: JournalEntryKind; subject?: { kind: "character" | "npc"; id: string } | null }, add: Addition) {
    const { viewer, session, item, content, applied, context, done } = run
    const { campaignId } = viewer
    const entryId = before?.entry?.id ?? to.entryId
    if (entryId) {
        const doc = await liveEntry(campaignId, entryId, session)
        if (!doc) throw refuse("A entrada escolhida não existe mais. Escolha outra.")
        requireSeen(context, doc)
        const fields = fieldsOf(doc)
        const made = before?.entry?.made
        if (made && !isIntact(fields.body, made)) throw refuse("O texto aprovado foi mudado no diário. Atualize a entrada por lá.", "TEXT_CHANGED")
        // Com o trecho anterior fora, para não o comparar consigo mesmo.
        const bare = made?.text ? { ...doc, draft: { ...doc.draft, body: doc.draft.body.replace(made.text, "") } } : doc
        const own = { ...add, title: null, text: textFor(bare, add.text, context.share) }
        const { entry, contribution } = made ? revise(fields, made, own) : contribute(fields, own)
        // No limite, juntar a sessão tiraria uma fonte que já estava na entrada, e a retirada não teria como devolvê-la.
        const cited = new Set(entry.sources.map(sourceKey))
        if ([...fields.sources.filter((source) => !made?.sources.includes(sourceKey(source))), ...own.sources].some((source) => !cited.has(sourceKey(source)))) throw refuse(`A entrada “${doc.draft.title}” já tem ${JOURNAL_LIMITS.sources} fontes, o máximo. Tire uma no diário, ou deixe este item sem sessão, antes de aprovar.`, "SOURCES_FULL")
        const revision = await save(run, doc, entry)
        applied.entry = { id: entryId, made: contribution, created: before?.entry?.created ?? false, revision: before?.entry?.created && before.entry.revision !== doc.revision ? before.entry.revision : revision }
        return
    }
    const blank: EntryFields = { kind: to.kind, title: content.title, body: "", status: null, aliases: [], relations: [], attachments: [], sources: [], timeline: null, details: null, happened: false }
    const { entry, contribution } = contribute(blank, { ...add, title: null })
    const { id } = await createEntryIn(viewer, session, `history:${item.id}:${item.revision}`, parsed({ ...entry, subject: to.subject ?? null, visibility: { mode: "master", memberIds: [] } }))
    context.entries.set(id, 1)
    done.push(() => entryCreated(viewer, id))
    applied.entry = { id, made: contribution, created: true, revision: 1 }
}

async function applyEntity(run: Run, before: HistoryApplied | null) {
    const { item, items, content, records } = run
    const pointed = targetItem(item.target)
    const other = pointed ? items.find((row) => row.id === pointed) : undefined
    if (pointed && !before && !other?.applied?.entry) throw refuse("Aprove primeiro quem este nome é.")
    const record = pointed || item.target === "new" ? undefined : recordOf(records, item.target)
    if (!before && !pointed && item.target !== "new" && !record) throw refuse("O registro escolhido não existe mais. Escolha outro.")
    const title = record?.title ?? (other ? effective(other).title : content.title)
    // Um apelido novo pode ser um segredo da história: nasce só do mestre.
    const aliases = nameKey(title) === nameKey(content.title) || record?.names.some((name) => nameKey(name) === nameKey(content.title)) ? [] : [{ name: content.title, secret: true }]
    const named = !record || record.entry ? run : { ...run, content: { ...content, title: record.title } }
    const kind = record?.kind ?? content.entity ?? "npc"
    await contributeTo(named, before, { entryId: other?.applied?.entry?.id ?? record?.entry?.id ?? null, kind, subject: record && !record.entry ? record.subject : null }, { ...EMPTY_ADDITION, text: content.text, aliases })
    await linkWaiting(run)
}

/** Acontecimentos que já tinham entrado citando este nome, quando ele ainda não estava decidido. */
async function linkWaiting(run: Run) {
    const { viewer, session, item, items, applied } = run
    const to = applied.entry!.id
    for (const row of items) {
        const entry = row.applied?.entry
        if (row.kind !== "event" || !entry || !effective(row).involved.includes(item.id)) continue
        const doc = await liveEntry(viewer.campaignId, entry.id, session)
        if (!doc || String(doc._id) === to) continue
        const { entry: fields, contribution } = contribute(fieldsOf(doc), { ...EMPTY_ADDITION, relations: [{ entryId: to, label: "" }] })
        if (!contribution.relations.length) continue
        const intact = entry.revision === doc.revision
        const revision = await save(run, doc, fields)
        await writeItem(viewer.campaignId, row, { applied: { ...row.applied!, entry: { ...entry, made: joinContributions(entry.made, contribution), revision: intact ? revision : entry.revision } } }, session)
    }
}

async function applyEvent(run: Run, before: HistoryApplied | null) {
    const { viewer, session, item, items, content, applied, uncertain, records } = run
    const { campaignId } = viewer
    const night = items.find((row) => row.id === content.session)
    if (night && isOpen(night.status)) throw refuse("A sessão deste acontecimento ainda não entrou. Aprove-a primeiro.")
    const playId = night?.status === "approved" || night?.status === "known" ? (night.applied?.play?.id ?? night.machine.play) : null
    const play = playId ? await plays().findOne({ _id: playId, campaignId }, { session, projection: { startedAt: 1 } }) : null
    const record = item.target === "new" ? undefined : recordOf(records, item.target)
    if (!before && item.target !== "new" && !record?.entry) throw refuse("O acontecimento escolhido não existe mais no diário. Escolha outro.")
    const relations = content.involved.flatMap((id) => {
        const who = items.find((row) => row.id === id)
        const entryId = who?.applied?.entry?.id ?? (who?.target ? recordOf(records, who.target)?.entry?.id : undefined)
        return entryId && entryId !== record?.entry?.id ? [{ entryId, label: "", ...(play ? { since: { kind: "play" as const, playId: play._id, at: null, lineId: null } } : {}) }] : []
    })
    const order = play ? await orderOf(campaignId, play, content.order, session) : null
    await contributeTo(run, before, { entryId: record?.entry?.id ?? null, kind: "event" }, {
        ...EMPTY_ADDITION,
        text: content.text,
        relations: [...new Map(relations.map((row) => [row.entryId, row])).values()],
        sources: play ? [{ kind: "play", playId: play._id, at: null, lineId: null }] : [],
        timeline: order === null ? null : { order, label: "" },
        happened: !uncertain,
    })
    if (before?.node) applied.node = before.node
    else if (content.node && !uncertain) await linkEvent(run, content.node, applied.entry!.id, before === null)
}

/** Lugar na cronologia: depois do que veio antes, antes do que veio depois. Empatadas, vale a ordem de criação. */
async function orderOf(campaignId: string, play: Pick<PlayDoc, "_id" | "startedAt">, order: number, session: ClientSession): Promise<number> {
    const rows = await historyTimeline(campaignId, session)
    const earlier = (row: { at: number; order: number }) => row.at < play.startedAt || (row.at === play.startedAt && row.order <= order)
    const later = await laterThan({ id: play._id, campaignId, startedAt: play.startedAt }, session)
    const after = new Set([...later.timeline, ...rows.filter((row) => !earlier(row)).map((row) => row.entryId)])
    const edge = async (filter: Record<string, unknown>, direction: 1 | -1) => (await JournalEntries.findOne({ campaignId, deletedAt: null, "draft.timeline": { $ne: null }, ...filter }).sort({ "draft.timeline.order": direction }).select({ "draft.timeline": 1 }).session(session).lean<Pick<JournalEntryDoc, "draft">>())?.draft.timeline?.order ?? null
    const next = after.size ? await edge({ _id: { $in: [...after] } }, 1) : null
    if (next === null) return Math.min(1_000_000, ((await edge({}, -1)) ?? 0) + 1)
    const previous = await edge({ _id: { $in: rows.filter(earlier).map((row) => row.entryId) } }, -1)
    if (previous === null || previous >= next) return Math.max(-1_000_000, next - 1)
    return previous + 1 < next ? previous + 1 : previous
}
