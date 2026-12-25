import { isDeepStrictEqual } from "node:util"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { isIntact, withdraw } from "../../analysis/contribution"
import { effective, type HistoryItem } from "../../history/types"
import { chapterPreps } from "../../models/chapters"
import { historyItems } from "../../models/history"
import { plays, playNotes } from "../../models/plays"
import { readyRuns } from "../../models/ready"
import { items as analysisItems } from "../../models/session-analysis"
import { sessionPreps } from "../../models/session-prep"
import { applyEdit, EMPTY_PLAN } from "../../plan/commands"
import type { PlanCommand } from "../../plan/schema"
import { planTree } from "../../plan/tree"
import { fieldsOf, liveEntry, saveFields, type Done } from "../analysis/entry-fields"
import { deleteEntryIn, entryDeleted, ownerTransaction } from "../journal/entries"
import { setStateDraft, stateDrafted } from "../journal/state"
import type { JournalViewer } from "../journal/visibility"
import type { Master } from "../materials/access"
import { factsChanged } from "../facts-changed"
import { livedEntries } from "../plan/facts"
import { contentOf } from "../plan/plan"
import { notifyPlay } from "../plays/realtime"
import { countItems, measurePreparation } from "../preparation-telemetry"
import { editHistoryPlan, loadPlan, nextCommands } from "./apply-plan"
import { historyConflict, historyMissing, loadItems, writeItem } from "./items"
import { auditHistory, notifyHistory } from "./realtime"

/**
 * Retirada (DND-145): sai só o que a importação acrescentou. Nada volta a uma cópia antiga, então o que o mestre, uma análise ou outra
 * importação mudou depois continua como está e é listado para ele.
 */
export interface WithdrawResult {
    withdrawn: string[]
    /** O que ficou por ter mudado depois, com o motivo. `whole`: o item inteiro continua aprovado. */
    kept: { id: string; title: string; reason: string; whole: boolean }[]
}
const RANK = { next: 0, point: 1, contradiction: 2, event: 3, entity: 4, session: 5 } as const

async function measure(run: () => Promise<WithdrawResult>, ignore?: () => Promise<boolean>) {
    const result = await measurePreparation("history.withdraw", run, {
        // Outra janela retirou tudo antes: não sobrou nada para este pedido.
        skip: ({ withdrawn, kept }) => !withdrawn.length && !kept.length,
        result: ({ withdrawn, kept }) => (withdrawn.length ? "ok" : kept.every((row) => row.reason === historyConflict().message) ? "conflict" : "refused"),
        ignore,
    })
    // Um item pode ter mais de um motivo para ficar.
    countItems("history", "kept", new Set(result.kept.filter((row) => row.whole).map((row) => row.id)).size)
    return result
}

export const withdrawItem = (master: Master, seen: { id: string; revision: number }) => measure(() => oneItem(master, seen))
async function oneItem(master: Master, seen: { id: string; revision: number }): Promise<WithdrawResult> {
    const item = (await loadItems(master.campaignId)).find((row) => row.id === seen.id)
    if (!item) throw historyMissing()
    if (item.revision !== seen.revision) throw historyConflict()
    if (!item.applied) throw new DomainError(409, "Este item não está aprovado.", "INVALID_STATE")
    return withdrawAll(master, [item])
}

export async function withdrawBatch(master: Master, batch: string): Promise<WithdrawResult> {
    // Desfazer de novo é o mesmo pedido, e não uma recusa nova.
    let undone = false
    return measure(
        async () => {
            const items = (await loadItems(master.campaignId)).filter((item) => item.applied?.batch === batch)
            undone = !items.length
            if (undone) throw new DomainError(404, "Esta importação já foi desfeita.", "NOT_FOUND")
            return withdrawAll(master, items)
        },
        async () => undone,
    )
}

async function withdrawAll({ campaignId, userId }: Master, items: readonly HistoryItem[]): Promise<WithdrawResult> {
    const result: WithdrawResult = { withdrawn: [], kept: [] }
    // Quem depende sai antes de quem o sustenta; entre iguais, o último a entrar é o primeiro a sair.
    const order = [...items].sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.applied!.at - a.applied!.at)
    for (const { id, revision, applied } of order) {
        const { done, whole, reasons, title } = await ownerTransaction(campaignId, userId, async (viewer, session) => {
            const item = (await loadItems(campaignId, session)).find((row) => row.id === id)
            if (!item?.applied) return { done: [] as Done[], whole: null, reasons: [] as string[], title: "" }
            const { title } = effective(item)
            // O pedido vale para o que o mestre viu: o que foi atualizado ou aprovado de novo enquanto isso não sai.
            if (item.revision !== revision || item.applied.batch !== applied!.batch) return { done: [] as Done[], whole: true, reasons: [historyConflict().message], title }
            return { ...(await withdrawOne(viewer, session, item)), title }
        })
        for (const run of done) await run()
        if (whole === null) continue
        if (!whole) result.withdrawn.push(id)
        result.kept.push(...reasons.map((reason) => ({ id, title, reason, whole })))
    }
    await notifyHistory(campaignId, userId)
    if (items.some((item) => item.kind === "event")) await factsChanged(campaignId, userId)
    return result
}

async function withdrawOne(viewer: JournalViewer, session: ClientSession, item: HistoryItem): Promise<{ done: Done[]; whole: boolean; reasons: string[] }> {
    const { campaignId } = viewer
    const { play, entry, node, current, state, added } = item.applied!
    const done: Done[] = []
    const reasons: string[] = []
    if (play) {
        const reason = await removePlay(viewer, session, item.id, play)
        if (reason) return { done, whole: true, reasons: [reason] }
        done.push(() => notifyPlay(campaignId, viewer.ownerId))
    }
    // O vínculo do plano sai antes da entrada a que ele aponta.
    if (node || current || added) reasons.push(...(await withdrawPlan(viewer, session, { node, current, added }, item, done)))
    if (entry) {
        const { run, reason } = await withdrawEntry(viewer, session, item, entry)
        if (run) done.push(run)
        if (reason) reasons.push(reason)
    }
    if (state) {
        let changed = false
        await setStateDraft(viewer, session, (now) => {
            const back = (key: keyof typeof state) => {
                if (now[key] === state[key].after) return state[key].before
                changed = true
                return now[key]
            }
            return { situation: back("situation"), pendingDecision: back("pendingDecision") }
        })
        if (changed) reasons.push("A situação atual foi editada depois e ficou como está.")
        done.push(() => stateDrafted(viewer))
    }
    await writeItem(campaignId, item, { status: "pending", applied: null, update: null }, session)
    await auditHistory(viewer.userId, campaignId, { action: "retirar", kind: item.kind, kept: reasons.length }, session)
    return { done, whole: false, reasons }
}

/** A sessão só sai se ninguém mexeu nela: com análise, gravação ou anotação, já é trabalho do mestre. */
async function removePlay({ campaignId }: JournalViewer, session: ClientSession, itemId: string, { id, revision }: { id: string; revision: number }): Promise<string | null> {
    const doc = await plays().findOne({ _id: id, campaignId }, { session })
    if (!doc) return null
    if (doc.analysisId || doc.analyze) return "A sessão já foi analisada e ficou como está."
    if (doc.revision !== revision || doc.recordings.length || (await playNotes().findOne({ campaignId, playId: id }, { session, projection: { _id: 1 } }))) return "A sessão foi mudada depois e ficou como está."
    const events = (await loadItems(campaignId, session)).some((row) => row.kind === "event" && row.applied && effective(row).session === itemId)
    if (events) return "Ainda há acontecimentos aprovados nesta sessão. Retire-os antes."
    await plays().deleteOne({ _id: id, campaignId, revision }, { session })
    return null
}

async function withdrawEntry(viewer: JournalViewer, session: ClientSession, item: HistoryItem, { id, made, created, revision }: NonNullable<NonNullable<HistoryItem["applied"]>["entry"]>): Promise<{ run?: Done; reason?: string }> {
    const { campaignId } = viewer
    const doc = await liveEntry(campaignId, id, session)
    if (!doc) return {}
    const untouched = created && revision === doc.revision
    const [other, analysed] = await Promise.all([
        historyItems().findOne({ _id: { $ne: item.id }, campaignId, "applied.entry.id": id }, { session, projection: { _id: 1 } }),
        analysisItems().findOne({ campaignId, "applied.entryId": id }, { session, projection: { _id: 1 } }),
    ])
    if (untouched && !other && !analysed) {
        const gone = await deleteEntryIn(viewer, session, id, doc.revision)
        return { run: () => entryDeleted(viewer, gone) }
    }
    const fields = fieldsOf(doc)
    const next = { ...withdraw(fields, made), ...(other || analysed ? { happened: fields.happened, timeline: fields.timeline } : {}) }
    const run = JSON.stringify(next) === JSON.stringify(fields) ? undefined : await saveFields(viewer, session, doc, next, null)
    if (untouched && run) {
        // Quem ainda sustenta a entrada passa a responder por ela.
        if (other) await historyItems().updateOne({ _id: other._id }, { $set: { "applied.entry.created": true, "applied.entry.revision": doc.revision + 1 } }, { session })
        else if (analysed) await analysisItems().updateOne({ _id: analysed._id }, { $set: { "applied.created": true, "applied.revision": doc.revision + 1 } }, { session })
    }
    if (!isIntact(fields.body, made)) return { run, reason: "O texto foi editado depois no diário e ficou como está." }
    return { run, ...(created ? { reason: "A entrada foi mudada depois: saiu só o que a importação tinha escrito." } : {}) }
}

async function withdrawPlan(viewer: JournalViewer, session: ClientSession, { node, current, added }: Pick<NonNullable<HistoryItem["applied"]>, "node" | "current" | "added">, item: HistoryItem, done: Done[]): Promise<string[]> {
    const { campaignId } = viewer
    const doc = await loadPlan(campaignId, session)
    if (!doc) return []
    const content = contentOf(doc)
    const { byId, subtreeOf } = planTree(content)
    const commands: PlanCommand[] = []
    const reasons: string[] = []
    if (node && byId.get(node.id)?.entryId === node.after) {
        const lived = node.before ? await livedEntries(campaignId, { nodes: content.nodes.map((row) => (row.id === node.id ? { ...row, entryId: node.before } : row)) }, session) : new Set<string>()
        commands.push({ type: "update", id: node.id, changes: { entryId: node.before && lived.has(node.before) ? node.before : null } })
    }
    if (current) {
        if (content.currentNodeId === current.after) commands.push({ type: "set-current", id: current.before && byId.has(current.before) ? current.before : null })
        else reasons.push("O ponto atual do plano mudou depois e ficou como está.")
    }
    if (added?.length) {
        const { chapters, next } = effective(item)
        // Como a aprovação os deixou, campo a campo. Só a posição entre os irmãos muda sem ser trabalho do mestre.
        const written = new Map((next ? applyEdit(EMPTY_PLAN, nextCommands({ chapters, next }, added)).nodes : []).map((row) => [row.id, row]))
        const own = new Set(added)
        const filter = { campaignId, _id: { $in: added } }
        const [nights, books, played, preparing] = await Promise.all([
            sessionPreps().find(filter, { session, projection: { _id: 1 } }).toArray(),
            chapterPreps().find(filter, { session, projection: { _id: 1 } }).toArray(),
            plays().find({ campaignId, sessionId: { $in: added } }, { session, projection: { sessionId: 1 } }).toArray(),
            // "Preparar tudo para jogar" grava a rodada antes de o roteiro existir (DND-138).
            readyRuns().find(filter, { session, projection: { _id: 1 } }).toArray(),
        ])
        // A importação não cria caminhos nem exigências: se algo aponta para o item, foi ligado depois, e removê-lo apagaria a ligação.
        const used = new Set([
            ...[...nights, ...books, ...preparing].map((row) => row._id),
            ...played.map((row) => row.sessionId),
            ...content.paths.flatMap((path) => [path.from, path.to]),
            ...content.nodes.flatMap((row) => [...row.requires.flatMap((group) => group.nodeIds), ...(row.milestone?.choices ?? []).map((choice) => choice.targetId)]),
            content.currentNodeId,
        ])
        const intact = (id: string) => {
            const was = written.get(id)
            return was !== undefined && !used.has(id) && isDeepStrictEqual({ ...byId.get(id)!, order: 0 }, { ...was, order: 0 })
        }
        // Da sessão para o capítulo: um capítulo só sai se tudo o que está nele também sai.
        for (const id of [...added].reverse()) {
            if (!byId.has(id)) continue
            if (subtreeOf(id).every((row) => own.has(row.id) && intact(row.id))) {
                if (!commands.some((row) => row.type === "remove" && row.id === id)) commands.push({ type: "remove", id })
            } else reasons.push(`“${byId.get(id)!.title}” foi mudado ou usado depois e continua no plano.`)
        }
    }
    if (commands.length) await editHistoryPlan(viewer, session, doc, commands, { plan: doc.revision, state: 0 }, done)
    return reasons
}
