import mongoose, { type ClientSession } from "mongoose"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { nameKey } from "../../journal/aliases"
import { readDate } from "../../history/chronology"
import { HISTORY_FAILURES, isOpen, type HistoryChoice, type HistoryKind } from "../../history/constants"
import { itemTarget, targetItem } from "../../history/identity"
import { CHOSEN_VERSION } from "../../history/notes"
import type { HistoryCommand, HistoryEdit, HistoryStartInput } from "../../history/schema"
import { effective, type HistoryContent, type HistoryItem } from "../../history/types"
import { LOST, lostTo, sessionPlaces } from "../../history/view"
import { histories, type HistoryDoc } from "../../models/history"
import { loadRecords, recordOf } from "../analysis/records"
import { loadViewer } from "../journal/visibility"
import { requireWritable, type Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { contentOf } from "../plan/plan"
import { countRequest, countResume, countSuggestions, runsCancelled } from "../preparation-telemetry"
import { loadPlan } from "./apply-plan"
import { goneNotes, historyConflict, historyMissing, loadItems, requireNotes, writeItem } from "./items"
import { auditHistory, notifyHistory } from "./realtime"
import { configOf, loadPlays } from "./sources"
import { wakeHistory } from "./wake"

/** Decisões do mestre sobre a reconstrução (DND-145). Nada daqui muda o diário, as partidas ou o plano. */
const runConflict = () => new DomainError(409, "A reconstrução mudou em outra janela. Confira como ela está agora e tente de novo.", "REVISION_CONFLICT")

async function requireAgent() {
    const { settings } = await loadCampaignStructurer()
    if (!(await structurerAvailability(settings)).available) throw new DomainError(409, HISTORY_FAILURES.unavailable, "AI_UNAVAILABLE")
}
const begin = (master: Master, stage: "read" | "future") => {
    const now = Date.now()
    return { state: "running" as const, attempts: 0, next: now, startedAt: now, updatedAt: now, instance: instance(), ownerId: master.userId, progress: { stage, done: 0, total: 1 } }
}
async function announce(master: Master, action: string, details: Record<string, unknown> = {}) {
    await auditHistory(master.userId, master.campaignId, { action, ...details })
    await notifyHistory(master.campaignId, master.userId)
}

/** Primeira rodada, ou outra por cima da mesma proposta: o que o mestre decidiu continua. */
export async function startHistory(master: Master, revision: number, input: HistoryStartInput) {
    await requireAgent()
    const { campaignId } = master
    const config = await configOf(campaignId, input)
    if (revision === 0) {
        const doc: HistoryDoc = { _id: campaignId, config, mode: "build", revision: 1, generation: 1, round: 1, gaps: [], missing: 0, trimmed: 0, ...begin(master, "read") }
        // Duas janelas começando ao mesmo tempo: só a primeira vale.
        await histories().insertOne(doc).catch((error: unknown) => {
            throw (error as { code?: number }).code === 11000 ? runConflict() : error
        })
    } else {
        const saved = await histories().updateOne({ _id: campaignId, revision, state: { $ne: "running" } }, { $set: { ...begin(master, "read"), mode: "build", config }, $inc: { revision: 1, generation: 1, round: 1 }, $unset: { failure: 1, claim: 1, until: 1 } })
        if (!saved.matchedCount) throw runConflict()
    }
    countRequest("history.run")
    wakeHistory()
    await announce(master, "iniciar", { materials: config.materials.length, journal: config.journal, plays: config.plays.length, analyses: config.analyses.length, notes: config.notes.length })
}

/** Sugerir a próxima preparação: só depois que o mestre confirmou onde o grupo está. */
export async function startFuture(master: Master, revision: number) {
    await requireAgent()
    if (!(await loadItems(master.campaignId)).some((item) => item.kind === "point" && item.status === "approved")) throw new DomainError(409, "Confirme primeiro o ponto atual da campanha.", "POINT_REQUIRED")
    const saved = await histories().updateOne({ _id: master.campaignId, revision, state: { $ne: "running" } }, { $set: { ...begin(master, "future"), mode: "future" }, $inc: { revision: 1, generation: 1, round: 1 }, $unset: { failure: 1, claim: 1, until: 1 } })
    if (!saved.matchedCount) throw runConflict()
    countRequest("history.run")
    wakeHistory()
    await announce(master, "sugerir")
}

/** Continua de onde parou: o que já foi respondido não é pedido de novo. */
export async function retryHistory(master: Master, revision: number) {
    await requireAgent()
    const before = await histories().findOne({ _id: master.campaignId }, { projection: { mode: 1 } })
    const saved = await histories().updateOne({ _id: master.campaignId, revision, state: { $in: ["failed", "canceled"] } }, { $set: begin(master, before?.mode === "future" ? "future" : "read"), $inc: { revision: 1, generation: 1 }, $unset: { failure: 1, claim: 1, until: 1 } })
    if (!saved.matchedCount) throw runConflict()
    countResume("history.run", "master")
    wakeHistory()
    await announce(master, "continuar")
}

export async function cancelHistory(master: Master) {
    const saved = await histories().updateOne({ _id: master.campaignId, state: "running" }, { $set: { state: "canceled", updatedAt: Date.now() }, $inc: { revision: 1, generation: 1 }, $unset: { claim: 1, until: 1 } })
    if (!saved.matchedCount) return
    runsCancelled("history.run")
    await announce(master, "parar")
}

/* ------------------------------------------------------------------ itens */

const EDITABLE: Record<HistoryKind, readonly (keyof HistoryEdit)[]> = {
    session: ["title", "text", "date", "node"],
    event: ["title", "text", "session", "involved", "node"],
    entity: ["title", "text", "entity"],
    contradiction: [],
    point: ["title", "text", "node", "loose"],
    next: ["title", "text", "chapters", "next"],
}
const wrong = (message: string) => new DomainError(400, message, "INVALID_REFERENCE")
const decided = () => new DomainError(409, "Este item já foi decidido. Retire-o ou reabra-o antes de mudar.", "INVALID_STATE")

async function editOf(campaignId: string, item: HistoryItem, { date, ...changes }: HistoryEdit, items: readonly HistoryItem[], session: ClientSession): Promise<Partial<HistoryContent>> {
    if ([...Object.keys(changes), ...(date === undefined ? [] : ["date"])].some((key) => !EDITABLE[item.kind].includes(key as keyof HistoryEdit))) throw wrong("Este item não tem este campo.")
    const alive = (id: string, kind: HistoryKind) => items.some((row) => row.id === id && row.kind === kind && row.status !== "rejected")
    if (changes.session && !alive(changes.session, "session")) throw wrong("A sessão escolhida não está mais na proposta.")
    if (changes.involved?.some((id) => !alive(id, "entity"))) throw wrong("Alguém citado não está mais na proposta.")
    if (changes.node) {
        const node = contentOf(await loadPlan(campaignId, session)).nodes.find((row) => row.id === changes.node)
        if (!node || (item.kind === "session" && node.kind !== "session")) throw wrong("O item do plano escolhido não existe mais.")
    }
    const read = date === undefined ? null : readDate(date, Date.now())
    return { ...changes, ...(read ? { when: read.when, at: read.at } : {}) }
}

/** Os dois lados estão no mesmo texto: a versão escolhida fica escrita no fim, à vista do mestre. */
const withVersion = (text: string, chosen: string | null) => {
    const bare = text.replace(CHOSEN_VERSION, "")
    return chosen && !nameKey(bare).includes(nameKey(chosen)) ? `${bare}${bare ? "\n\n" : ""}Versão que vale: ${chosen.replace(/\s+/g, " ")}` : bare
}
async function choose(campaignId: string, item: HistoryItem, choice: HistoryChoice | null, items: readonly HistoryItem[], session: ClientSession) {
    const [a, b] = item.machine.sides!
    const [left, right] = [items.find((row) => row.id === a.item), items.find((row) => row.id === b.item)]
    const loser = choice === "a" ? right : choice === "b" ? left : undefined
    const touched = [left, right].filter((row): row is HistoryItem => row !== undefined)
    // O que já está no diário não muda por aqui.
    if (loser?.status === "approved" || (choice === "unsure" && touched.some((row) => row.status === "approved" && !row.applied?.uncertain))) throw new DomainError(409, "Um dos lados já foi aprovado. Retire-o antes de decidir de outro jeito.", "INVALID_STATE")
    const only = touched.length === 1 ? touched[0]! : null
    for (const row of touched) {
        const change: Partial<HistoryItem> = {}
        if (row === loser && !only && isOpen(row.status)) change.status = "rejected"
        // Mudou de ideia: o lado que tinha perdido volta para a revisão.
        else if (row !== loser && row.status === "rejected" && (item.choice === "a" || item.choice === "b")) change.status = "pending"
        if (only && isOpen(row.status)) {
            const { text } = effective(row)
            const next = withVersion(text, choice === "a" ? a.text : choice === "b" ? b.text : null)
            if (next !== text) change.edit = { ...row.edit, text: next }
        }
        if (Object.keys(change).length) await writeItem(campaignId, row, change, session)
    }
    await writeItem(campaignId, item, { choice, status: choice === null ? "pending" : "approved" }, session)
}

async function retarget(campaignId: string, item: HistoryItem, target: string, items: readonly HistoryItem[], session: ClientSession) {
    if (item.kind !== "entity" && item.kind !== "event") throw wrong("Este item não se refere a um registro.")
    if (!isOpen(item.status) && item.status !== "known") throw decided()
    let to = target
    const pointed = targetItem(target)
    if (pointed) {
        const other = items.find((row) => row.id === pointed)
        if (item.kind !== "entity" || !other || other.kind !== "entity" || other.id === item.id || other.status === "rejected") throw wrong("Este nome não está mais na proposta.")
        // Sempre direto a quem é: um apelido nunca aponta para outro apelido.
        if (targetItem(other.target)) throw wrong("Este nome já é outro nome de alguém. Escolha a pessoa principal.")
        if (items.some((row) => row.id !== item.id && row.target === itemTarget(item.id))) throw wrong("Outros nomes já foram ligados a este. Escolha o contrário, ou mude-os antes.")
        if (other.target && other.target !== "new") to = other.target
    }
    if (to !== "new" && !targetItem(to)) {
        const record = recordOf(await loadRecords(campaignId, null, session), to)
        if (!record || (record.kind === "event") !== (item.kind === "event") || (item.kind === "event" && !record.entry)) throw wrong("O registro escolhido não existe mais.")
        to = record.id
    }
    await writeItem(campaignId, item, { target: to, chosen: true, status: item.status === "known" ? "pending" : item.status }, session)
}

/** Posição da sessão depois de outra: em geral só ela muda; com duas vizinhas empatadas, todas são numeradas de novo. */
function placeAfter(item: HistoryItem, at: number, shown: readonly { id: string }[], items: readonly HistoryItem[]): Map<string, number> {
    const slots = items.filter((row) => row.id !== item.id && row.kind === "session" && row.status !== "rejected").map((row) => effective(row).order).sort((a, b) => a - b)
    const [low, high] = [slots[at], slots[at + 1]]
    const order = low === undefined ? (high ?? 0) - 1 : high === undefined ? low + 1 : (low + high) / 2
    if (order !== low && order !== high) return new Map([[item.id, order]])
    const ids = shown.map((row) => row.id)
    ids.splice(at + 1, 0, item.id)
    return new Map(ids.map((id, index) => [id, index]))
}
const shownWithout = async (campaignId: string, item: HistoryItem, items: readonly HistoryItem[]) =>
    sessionPlaces(items.filter((row) => row.id !== item.id), Date.now(), new Map((await loadPlays(campaignId)).map((play) => [play._id, play.startedAt])))
async function writePlaces(campaignId: string, item: HistoryItem, edit: Partial<HistoryContent>, places: ReadonlyMap<string, number>, items: readonly HistoryItem[], session: ClientSession) {
    for (const [id, order] of places) {
        const row = items.find((other) => other.id === id)!
        if (id !== item.id && effective(row).order !== order) await writeItem(campaignId, row, { edit: { ...row.edit, order } }, session)
    }
    await writeItem(campaignId, item, { edit: { ...item.edit, ...edit, order: places.get(item.id)! } }, session)
}

async function move(campaignId: string, item: HistoryItem, after: string | null, items: readonly HistoryItem[], session: ClientSession) {
    if (item.kind !== "session") throw wrong("Só sessões mudam de lugar.")
    if (!isOpen(item.status)) throw decided()
    if (effective(item).when?.precision === "day") throw new DomainError(409, "Esta sessão tem a data exata, e é ela que diz o lugar. Mude a data.", "INVALID_STATE")
    const shown = await shownWithout(campaignId, item, items)
    const at = after === null ? -1 : shown.findIndex((row) => row.id === after)
    if (after !== null && at < 0) throw historyMissing()
    await writePlaces(campaignId, item, {}, placeAfter(item, at, shown, items), items, session)
}

/** A data que o mestre escreveu leva a sessão ao lugar dela, inclusive entre as que só têm data aproximada. */
async function edit(campaignId: string, item: HistoryItem, changes: HistoryEdit, items: readonly HistoryItem[], session: ClientSession) {
    const next = await editOf(campaignId, item, changes, items, session)
    const { at } = next
    if (item.kind !== "session" || typeof at !== "number") return void (await writeItem(campaignId, item, { edit: { ...item.edit, ...next } }, session))
    const shown = await shownWithout(campaignId, item, items)
    await writePlaces(campaignId, item, next, placeAfter(item, shown.filter((row) => row.at <= at).length - 1, shown, items), items, session)
}

export async function commandHistory(master: Master, command: HistoryCommand) {
    requireWritable(master)
    const { campaignId } = master
    let discarded = 0
    await mongoose.connection.transaction(async (session) => {
        // O Mongo pode repetir a transação: a conta recomeça com ela.
        discarded = 0
        const items = await loadItems(campaignId, session)
        const find = ({ id, revision }: { id: string; revision: number }) => {
            const item = items.find((row) => row.id === id)
            if (!item) throw historyMissing()
            if (item.revision !== revision) throw historyConflict()
            return item
        }
        if (command.type === "status") {
            for (const item of command.items.map(find)) {
                if (item.status === command.status) continue
                if (item.status === "approved" || item.status === "known") throw decided()
                if (command.status !== "rejected" && lostTo(item, items)) throw new DomainError(409, LOST, "CONTRADICTION")
                await writeItem(campaignId, item, { status: command.status }, session)
                if (command.status === "rejected") discarded++
            }
            return
        }
        const item = find(command.item)
        requireNotes(item, items, await goneNotes(await loadViewer(campaignId, master.userId, session), items, session))
        switch (command.type) {
            case "edit":
                if (!isOpen(item.status)) throw decided()
                return edit(campaignId, item, command.changes, items, session)
            case "reset":
                if (item.kind === "contradiction") return choose(campaignId, item, null, items, session)
                if (!isOpen(item.status)) throw decided()
                await writeItem(campaignId, item, { edit: null }, session)
                return
            case "target":
                return retarget(campaignId, item, command.target, items, session)
            case "choose":
                if (item.kind !== "contradiction" || item.status === "rejected") throw wrong("Esta contradição não está mais na proposta.")
                return choose(campaignId, item, command.choice, items, session)
            case "move":
                return move(campaignId, item, command.after, items, session)
            case "dismiss":
                if (!item.update) throw historyConflict()
                // As fontes de agora ficam guardadas, para a mesma mudança não voltar na próxima rodada.
                await writeItem(campaignId, item, { update: null, sources: item.update.sources }, session)
                discarded++
        }
    })
    countSuggestions("history", "discarded", discarded)
    await announce(master, command.type)
}
