import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { reconcileGuards, reconcileItems, type ReconcileItemDoc } from "../../models/reconcile"
import { RECONCILE_LIMITS as L } from "../../reconcile/constants"
import { usable } from "../../reconcile/patch"
import type { DecideInput } from "../../reconcile/schema"
import type { Target } from "../../reconcile/types"
import { ownerTransaction } from "../journal/entries"
import type { Master } from "../materials/access"
import { countSuggestions, measurePreparation } from "../preparation-telemetry"
import { inputOf, isMine, loadBoard, rowId, viewsOf, type View } from "./board"
import { inCycle, type Acted, type Solved } from "./cycle"
import { reconcileConflict } from "./queue"
import { auditReconcile, notifyReconcile } from "./realtime"
import { loadReconcileSource } from "./source"

/** Decisões do mestre sobre cada item (DND-134). Nada da preparação muda aqui: só a aplicação grava. */
const wrong = (message: string) => new DomainError(400, message, "INVALID_DECISION")

/** Marca as causas de um item como tratadas. O que passar do limite, do mais antigo, sai: são fatos que já mudaram. */
export async function settle(campaignId: string, targetId: string, marks: readonly string[], by: "kept" | "applied", application: string | null, session: ClientSession) {
    const at = Date.now()
    await reconcileGuards().updateOne(
        { _id: rowId(campaignId, targetId) },
        { $push: { settled: { $each: marks.map((mark) => ({ mark, by, application, at })), $slice: -L.items } }, $set: { updatedAt: at }, $inc: { revision: 1 }, $setOnInsert: { campaignId, targetId, protected: false } },
        { upsert: true, session },
    )
}

function accepted(view: View, input: Extract<DecideInput, { action: "accept" }>, targets: ReadonlyMap<string, Target>): Partial<ReconcileItemDoc> {
    const { target, item, now } = view
    const named = target.title ? `“${target.title}”` : "Este trecho"
    if (target.hold || !view.pending.length) throw reconcileConflict()
    if (input.fields) {
        // O mestre viu o texto de agora e escreveu o final: a proposta passa a partir dele.
        const edit = usable(target.subject, input.fields)
        if (!edit) throw wrong(`O texto de ${named} não cabe nas regras deste item. Confira o tamanho e os campos obrigatórios.`)
        if (!Object.keys(edit).length) throw wrong(`${named} ficaria igual a como está. Para isso, mantenha o original.`)
        return { action: "adapt", edit, base: now, input: inputOf(view), marks: view.pending.map((cause) => cause.mark), state: "accepted" }
    }
    if (!item || item.action === "none") throw wrong(`${named} ainda não tem uma proposta.`)
    if (view.outdated) throw new DomainError(409, `O que aconteceu mudou desde a proposta de ${named}. Peça uma nova.`, "ITEM_CHANGED")
    if (view.clashes.length) throw new DomainError(409, `${named} mudou depois da proposta. Escolha o texto que fica.`, "ITEM_CHANGED")
    if (input.items.length > 1 && item.action !== "keep" && isMine(view, targets)) throw wrong(`${named} foi escrito por você: aceite a mudança dele em separado.`)
    return { state: "accepted", ...(view.takes ? { takes: view.takes } : {}) }
}

/** Veio da IA, e não do próprio mestre. */
const proposed = ({ item }: View) => Boolean(item && item.action !== "none" && (item.action !== "adapt" || Object.keys(item.fields).length))

export async function decide(master: Master, operation: string, input: DecideInput): Promise<Acted | null> {
    const run = () => measurePreparation("reconcile.decide", () => record(master, operation, input), { skip: ({ changed }) => !changed })
    // Aceitar ou recusar uma proposta não tira a pendência: só manter e proteger tiram.
    const clears = input.action === "keep" || input.action === "protect"
    const { value, acted } = clears ? await inCycle(master.campaignId, run, ({ changed }) => changed) : { value: await run(), acted: null }
    const { changed, suggested } = value
    if (!changed) return null
    if (input.action === "accept") countSuggestions("reconcile", input.fields ? "adjusted" : "accepted", suggested)
    if (input.action === "reject") countSuggestions("reconcile", "discarded", suggested)
    await auditReconcile(master.userId, master.campaignId, { action: input.action, items: input.items.length })
    await notifyReconcile(master.campaignId, master.userId, ["keep", "reopen", "protect", "unprotect"].includes(input.action))
    return acted
}

/** `changed`: os itens decididos e os outros, como estavam; nulo se o pedido já valia. `suggested`: quantos dos itens decididos tinham uma proposta da IA. */
async function record(master: Master, operation: string, input: DecideInput): Promise<{ changed: Solved | null; suggested: number }> {
    const { campaignId, userId } = master
    // O que aconteceu é lido fora da transação; o que se decide, dentro dela.
    const { affects } = await loadReconcileSource(campaignId)
    return ownerTransaction(campaignId, userId, async (_viewer, session) => {
        const loaded = await loadBoard(campaignId, session)
        const views = viewsOf(loaded, affects)
        const rows = input.items.map(({ id, stamp }) => ({ id, stamp, view: views.get(id), item: loaded.items.get(id), guard: loaded.guards.get(id) }))
        if (rows.every((row) => row.item?.operation === operation || row.guard?.operation === operation)) return { changed: null, suggested: 0 }
        if (rows.some((row) => row.view?.stamp !== row.stamp)) throw reconcileConflict()
        for (const row of rows) {
            const view = row.view!
            const id = rowId(campaignId, row.id)
            const at = Date.now()
            const put = (set: Partial<ReconcileItemDoc>) => reconcileItems().updateOne({ _id: id }, { $set: { ...set, operation, updatedAt: at }, $inc: { revision: 1 } }, { session })
            const guard = (set: Record<string, unknown>) => reconcileGuards().updateOne({ _id: id }, { $set: { ...set, operation, updatedAt: at }, $inc: { revision: 1 }, $setOnInsert: { campaignId, targetId: row.id, ...("protected" in set ? {} : { protected: false }), ...("settled" in set ? {} : { settled: [] }) } }, { upsert: true, session })
            if (input.action === "accept") {
                const set = accepted(view, input, loaded.targets)
                if (view.item) await put(set)
                else {
                    const { base, input: read, marks, edit, state } = set as ReconcileItemDoc
                    // Sem proposta da IA, o mestre escreveu a dele. Uma já aplicada dá lugar a esta.
                    const doc: Omit<ReconcileItemDoc, "_id"> = { campaignId, targetId: row.id, kind: view.target.kind, base, input: read, marks, edit, state, action: "adapt", fields: {}, reason: "", evidence: [], earlier: [], revision: (row.item?.revision ?? 0) + 1, operation, updatedAt: at }
                    await reconcileItems().replaceOne({ _id: id }, doc, { upsert: true, session })
                }
            } else if (input.action === "reject") {
                if (!view.item) throw reconcileConflict()
                await put({ state: "rejected" })
            } else if (input.action === "reopen") {
                if (view.item && !view.kept.length) await put({ state: "open" })
                else await guard({ settled: (row.guard?.settled ?? []).filter((mark) => mark.by !== "kept") })
            } else if (input.action === "keep") {
                if (!view.pending.length) throw reconcileConflict()
                await settle(campaignId, row.id, view.pending.map((cause) => cause.mark), "kept", null, session)
                await guard({})
                if (view.item) await put({ state: "open" })
            } else {
                await guard({ protected: input.action === "protect" })
                if (view.item && input.action === "protect") await put({ state: "open" })
            }
        }
        const chosen = new Set(rows.map((row) => row.id))
        const changed = { solved: rows.map((row) => row.view!), rest: [...views.values()].filter(({ target }) => !chosen.has(target.id)) }
        return { changed, suggested: rows.filter(({ view }) => proposed(view!)).length }
    }).catch((error: { code?: number }) => {
        throw error.code === 11000 ? reconcileConflict() : error
    })
}
