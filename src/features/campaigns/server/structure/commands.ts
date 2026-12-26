import mongoose, { type ClientSession } from "mongoose"
import { loadCampaignStructurer, structurerAvailability } from "@/features/ai/server/campaign-structurer"
import { DomainError } from "@/lib/api/route"
import { JournalEntries } from "../../models/journal"
import { structures, type StructureDoc } from "../../models/structure"
import { samePlayTime, type PlayTime } from "../../format/budget"
import { PLAN_LIMITS } from "../../plan/constants"
import { isEssentialBeat, isSheet, MILESTONE_BEAT_LABELS, STRUCTURE_FAILURES } from "../../structure/constants"
import { editedSegment } from "../../structure/provenance"
import type { StructureCommand, StructureEdit, StructureStartInput } from "../../structure/schema"
import { milestonesIn, neededBy, promoted, timeIn } from "../../structure/timing"
import { effective, emptyContent, type StructureContent } from "../../structure/types"
import { loadRecords, recordOf } from "../analysis/records"
import { requireWritable, type Master } from "../materials/access"
import { instance } from "../materials/uploads"
import { savePlayTime } from "../defaults"
import { setHouseRules } from "../plan/house-rules"
import { changed } from "../realtime"
import { countRequest, countResume, countSuggestions, runsCancelled } from "../preparation-telemetry"
import { structureConflict, structureMissing, structureRunning } from "./access"
import { addItem, dropItem, loadItems, settleItem, writeItem, type StoredItem } from "./items"
import { operationOf } from "./job"
import { joinSheets } from "./join"
import { configOf } from "./queries"
import { newId, sheetPages } from "./reading"
import { identityOf } from "./survey"
import { auditStructure, notifyStructure } from "./realtime"
import { wakeStructure } from "./wake"

/** Decisões do mestre sobre a estruturação (DND-128). Toda gravação confere a revisão que ele viu. */

async function requireAgent() {
    const { settings } = await loadCampaignStructurer()
    if (!(await structurerAvailability(settings)).available) throw new DomainError(409, STRUCTURE_FAILURES.unavailable, "AI_UNAVAILABLE")
}
const knownOf = (items: readonly StoredItem[]): StructureDoc["known"] => items.map((item) => ({ id: item.id, kind: item.kind, section: item.section, title: effective(item).title, target: item.target, aliases: effective(item).aliases, ...(item.status !== "pending" || item.locked || item.edit ? { kept: true as const } : {}), ...(item.included ? { included: true as const } : {}) }))
/** Todo início diz quem o pediu: o de agora apaga o de antes. */
const begin = (by: string | null = null) => ({ state: "running" as const, by, attempts: 0, next: Date.now(), startedAt: Date.now(), updatedAt: Date.now(), progress: { stage: "read" as const, done: 0, total: 1 } })

async function announce(master: Master, action: string, details: Record<string, unknown> = {}) {
    await auditStructure(master.userId, master.campaignId, "ATUALIZAR", { action, ...details })
    await notifyStructure(master.campaignId, master.userId)
}

/** O previsto mudou por aqui: a campanha é avisada como em Configurações. A sala não usa isto e continua aberta. */
export const announceTime = ({ campaignId, userId }: Master, time: PlayTime) => changed(campaignId, userId, "ATUALIZAR", { defaults: time }, "changed", undefined, false)

/** Primeira rodada, ou outra por cima da mesma proposta. */
export async function startStructure(master: Master, revision: number, input: StructureStartInput, by?: string) {
    await requireAgent()
    const { campaignId, userId } = master
    const config = await configOf(campaignId, input)
    if (!config.materials.length && !config.idea) throw new DomainError(400, "Os materiais escolhidos não estão mais na biblioteca. Escolha outros ou escreva uma ideia.")
    const known = knownOf(await loadItems(campaignId))
    if (revision === 0) {
        const doc: StructureDoc = { _id: campaignId, instance: instance(), ownerId: userId, config, revision: 1, generation: 1, round: 1, known, gaps: [], trimmed: 0, contradictions: [], swapped: [], ...begin(by) }
        // Duas janelas começando ao mesmo tempo: só a primeira vale.
        await structures().insertOne(doc).catch((error: unknown) => {
            throw (error as { code?: number }).code === 11000 ? structureConflict() : error
        })
    } else {
        const saved = await structures().updateOne({ _id: campaignId, revision, state: { $ne: "running" } }, { $set: { ...begin(by), instance: instance(), ownerId: userId, config, known }, $inc: { revision: 1, generation: 1, round: 1 }, $unset: { failure: 1, redo: 1, claim: 1, until: 1, reviewedAt: 1, time: 1 } })
        if (!saved.matchedCount) throw structureConflict()
    }
    countRequest("structure.run")
    await setHouseRules(campaignId, config.houseRules)
    const { time } = input
    if (time && (await savePlayTime(campaignId, time))) await announceTime(master, time)
    wakeStructure()
    await announce(master, "iniciar", { materials: config.materials.length, idea: config.idea.length > 0, freedom: config.freedom })
}

/** Continua de onde parou: a proposta conhecida é a mesma, então o que já foi respondido não é pedido de novo. */
export async function retryStructure(master: Master, revision: number, by?: string) {
    await requireAgent()
    const saved = await structures().findOneAndUpdate({ _id: master.campaignId, revision, state: { $in: ["failed", "canceled"] } }, { $set: { ...begin(by), instance: instance(), ownerId: master.userId }, $inc: { revision: 1, generation: 1 }, $unset: { failure: 1, claim: 1, until: 1 } }, { projection: { redo: 1 } })
    if (!saved) throw structureConflict()
    countResume(operationOf(saved), "master")
    wakeStructure()
    await announce(master, "continuar")
}

/** `by`: só a execução que esta rodada da one-shot pediu. */
export async function cancelStructure(master: Master, by?: string) {
    const saved = await structures().findOneAndUpdate({ _id: master.campaignId, state: "running", ...(by ? { by } : {}) }, { $set: { state: "canceled", updatedAt: Date.now() }, $inc: { revision: 1, generation: 1 }, $unset: { claim: 1, until: 1 } }, { projection: { redo: 1 } })
    if (!saved) return
    runsCancelled(operationOf(saved))
    await announce(master, "parar")
}

export async function redoItem(master: Master, revision: number, id: string, guidance: string) {
    await requireAgent()
    const { campaignId } = master
    const item = (await loadItems(campaignId)).find((row) => row.id === id)
    if (!item) throw structureMissing()
    if (item.status !== "pending" || item.locked) throw new DomainError(409, "Só dá para refazer um item pendente e desbloqueado.", "INVALID_STATE")
    const saved = await structures().updateOne({ _id: campaignId, revision, state: { $ne: "running" } }, { $set: { ...begin(), instance: instance(), ownerId: master.userId, redo: { item: id, guidance } }, $inc: { revision: 1, generation: 1, round: 1 }, $unset: { failure: 1, claim: 1, until: 1 } })
    if (!saved.matchedCount) throw structureConflict()
    countRequest("structure.redo")
    wakeStructure()
    await announce(master, "refazer-item", { kind: item.kind })
}

const wrong = (message: string) => new DomainError(400, message, "INVALID_REFERENCE")
/** Textos do mestre viram trechos dele; o que ele não mudou continua com a origem que tinha. */
export function changesOf(item: Pick<StoredItem, "machine" | "edit">, changes: StructureEdit): Partial<StructureContent> {
    const before = effective(item)
    const { segments, motivation, conditions, choices, consequences, ...rest } = changes
    const next: Partial<StructureContent> = { ...rest }
    if (segments) next.segments = segments.map((text, i) => editedSegment(before.segments.find((row) => row.text === text) ?? before.segments[i], text))
    if (motivation !== undefined) next.motivation = motivation ? editedSegment(before.motivation ?? undefined, motivation) : null
    const clause = <T extends { id: string; text: string }>(list: StructureContent["conditions"], row: T) => ({ ...editedSegment(list.find((other) => other.id === row.id), row.text), id: row.id })
    if (conditions) next.conditions = conditions.map((row) => clause(before.conditions, row))
    if (consequences) next.consequences = consequences.map((row) => clause(before.consequences, row))
    if (choices) next.choices = choices.map((row) => ({ ...clause(before.choices, row), target: row.target }))
    return next
}

/** O que a edição aponta precisa existir na proposta ou na campanha, e ser do tipo certo. */
async function checkEdit(campaignId: string, item: StoredItem, changes: StructureEdit, items: readonly StoredItem[], session: ClientSession) {
    const kindOf = new Map(items.filter((row) => row.status !== "rejected").map((row) => [row.id, row.kind]))
    const all = (ids: readonly (string | null)[] | undefined, kinds: readonly string[]) => (ids ?? []).every((id) => !id || (id !== item.id && kinds.includes(kindOf.get(id) ?? "")))
    if (changes.parent && (item.kind !== "milestone" || !all([changes.parent], ["chapter"]))) throw wrong("Escolha um capítulo desta proposta.")
    if (!all(changes.arcs, ["arc"])) throw wrong("Um arco escolhido não está mais na proposta.")
    if (!all(changes.requires, ["milestone"])) throw wrong("Um marco escolhido não está mais na proposta.")
    if (!all(changes.choices?.map((row) => row.target), ["chapter", "milestone"])) throw wrong("O destino de uma escolha não está mais na proposta.")
    const people = [...(changes.involved ?? []), ...(changes.relations ?? []).map((row) => row.id), ...(changes.location ? [changes.location] : [])]
    if (people.includes(item.id)) throw wrong("Um item não pode citar a si mesmo.")
    const outside = [...new Set(people.filter((id) => !isSheet(kindOf.get(id) ?? "")))]
    if (outside.length && (await JournalEntries.countDocuments({ campaignId, deletedAt: null, _id: { $in: outside.filter((id) => /^[a-f0-9]{24}$/.test(id)) } }).session(session)) !== outside.length) throw wrong("Um registro escolhido não existe mais.")
}

const pendingOnly = (item: StoredItem) => {
    if (item.status !== "pending") throw new DomainError(409, "Este item já foi decidido.", "INVALID_STATE")
}

/** O que a conferência das fontes deixou para o mestre: nomes que faltaram e fichas que podem ser a mesma coisa. */
async function settleReading(campaignId: string, doc: StructureDoc, command: Extract<StructureCommand, { type: "include" | "dismiss" | "identity" }>, session: ClientSession) {
    const items = await loadItems(campaignId, session)
    const change = (update: Record<string, unknown>) => structures().updateOne({ _id: campaignId }, update, { session })
    if (command.type === "identity") {
        const doubt = doc.doubts?.find((row) => row.id === command.id)
        const [a, b] = [doubt?.a, doubt?.b].map((id) => items.find((item) => item.id === id))
        if (!doubt || !a || !b) throw structureMissing()
        const [left, right] = identityOf({ kind: a.kind, name: a.machine.title }, { kind: b.kind, name: b.machine.title })
        const identities = [...(doc.identities ?? []).filter((row) => row.a !== left || row.b !== right), { a: left, b: right, same: command.same }]
        const doubts = (doc.doubts ?? []).filter((row) => row.id !== doubt.id)
        const joined = command.same && joinSheets(a, b, items)
        if (joined) {
            await dropItem(campaignId, b.id, session)
            for (const item of joined) await writeItem(campaignId, item, session)
        }
        const moved = joined ? doubts.map((row) => ({ ...row, a: row.a === b.id ? a.id : row.a, b: row.b === b.id ? a.id : row.b })).filter((row) => row.a !== row.b) : doubts
        await change({ $set: { identities, doubts: moved } })
        return
    }
    const found = doc.missing?.find((row) => row.id === command.id)
    if (!found) throw structureMissing()
    const others = doc.missing!.filter((row) => row.id !== found.id)
    if (command.type === "dismiss") {
        await change({ $set: { missing: others }, $addToSet: { dismissed: found.id } })
        return
    }
    if (!found.segments.length) throw new DomainError(409, "A conferência com as fontes não confirmou nada do que foi lido sobre este nome. Dispense ou crie a ficha no diário.", "INVALID_STATE")
    const self = newId(found.kind)
    const order = 1 + Math.max(-1, ...items.filter((item) => isSheet(item.kind)).map((item) => effective(item).order))
    const pages = sheetPages({ ...emptyContent(found.name, order), aliases: found.aliases, segments: found.segments }, self, () => newId(found.kind))
    for (const [i, page] of pages.entries()) await addItem(campaignId, { id: page.id, kind: found.kind, content: page.content, included: true }, items.length + i, session)
    // O que a conferência não confirmou não entra na ficha e continua à vista.
    await change({ $set: { missing: found.unchecked?.length ? doc.missing!.map((row) => (row === found ? { ...row, segments: [] } : row)) : others } })
}

const plain = (message: string) => new DomainError(409, message, "INVALID_STATE")
/** Sem isto a história não chega ao fim: não vai para "se der tempo" nem para a reserva. */
function requireSpare(item: StoredItem, items: readonly StoredItem[]) {
    const { title, ...content } = effective(item)
    const { beat } = timeIn(content)
    if (isEssentialBeat(beat)) throw plain(`“${title}” é o momento “${MILESTONE_BEAT_LABELS[beat!]}” da aventura e precisa ficar.`)
    const by = neededBy(items, item.id)
    if (by) throw plain(`“${by}” depende de “${title}”. Mude a dependência antes.`)
}

/** O tempo da one-shot (DND-169), sem chamar a IA. */
async function settleTime(campaignId: string, doc: StructureDoc, command: Extract<StructureCommand, { type: "estimate" | "reserve" | "restore" }>, session: ClientSession) {
    if (!doc.config.oneShot) throw plain("Esta proposta não é de uma one-shot.")
    const items = await loadItems(campaignId, session)
    const save = (item: StoredItem) => writeItem(campaignId, item, session)
    const item = items.find((row) => row.id === command.id)
    if (command.type === "restore") {
        if (item) {
            if (!item.reserved) throw plain("Este item não está reservado.")
            return save({ ...item, status: "pending", reserved: undefined })
        }
        // Uma rodada no meio gravaria a lista dela por cima.
        if (doc.state === "running") throw structureRunning()
        const cut = doc.cuts?.find((row) => row.id === command.id && row.kind === "reserved")
        const parts = milestonesIn(items)
        const chapters = items.filter((row) => row.kind === "chapter" && row.status !== "rejected").sort((a, b) => effective(a).order - effective(b).order)
        if (!cut) throw structureMissing()
        if (!chapters.length) throw plain("A proposta não tem um capítulo para receber este trecho.")
        // Antes do clímax, que resolve a história; sem ele, no fim.
        const climax = parts.find((row) => timeIn(row.content).beat === "climax")
        const parent = climax?.content.parent ?? chapters.at(-1)!.id
        const last = Math.max(-1, ...parts.filter((row) => row.content.parent === parent).map((row) => row.content.order))
        const content = { ...emptyContent(cut.title.slice(0, PLAN_LIMITS.title), climax ? climax.content.order - 0.5 : last + 1), parent, segments: cut.segments, time: { minutes: cut.minutes, required: false, beat: null } }
        const id = newId("milestone")
        await addItem(campaignId, { id, kind: "milestone", content }, items.length, session)
        // Foi o mestre que o trouxe: outra rodada não o tira da proposta.
        await save({ ...(await loadItems(campaignId, session)).find((row) => row.id === id)!, target: null, edit: { time: content.time } })
        await structures().updateOne({ _id: campaignId }, { $set: { cuts: doc.cuts!.filter((row) => row !== cut) } }, { session })
        return
    }
    if (item?.kind !== "milestone" || item.status === "rejected") throw structureMissing()
    if (command.type === "reserve") {
        pendingOnly(item)
        requireSpare(item, items)
        return save({ ...item, status: "rejected", reserved: true })
    }
    if (!command.required) requireSpare(item, items)
    const timed = (row: StoredItem, change: Partial<ReturnType<typeof timeIn>>): StoredItem => ({ ...row, edit: { ...row.edit, time: { ...timeIn(effective(row)), ...change } } })
    const next = timed(item, { minutes: command.minutes, required: command.required })
    await save(next)
    // O que ele passou a exigir vira essencial junto.
    const raised = new Set(promoted(milestonesIn(items.map((row) => (row === item ? next : row))).map((row) => ({ id: row.item.id, content: row.content }))))
    for (const row of items) if (raised.has(row.id)) await save(timed(row, { required: true }))
}

export async function commandStructure(master: Master, revision: number, command: StructureCommand) {
    requireWritable(master)
    const { campaignId } = master
    let discarded = 0
    let retimed: PlayTime | null = null
    await mongoose.connection.transaction(async (session) => {
        discarded = 0
        retimed = null
        const doc = await structures().findOneAndUpdate({ _id: campaignId, revision }, { $inc: { revision: 1 }, $set: { updatedAt: Date.now() } }, { session })
        if (!doc) throw structureConflict()
        if (command.type === "swap") {
            if (!doc.contradictions.some((row) => row.id === command.id)) throw structureMissing()
            // Trocar durante uma rodada não a alcançaria.
            if (doc.state === "running") throw structureRunning()
            await structures().updateOne({ _id: campaignId }, command.swapped ? { $addToSet: { swapped: command.id } } : { $pull: { swapped: command.id } }, { session })
            return
        }
        if (command.type === "include" || command.type === "dismiss" || command.type === "identity") {
            // Uma rodada no meio gravaria a lista dela por cima.
            if (doc.state === "running") throw structureRunning()
            return settleReading(campaignId, doc, command, session)
        }
        if (command.type === "estimate" || command.type === "reserve" || command.type === "restore") return settleTime(campaignId, doc, command, session)
        if (command.type === "retime") {
            if (doc.state === "running") throw structureRunning()
            if (!doc.config.oneShot) throw plain("Esta proposta não é de uma one-shot.")
            const time = { sessions: command.sessions, minutes: command.minutes }
            await structures().updateOne({ _id: campaignId }, samePlayTime(time, doc.config.oneShot) ? { $unset: { time: 1 } } : { $set: { time } }, { session })
            if (await savePlayTime(campaignId, time, session)) retimed = time
            return
        }
        const items = await loadItems(campaignId, session)
        const find = (id: string) => {
            const item = items.find((row) => row.id === id)
            if (!item) throw structureMissing()
            return item
        }
        const save = (item: StoredItem) => writeItem(campaignId, item, session)
        if (command.type === "reject") {
            for (const item of command.ids.map(find)) {
                pendingOnly(item)
                await save({ ...item, status: "rejected" })
            }
            discarded = new Set(command.ids).size
            return
        }
        const item = find(command.id)
        switch (command.type) {
            case "edit": {
                pendingOnly(item)
                await checkEdit(campaignId, item, command.changes, items, session)
                // Sem mudanças, a edição só confirma o que está escrito e tira os avisos.
                const edit = { ...item.edit, ...changesOf(item, command.changes) }
                return save({ ...item, edit: Object.keys(edit).length ? edit : null, news: false, alerts: item.alerts.filter((alert) => alert !== "reference") })
            }
            case "revert":
                pendingOnly(item)
                return save({ ...item, edit: null, news: false })
            case "reopen":
                if (item.status !== "rejected") throw new DomainError(409, "Este item não está rejeitado.", "INVALID_STATE")
                return save({ ...item, status: "pending", reserved: undefined })
            case "lock":
                return save({ ...item, locked: command.locked })
            case "target": {
                pendingOnly(item)
                if (!isSheet(item.kind)) throw structureMissing()
                if (command.target === "new") {
                    // Os homônimos de agora entram nas opções: escolher “novo” diante deles é uma decisão.
                    const records = await loadRecords(campaignId, null, session)
                    const seen = settleItem({ ...item, target: "new" }, records, new Set(items.map((row) => row.id)))
                    return save({ ...item, target: "new", options: seen.options, picked: true })
                }
                const record = recordOf(await loadRecords(campaignId, null, session), command.target)
                if (!record || !(record.kind === item.kind || (item.kind === "npc" && record.kind === "character"))) throw wrong("Este registro não existe mais ou é de outro tipo.")
                return save({ ...item, target: record.id, options: [...new Set([record.id, ...item.options])], picked: true })
            }
            case "dismiss-update": {
                if (!item.update) return
                discarded = 1
                // O que ele dispensou passa a ser o ponto de comparação: a mesma sugestão não volta.
                const kept = Object.fromEntries(Object.keys(item.update).map((key) => [key, effective(item)[key as keyof StructureContent]]))
                return save({ ...item, machine: { ...item.machine, ...item.update }, edit: { ...item.edit, ...kept }, update: null })
            }
        }
    })
    countSuggestions("structure", "discarded", discarded)
    if (retimed) await announceTime(master, retimed)
    await announce(master, command.type)
}
