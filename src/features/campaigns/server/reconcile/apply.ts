import { DomainError } from "@/lib/api/route"
import { reconcileApplications, reconcileItems, type ReconcileChange } from "../../models/reconcile"
import type { PlanCommand } from "../../plan/schema"
import { planTree } from "../../plan/tree"
import { HOLD_LABELS } from "../../reconcile/constants"
import { subjectLabel, usable, writeBrief, writeNode, writeScript, type Fields } from "../../reconcile/patch"
import type { applySchema } from "../../reconcile/schema"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { countItems, measurePreparation } from "../preparation-telemetry"
import { rewritten } from "../session-prep/edit"
import type { z } from "zod"
import { nextOf, rowId, type View } from "./board"
import { inCycle, type Acted } from "./cycle"
import { reconcileConflict } from "./queue"
import { auditReconcile } from "./realtime"
import { holdRequests } from "./requests"
import { settle } from "./review"
import { holdFacts, loadReconcileSource } from "./source"
import { isDone, once, shelve, Writer, wrote } from "./write"

/**
 * Aplica o que o mestre aceitou (DND-134), numa transação só: confere tudo de novo e grava tudo ou nada. Só o texto dos itens escolhidos
 * muda; a história vivida, o plano original e a cena publicada nunca entram aqui.
 */
const pick = (fields: Fields, keys: readonly string[]): Fields => Object.fromEntries(keys.flatMap((key) => (key in fields ? [[key, fields[key]!]] : [])))

function ready(view: View | undefined, stamp: string) {
    if (!view || view.stamp !== stamp) throw reconcileConflict()
    const { target, item } = view
    const named = target.title ? `“${target.title}”` : "Um item"
    if (target.hold) throw new DomainError(409, `${named} não pode mudar agora: ${HOLD_LABELS[target.hold].toLowerCase()}. Tire-o da lista e aplique o resto.`, "ITEM_HELD")
    if (item?.state !== "accepted" || view.outdated || view.clashes.length) throw new DomainError(409, `${named} mudou depois da proposta. Confira antes de aplicar.`, "ITEM_CHANGED")
    if (item.action === "archive" && !target.archivable) throw new DomainError(409, `${named} tem algo que não pode mudar agora e não pode ser arquivada.`, "ITEM_HELD")
    return { view, item }
}

/** Até onde a aplicação foi nos lugares que ela tocou: se levou tudo o que tinha proposta, e quantos itens fixados ficaram como estavam. */
function reachOf(views: ReadonlyMap<string, View>, rows: readonly { view: View }[]) {
    const places = new Set(rows.map(({ view }) => view.target.placeId))
    const chosen = new Set(rows.map(({ view }) => view.target.id))
    const near = [...views.values()].filter(({ target, pending }) => places.has(target.placeId) && pending.length > 0)
    return {
        // "Continua servindo" não muda nada: deixá-lo de fora não é aplicar só uma parte.
        whole: near.every(({ target, item }) => target.hold !== null || !item || !["adapt", "archive"].includes(item.action) || chosen.has(target.id)),
        fixed: near.filter(({ target: { hold } }) => hold === "locked" || hold === "protected").length,
    }
}

export async function applyItems(master: Master, operation: string, input: z.output<typeof applySchema>): Promise<Acted | null> {
    const run = () => measurePreparation("reconcile.apply_part", () => apply(master, operation, input), { skip: (value) => !value, as: (value) => (value!.whole ? "reconcile.apply_all" : "reconcile.apply_part") })
    const { value: done, acted } = await inCycle(master.campaignId, run, (value) => value)
    if (!done) return null
    countItems("reconcile", "preserved", done.fixed)
    await wrote(done.viewer, done.written)
    return acted
}

async function apply(master: Master, operation: string, { items }: z.output<typeof applySchema>) {
    const { campaignId, userId } = master
    return once(
        campaignId,
        operation,
        ownerTransaction(campaignId, userId, async (viewer, session) => {
            if (await isDone(campaignId, operation, session)) return null
            // O que aconteceu e a preparação, na mesma revisão: uma proposta sobre um fato já corrigido não entra.
            const loaded = await loadReconcileSource(campaignId, session)
            const rows = items.map(({ id, stamp }) => ready(loaded.views.get(id), stamp))
            const marks = new Set(rows.flatMap(({ view }) => view.pending.map((cause) => cause.mark)))
            const causes = [...marks].map((mark) => loaded.affects.info.get(mark)!)
            await holdFacts(campaignId, causes.flatMap((cause) => cause.sources), session)
            await holdRequests(campaignId, causes.flatMap((cause) => cause.request?.id ?? []), session)
            const writer = new Writer(viewer, session, operation, "reconcile")
            const { content } = loaded.board
            const changes: ReconcileChange[] = []
            const updates = new Map<string, Extract<PlanCommand, { type: "update" }>["changes"]>()
            const archived: string[] = []

            for (const { view, item } of rows) {
                const { target, now } = view
                const own = { targetId: target.id, label: subjectLabel(target.subject), title: target.title, placeId: target.placeId, marks: view.pending.map((cause) => cause.mark) }
                if (item.action === "keep") changes.push({ ...own, type: "settled" })
                else if (item.action === "archive" && target.kind === "node") {
                    archived.push(target.id)
                    changes.push({ ...own, type: "archived" })
                } else if (item.action === "archive") {
                    const { blocks } = await writer.script(target.placeId)
                    const block = blocks.find((row) => row.id === target.id)!
                    if (block.content.kind === "encounter") await shelve(viewer, content, blocks, target.id, operation, session)
                    await writer.swap(target.placeId, target.id, (row) => ({ ...row, removed: true, suggestion: null }))
                    changes.push({ ...own, type: "removed", was: { edited: block.edited, suggestion: block.suggestion } })
                } else {
                    const after = usable(target.subject, nextOf(item))
                    if (!after) throw new DomainError(400, `O texto de “${target.title}” não cabe mais nas regras deste item. Edite a proposta.`, "INVALID_DECISION")
                    const change = { ...own, type: "text" as const, kind: target.kind, before: pick(now, Object.keys(after)), after }
                    if (target.subject.kind === "node") {
                        // O marco e o resumo vão juntos: a mudança é do item inteiro, com os campos que não mudaram iguais.
                        updates.set(target.id, { ...updates.get(target.id), ...writeNode(target.subject.node, after)! })
                        changes.push(change)
                    } else if (target.subject.kind === "brief") {
                        const { block } = target.subject
                        const brief = updates.get(target.nodeId)?.brief ?? content.nodes.find((node) => node.id === target.nodeId)!.brief
                        updates.set(target.nodeId, { ...updates.get(target.nodeId), brief: brief.map((row) => (row.id === block.id ? writeBrief(block, after)! : row)) })
                        changes.push(change)
                    } else {
                        const next = writeScript(target.subject.content, after)!
                        const block = loaded.board.blocks.find((row) => row.id === target.id)!
                        await writer.swap(target.placeId, target.id, (row, editing) => rewritten(editing, row, next))
                        changes.push({ ...change, was: { edited: block.edited, alerts: block.alerts } })
                    }
                }
            }
            for (const id of archived) {
                const target = loaded.targets.get(id)!
                const sessionId = target.scene ? content.nodes.find((node) => node.id === id)?.parentId : null
                const inSession = content.nodes.find((node) => node.id === sessionId)?.kind === "session"
                // Guardada já com o que esta mesma aplicação mudou nela.
                const blocks = inSession ? (await writer.script(sessionId!)).blocks : []
                await shelve(viewer, { ...content, nodes: content.nodes.map((node) => (updates.has(node.id) ? ({ ...node, ...updates.get(node.id) } as typeof node) : node)) }, blocks, id, operation, session, archived)
            }
            const written = await writer.save([...[...updates].map(([id, changes]): PlanCommand => ({ type: "update", id, changes })), ...archived.map((id): PlanCommand => ({ type: "remove", id }))])
            const at = Date.now()
            for (const change of changes) await settle(campaignId, change.targetId, change.marks, "applied", operation, session)
            await reconcileItems().updateMany({ _id: { $in: items.map((row) => rowId(campaignId, row.id)) } }, { $set: { state: "applied", application: operation, updatedAt: at }, $inc: { revision: 1 } }, { session })
            await reconcileApplications().insertOne(
                { _id: operation, campaignId, kind: "apply", changes, planVersion: written.planVersion, sessionVersions: written.sessions.flatMap(({ sessionId, version }) => (version === null ? [] : [{ sessionId, version }])), at, by: userId, undone: null },
                { session },
            )
            const count = (type: ReconcileChange["type"]) => changes.filter((row) => row.type === type).length
            await auditReconcile(userId, campaignId, { action: "aplicar", adaptados: count("text"), arquivados: count("archived") + count("removed"), mantidos: count("settled") }, session)
            // Uma cena arquivada leva o que estava nela.
            const tree = planTree(content)
            const chosen = new Set(items.map((row) => row.id))
            const gone = new Set(archived.flatMap((id) => tree.subtreeOf(id).map((node) => node.id)))
            const rest = [...loaded.views.values()].filter(({ target }) => !chosen.has(target.id) && !gone.has(target.nodeId))
            return { viewer, written, solved: rows.map((row) => row.view), rest, ...reachOf(loaded.views, rows) }
        }),
    )
}
