import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import type { JournalEntryKind } from "../../journal/constants"
import { journalEntryInputSchema } from "../../journal/schema"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { CampaignPlans, type CampaignPlanDoc } from "../../models/plan"
import { structures } from "../../models/structure"
import { applyPlan, PlanError } from "../../plan/commands"
import { PLAN_LIMITS } from "../../plan/constants"
import type { PlanChanges, PlanClause, PlanCommand, PlanMilestone } from "../../plan/schema"
import { EMPTY_STORY, storyOrNull } from "../../plan/story"
import type { PlanContent, PlanNode } from "../../plan/types"
import { isSheet } from "../../structure/constants"
import { approvalList, arcColor } from "../../structure/preview"
import { effective, updated, type Clause, type StructureContent } from "../../structure/types"
import { loadRecords, recordOf } from "../analysis/records"
import { createEntryIn, ownerTransaction, updateEntryIn } from "../journal/entries"
import { settleChanges, type EntryChange } from "../journal/publication"
import { notifyJournal } from "../journal/realtime"
import type { JournalViewer } from "../journal/visibility"
import { contentOf, storePlan } from "../plan/plan"
import { requestAssembly } from "../atlas/assembly/request"
import { notifyPlan } from "../plan/realtime"
import { checkReferences } from "../plan/references"
import { snapshot } from "../plan/versions"
import { structureConflict } from "./access"
import { loadItems, settleItem, writeItem, type StoredItem } from "./items"
import { auditStructure, notifyStructure } from "./realtime"
import { blankSheet, inputOf, linked, linksIn, longText, plain, readersInput, sheetInput, textOf, type Resolve } from "./sheets"
import { hasHappened, type LivedEntries } from "../../plan/view"
import { livedEntries } from "../plan/facts"
import { countApproved, countItems, countSuggestions, measurePreparation } from "../preparation-telemetry"

/**
 * Aprovação (DND-128): as fichas viram entradas do diário só do mestre, e a história e o roteiro entram no plano. As fichas vão
 * em lotes, primeiro criadas e depois ligadas entre si; o plano muda numa transação só. Tudo é ensaiado antes da primeira gravação,
 * cada lote confere se os itens ainda são os que o mestre confirmou, e a auditoria entra na transação do lote. Repetir continua de
 * onde parou. Numa entrada que os jogadores já veem, a aprovação vale na hora, sem o que é só do mestre (DND-153).
 */
const BATCH = 10
type Viewer = JournalViewer

async function resolver(campaignId: string, items: readonly StoredItem[], session: ClientSession): Promise<Resolve> {
    const byId = new Map(items.map((item) => [item.id, item]))
    const wanted = new Set<string>()
    for (const item of items) {
        if (item.applied) wanted.add(item.applied.entryId)
        for (const id of citedBy(updated(item))) if (!byId.has(id)) wanted.add(id)
    }
    const alive = await JournalEntries.find({ campaignId, deletedAt: null, _id: { $in: [...wanted].filter((id) => /^[a-f0-9]{24}$/.test(id)) } })
        .select({ kind: 1 })
        .session(session)
        .lean<Pick<JournalEntryDoc, "_id" | "kind">[]>()
    const kinds = new Map(alive.map((row) => [String(row._id), row.kind]))
    return (id) => {
        const item = byId.get(id)
        const entryId = item ? item.applied?.entryId : id
        const kind = entryId && kinds.get(entryId)
        return kind ? { id: entryId, kind } : null
    }
}

const texts = (content: StructureContent) => [...content.segments, ...content.conditions, ...content.choices, ...content.consequences, ...(content.motivation ? [content.motivation] : [])].map((row) => row.text)
const citedBy = (content: StructureContent) => [...new Set([...content.involved, ...content.relations.map((row) => row.id), ...(content.location ? [content.location] : []), ...texts(content).flatMap(linksIn)])]

/* ------------------------------------------------------------------ fichas */

const entryDoc = (campaignId: string, id: string, session: ClientSession) => JournalEntries.findOne({ campaignId, _id: id, deletedAt: null }).session(session).lean<JournalEntryDoc>()

const newSheet = (item: StoredItem, record: ReturnType<typeof recordOf>) => blankSheet(item.kind, effective(item).title, record)

/** Primeira passada: a ficha passa a existir. Links e relações esperam a segunda, quando todas do conjunto existem. */
async function placeSheet(viewer: Viewer, item: StoredItem, records: Awaited<ReturnType<typeof loadRecords>>, session: ClientSession) {
    const record = recordOf(records, item.target)
    if (record?.entry) return { entryId: record.entry.id, revision: record.entry.revision, linked: false }
    const { id } = await createEntryIn(viewer, session, `structure:${item.id}`, newSheet(item, record), item.id)
    return { entryId: id, revision: 1, linked: false }
}

async function linkSheet(viewer: Viewer, item: StoredItem, resolve: Resolve, session: ClientSession): Promise<EntryChange | null> {
    const applied = { entryId: item.applied!.entryId, revision: item.applied!.revision }
    const doc = await entryDoc(viewer.campaignId, applied.entryId, session)
    if (!doc) {
        await writeItem(viewer.campaignId, { ...item, applied: { ...applied, linked: true } }, session)
        return null
    }
    const base = inputOf(doc)
    const input = sheetInput(item, effective(item), base, resolve)
    const changed = JSON.stringify(input) !== JSON.stringify(journalEntryInputSchema.parse(base))
    const change = changed ? await updateEntryIn(viewer, session, applied.entryId, doc.revision, input, { review: sheetInput(item, effective(item), readersInput(doc), resolve, null, true), history: doc.revision > 1 || doc.operation !== `structure:${item.id}` }) : null
    await writeItem(viewer.campaignId, { ...item, applied: { ...applied, revision: doc.revision + Number(changed), linked: true } }, session)
    return change && { id: applied.entryId, ...change }
}

/**
 * Termina as fichas já criadas: textos, detalhes, links e relações. Usada pela aprovação e pela retomada. A que não couber mais (o
 * mestre escreveu na entrada nesse meio-tempo) volta para a revisão, onde dá para encurtar, sem segurar as outras. Já a que estava
 * completa e só ganharia um link continua aprovada como está, com o nome em texto.
 */
export async function linkApproved(campaignId: string, userId: string, operation: string | null = null) {
    let count = 0
    const refused = new Map<string, DomainError>()
    for (;;) {
        const done = await ownerTransaction(campaignId, userId, async (viewer, session) => {
            const items = await loadItems(viewer.campaignId, session)
            const waiting = items.filter((item) => item.applied && !item.applied.linked).slice(0, BATCH)
            const changes: EntryChange[] = []
            if (!waiting.length) return { viewer, taken: 0, changes }
            const resolve = await resolver(viewer.campaignId, items, session)
            let kept = 0
            for (const item of waiting) {
                try {
                    const change = await linkSheet(viewer, item, resolve, session)
                    if (change) changes.push(change)
                } catch (error) {
                    if (!(error instanceof DomainError) || error.status !== 400) throw error
                    if (item.applied!.relink) {
                        const { entryId, revision } = item.applied!
                        await writeItem(viewer.campaignId, { ...item, applied: { entryId, revision, linked: true } }, session)
                        kept++
                        continue
                    }
                    refused.set(item.id, error)
                    await writeItem(viewer.campaignId, { ...item, status: "pending", applied: undefined }, session)
                }
            }
            await auditStructure(userId, viewer.campaignId, "ATUALIZAR", { action: "completar-fichas", operation, items: waiting.length, refused: waiting.filter((item) => refused.has(item.id)).length, unlinked: kept }, session)
            return { viewer, taken: waiting.length, changes }
        })
        await settleRead(done.viewer, done.changes)
        count += done.taken
        if (done.taken < BATCH) return { count, refused }
    }
}

/* ------------------------------------------------------------------ plano */

const clausesOf = (rows: readonly Clause[], resolve: Resolve): PlanClause[] => rows.map((row) => ({ id: row.id, text: plain(row.text), entryIds: [...new Set(linksIn(row.text).flatMap((id) => resolve(id)?.id ?? []))].slice(0, PLAN_LIMITS.involved) }))

function milestoneOf(content: StructureContent, resolve: Resolve, exists: (id: string) => boolean): PlanMilestone {
    const targets = new Map(content.choices.map((choice) => [choice.id, choice.target]))
    return {
        conditions: clausesOf(content.conditions, resolve),
        choices: clausesOf(content.choices, resolve).map((clause) => {
            const target = targets.get(clause.id)
            return { ...clause, targetId: target && exists(target) ? target : null }
        }),
        consequences: clausesOf(content.consequences, resolve),
    }
}

export function nodeChanges(item: { id: string; kind: string }, content: StructureContent, plan: PlanContent, resolve: Resolve): PlanChanges & { title: string } {
    const summary = plain(textOf(content.segments))
    if (summary.length > PLAN_LIMITS.text) throw longText(content.title, PLAN_LIMITS.text)
    const nodes = new Set(plan.nodes.map((node) => node.id))
    const arcs = new Set(plan.arcs.map((arc) => arc.id))
    const requires = content.requires.filter((id) => nodes.has(id) && id !== item.id)
    return {
        title: content.title,
        summary,
        involved: [...new Set(content.involved.flatMap((id) => resolve(id)?.id ?? []))],
        ...(item.kind === "chapter"
            ? { levels: content.levels, arcIds: content.arcs.filter((id) => arcs.has(id)) }
            : { requires: requires.length ? [{ mode: "all" as const, nodeIds: requires }] : [], milestone: milestoneOf(content, resolve, (id) => nodes.has(id) && id !== item.id) }),
    }
}

const FIELDS: Partial<Record<keyof StructureContent, keyof PlanChanges>> = { title: "title", segments: "summary", levels: "levels", arcs: "arcIds", involved: "involved", requires: "requires" }
/** Numa atualização sugerida, só os campos que a fonte mudou: o que o mestre ajustou no plano depois da aprovação fica. */
export function onlyNews(item: { id: string; update: Partial<StructureContent> | null }, changes: PlanChanges, plan: PlanContent): PlanChanges {
    const { update } = item
    if (!update) return changes
    const out: PlanChanges = Object.fromEntries(Object.entries(FIELDS).flatMap(([key, field]) => (key in update && field in changes ? [[field, changes[field]]] : [])))
    const [current, next] = [plan.nodes.find((node) => node.id === item.id)?.milestone, changes.milestone]
    const parts = (["conditions", "choices", "consequences"] as const).filter((part) => part in update)
    if (current && next && parts.length) out.milestone = { ...current, ...Object.fromEntries(parts.map((part) => [part, next[part]])) }
    return out
}

/** Lugar entre os irmãos: antes do primeiro que a proposta põe depois dele. Item criado à mão não sai do lugar. */
function indexOf(plan: PlanContent, item: StoredItem, parentId: string | null, orders: ReadonlyMap<string, number>) {
    const siblings = plan.nodes.filter((node) => node.parentId === parentId).sort((a, b) => a.order - b.order)
    const at = siblings.findIndex((node) => (orders.get(node.id) ?? -1) > effective(item).order)
    return at < 0 ? null : at
}

const isLived = (plan: PlanContent, node: PlanNode, lived: LivedEntries) => hasHappened(node, lived) || plan.currentNodeId === node.id

export function planWith(before: PlanContent, chosen: readonly StoredItem[], items: readonly StoredItem[], resolve: Resolve, lived: LivedEntries): PlanContent {
    let plan = before
    const run = (...commands: PlanCommand[]) => {
        plan = applyPlan(plan, commands)
    }
    const orders = new Map(items.map((item) => [item.id, effective(item).order]))
    const story = { ...(plan.story ?? EMPTY_STORY), endings: [...(plan.story?.endings ?? [])] }
    const written = (item: StoredItem, content: StructureContent) => {
        const text = linked(textOf(content.segments), resolve)
        if (text.length > PLAN_LIMITS.story) throw longText(content.title, PLAN_LIMITS.story)
        return text
    }
    for (const item of chosen.filter((row) => row.kind === "story" || row.kind === "ending")) {
        const content = updated(item)
        if (item.section) story[item.section] = written(item, content)
        else {
            const at = story.endings.findIndex((row) => row.id === item.id)
            const known = item.update ? story.endings[at] : undefined
            const ending = { id: item.id, title: known && !item.update?.title ? known.title : content.title, text: known && !item.update?.segments ? known.text : written(item, content), ...(content.outcome ? { outcome: content.outcome } : {}) }
            if (at >= 0) story.endings[at] = ending
            else if (story.endings.length >= PLAN_LIMITS.endings) throw new DomainError(400, `A história aceita até ${PLAN_LIMITS.endings} desfechos.`, "PLAN_LIMIT")
            else story.endings.push(ending)
        }
    }
    // Quem foi aprovado depois da história passa a ser link nela, se o mestre não mudou o texto.
    for (const item of items.filter((row) => row.status === "approved" && !chosen.includes(row))) {
        const text = item.section || item.kind === "ending" ? linked(textOf(effective(item).segments), resolve) : ""
        // Link a mais nunca passa do limite: sem espaço, o nome continua em texto.
        if (!text || text.length > PLAN_LIMITS.story) continue
        if (item.section && plain(story[item.section]) === plain(text)) story[item.section] = text
        else story.endings = story.endings.map((row) => (row.id === item.id && plain(row.text) === plain(text) ? { ...row, text } : row))
    }
    run({ type: "set-story", story: storyOrNull(story) })

    for (const item of chosen.filter((row) => row.kind === "arc")) {
        const content = updated(item)
        const summary = plain(textOf(content.segments))
        if (summary.length > PLAN_LIMITS.text) throw longText(content.title, PLAN_LIMITS.text)
        const known = plan.arcs.find((arc) => arc.id === item.id)
        run({ type: known ? "arc-update" : "arc-add", arc: { id: item.id, title: known && item.update && !item.update.title ? known.title : content.title, summary: known && item.update && !item.update.segments ? known.summary : summary, color: known?.color ?? arcColor(plan.arcs.length) } })
    }
    const nodes = chosen.filter((row) => row.kind === "chapter" || row.kind === "milestone").sort((a, b) => Number(a.kind === "milestone") - Number(b.kind === "milestone"))
    const exists = (id: string) => plan.nodes.some((node) => node.id === id)
    // Primeiro o lugar de cada um; depois o conteúdo, quando tudo a que um marco pode levar já existe.
    for (const item of nodes) {
        if (exists(item.id)) continue
        const { title, parent } = effective(item)
        if (item.kind === "milestone" && (!parent || !exists(parent))) throw new DomainError(400, `“${title}” precisa de um capítulo que esteja no plano.`, "INVALID_PLAN")
        const parentId = item.kind === "milestone" ? parent : null
        run({ type: "add", id: item.id, kind: item.kind as "chapter" | "milestone", parentId, index: indexOf(plan, item, parentId, orders), changes: { title, status: "prepared" } })
    }
    for (const item of nodes) run({ type: "update", id: item.id, changes: onlyNews(item, nodeChanges(item, updated(item), plan, resolve), plan) })
    // Alternativa de um marco aprovado antes, cujo destino só entrou agora. O que já foi vivido não muda nem por tabela.
    for (const item of items.filter((row) => row.kind === "milestone" && row.status === "approved" && !chosen.includes(row))) {
        const node = plan.nodes.find((row) => row.id === item.id)
        if (node && isLived(plan, node, lived)) continue
        const targets = new Map(effective(item).choices.map((choice) => [choice.id, choice.target]))
        const choices = node?.milestone?.choices.map((choice) => {
            const target = targets.get(choice.id)
            return !choice.targetId && target && target !== item.id && exists(target) && !before.nodes.some((row) => row.id === target) ? { ...choice, targetId: target } : choice
        })
        if (node?.milestone && choices?.some((choice, i) => choice !== node.milestone!.choices[i])) run({ type: "update", id: item.id, changes: { milestone: { ...node.milestone, choices } } })
    }
    return plan
}

/** O que já aconteceu, ou está acontecendo, não muda por sugestão. */
function refuseLived(plan: PlanContent, item: StoredItem, lived: LivedEntries) {
    const node = plan.nodes.find((row) => row.id === item.id)
    if (node && isLived(plan, node, lived)) throw new DomainError(409, `“${node.title}” já faz parte da história vivida e não muda mais. Dispense a atualização.`, "PLAN_LIVED")
}

function changedPlan(before: PlanContent, chosen: readonly StoredItem[], items: readonly StoredItem[], resolve: Resolve, lived: LivedEntries): PlanContent {
    for (const item of chosen) if (item.update) refuseLived(before, item, lived)
    try {
        return planWith(before, chosen, items, resolve, lived)
    } catch (error) {
        if (error instanceof PlanError) throw new DomainError(400, error.message, error.code)
        throw error
    }
}
const planOf = (campaignId: string, session: ClientSession) => CampaignPlans.findOne({ campaignId }).session(session).lean<CampaignPlanDoc>()

/* ------------------------------------------------------------------ aprovação */

const approved = (item: StoredItem): StoredItem => {
    if (!item.update) return { ...item, status: "approved", news: false }
    const edit = Object.fromEntries(Object.entries(item.edit ?? {}).filter(([key]) => !(key in item.update!)))
    return { ...item, status: "approved", machine: { ...item.machine, ...item.update }, edit: Object.keys(edit).length ? edit : null, update: null, news: false }
}
/** O que o mestre confirmou de um item: qualquer mudança nisto pede uma confirmação nova. */
const markOf = ({ status, machine, edit, update, target }: StoredItem) => JSON.stringify([status, machine, edit, update, target])
/** Uma aprovação em andamento: os itens confirmados que ainda não entraram, como estavam na confirmação. */
type Approval = { id: string; marks: Map<string, string> }
function requireConfirmed({ marks }: Approval, items: readonly StoredItem[]) {
    const now = new Map(items.map((item) => [item.id, item]))
    for (const [id, mark] of marks) if (!now.has(id) || markOf(now.get(id)!) !== mark) throw structureConflict()
}

/** Ensaio da aprovação inteira, sem gravar: um texto que não cabe é recusado aqui, com a proposta ainda editável. */
async function rehearse(viewer: Viewer, chosen: readonly StoredItem[], items: readonly StoredItem[], records: Awaited<ReturnType<typeof loadRecords>>, session: ClientSession) {
    const real = await resolver(viewer.campaignId, items, session)
    const sheets = chosen.filter((item) => isSheet(item.kind))
    const coming = new Map(
        sheets.flatMap((item) => {
            const record = recordOf(records, item.target)
            return item.status === "pending" ? [[item.id, { id: record?.entry?.id ?? item.id, kind: record?.kind ?? (item.kind as JournalEntryKind) }] as const] : []
        }),
    )
    const resolve: Resolve = (id) => coming.get(id) ?? real(id)
    for (const item of sheets) {
        const entryId = coming.get(item.id)?.id ?? item.applied?.entryId
        const doc = entryId ? await entryDoc(viewer.campaignId, entryId, session) : null
        if (item.update) updateInput(item, doc, resolve)
        else sheetInput({ ...item, applied: { entryId: entryId! } }, effective(item), doc ? inputOf(doc) : newSheet(item, recordOf(records, item.target)), resolve)
    }
    const plan = contentOf(await planOf(viewer.campaignId, session))
    changedPlan(plan, chosen.filter((item) => !isSheet(item.kind)), items, resolve, await livedEntries(viewer.campaignId, plan, session))
}

const idsOf = (items: readonly StoredItem[]) => new Set(items.map((item) => item.id))

export const approveItems = (...args: Parameters<typeof approve>) => measurePreparation("structure.approve", () => approve(...args))

async function approve(campaignId: string, userId: string, revision: number, ids: string[], expected: string[]) {
    // Primeira transação: confere a revisão e a lista que o mestre viu, e marca que a aprovação começou.
    const { viewer, approval } = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const records = await loadRecords(viewer.campaignId, null, session)
        const items = await loadItems(viewer.campaignId, session)
        const settled = items.map((item) => settleItem(item, records, idsOf(items)))
        const wanted = approvalList(ids, settled)
        if (!wanted.length) throw new DomainError(409, "Escolha a quem cada ficha se refere antes de aprovar.", "AMBIGUOUS")
        if (wanted.length !== expected.length || wanted.some((id) => !expected.includes(id))) throw structureConflict()
        const chosen = new Set(wanted)
        await rehearse(viewer, settled.filter((item) => chosen.has(item.id)), items, records, session)
        const saved = await structures().updateOne({ _id: viewer.campaignId, revision, state: { $ne: "running" } }, { $inc: { revision: 1 }, $set: { updatedAt: Date.now() } }, { session })
        if (!saved.matchedCount) throw structureConflict()
        return { viewer, approval: { id: randomUUID(), marks: new Map(items.filter((item) => chosen.has(item.id)).map((item) => [item.id, markOf(item)])) } }
    })
    const own = viewer.campaignId
    let journal = false
    try {
        for (;;) {
            const placed = await ownerTransaction(campaignId, userId, async (viewer, session) => {
                const items = await loadItems(own, session)
                requireConfirmed(approval, items)
                const batch = items.filter((item) => approval.marks.has(item.id) && item.status === "pending" && isSheet(item.kind)).slice(0, BATCH)
                if (!batch.length) return null
                const records = await loadRecords(own, null, session)
                const settled = batch.map((item) => settleItem(item, records, idsOf(items)))
                // Surgiu um homônimo depois da conferência: o que já entrou fica, e o mestre escolhe.
                if (settled.some((item) => item.target === null)) throw structureConflict()
                for (const item of settled) await writeItem(own, { ...approved(item), applied: await placeSheet(viewer, item, records, session) }, session)
                // Fichas aprovadas antes que citam estas ganham o link agora, se ninguém mexeu nelas.
                const fresh = new Set(settled.map((item) => item.id))
                for (const item of items) if (item.applied?.linked && citedBy(effective(item)).some((id) => fresh.has(id)) && (await entryDoc(own, item.applied.entryId, session))?.revision === item.applied.revision) await writeItem(own, { ...item, applied: { ...item.applied, linked: false, relink: true } }, session)
                await auditStructure(userId, own, "ATUALIZAR", { action: "aprovar", operation: approval.id, step: "fichas", items: batch.length }, session)
                return { batch, reused: settled.filter((item) => recordOf(records, item.target)?.entry).length }
            })
            if (!placed) break
            const { batch, reused } = placed
            for (const { id } of batch) approval.marks.delete(id)
            journal = true
            countItems("structure", "created", batch.length - reused)
            countItems("structure", "reused", reused)
            countApproved("structure", batch)
            if (batch.length < BATCH) break
        }
        const { count, refused } = await linkApproved(campaignId, userId, approval.id)
        journal ||= count > 0
        // Antes do plano: um marco não pode entrar sem a ficha que ele cita.
        const [error] = [...refused].flatMap(([id, error]) => (expected.includes(id) ? [error] : []))
        if (error) throw error
        journal = (await updateSheets(campaignId, userId, approval)) || journal
        await approvePlan(campaignId, userId, approval)
        await structures().updateOne({ _id: own }, { $set: { approvedAt: Date.now() } })
    } finally {
        // Mesmo interrompida, o que já entrou aparece nas telas abertas.
        await structures().updateOne({ _id: own }, { $inc: { revision: 1 }, $set: { updatedAt: Date.now() } })
        if (journal) await notifyJournal(own, viewer.ownerId, { kind: "owner" })
        await notifyPlan(own, viewer.ownerId)
        await notifyStructure(own, viewer.ownerId)
    }
    await requestAssembly(own, viewer.ownerId, "structure")
}

function updateInput(item: StoredItem, doc: JournalEntryDoc | null, resolve: Resolve, forReaders = false) {
    const previous = effective(item)
    if (!doc) throw new DomainError(409, `A ficha “${previous.title}” não existe mais. Dispense a atualização.`, "NOT_FOUND")
    const base = forReaders ? readersInput(doc) : inputOf(doc)
    const next = updated(item)
    // O nome só acompanha se o mestre não o trocou no diário.
    return sheetInput(item, next, { ...base, title: base.title === previous.title ? next.title : base.title }, resolve, previous, forReaders)
}

/** Retratos e avisos do que mudou para os jogadores, depois do commit. O mestre é avisado uma vez, no fim da aprovação. */
async function settleRead(viewer: Viewer, changes: readonly EntryChange[]) {
    const read = changes.filter((change) => change.audience.kind !== "owner" || change.dropped)
    if (read.length) await settleChanges(viewer, read)
}

/** Atualização sugerida de uma ficha já aprovada. */
async function updateSheets(campaignId: string, userId: string, approval: Approval) {
    const done = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const items = await loadItems(viewer.campaignId, session)
        requireConfirmed(approval, items)
        const chosen = items.filter((item) => approval.marks.has(item.id) && item.status === "approved" && item.update && item.applied)
        const changes: EntryChange[] = []
        if (!chosen.length) return { viewer, ids: [], changes }
        const resolve = await resolver(viewer.campaignId, items, session)
        for (const item of chosen) {
            const doc = await entryDoc(viewer.campaignId, item.applied!.entryId, session)
            const input = updateInput(item, doc, resolve)
            const { entryId } = item.applied!
            changes.push({ id: entryId, ...(await updateEntryIn(viewer, session, entryId, doc!.revision, input, { review: updateInput(item, doc, resolve, true) })) })
            await writeItem(viewer.campaignId, { ...approved(item), applied: { ...item.applied!, revision: doc!.revision + 1 } }, session)
        }
        await auditStructure(userId, viewer.campaignId, "ATUALIZAR", { action: "aprovar", operation: approval.id, step: "atualizacoes", items: chosen.length }, session)
        return { viewer, ids: chosen.map((item) => item.id), changes }
    })
    for (const id of done.ids) approval.marks.delete(id)
    countSuggestions("structure", "accepted", done.ids.length)
    await settleRead(done.viewer, done.changes)
    return done.ids.length > 0
}

async function approvePlan(campaignId: string, userId: string, approval: Approval) {
    const chosen = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const items = await loadItems(viewer.campaignId, session)
        requireConfirmed(approval, items)
        const chosen = items.filter((item) => approval.marks.has(item.id) && !isSheet(item.kind) && (item.status === "pending" || item.update))
        const doc = await planOf(viewer.campaignId, session)
        const before = contentOf(doc)
        const after = changedPlan(before, chosen, items, await resolver(viewer.campaignId, items, session), await livedEntries(viewer.campaignId, before, session))
        if (JSON.stringify(after) !== JSON.stringify(before)) {
            await checkReferences(viewer.campaignId, before, after, session)
            const lastVersion = before.nodes.length || before.story ? await snapshot(viewer, (doc?.lastVersion ?? 0) + 1, "auto", before, session) : (doc?.lastVersion ?? 0)
            await storePlan(viewer, doc, after, { operation: `structure:${Date.now()}`, lastVersion, originalVersion: doc?.originalVersion ?? null }, session)
        }
        for (const item of chosen) await writeItem(viewer.campaignId, approved(item), session)
        if (chosen.length) await auditStructure(userId, viewer.campaignId, "ATUALIZAR", { action: "aprovar", operation: approval.id, step: "plano", items: chosen.length }, session)
        return chosen
    })
    const fresh = chosen.filter((item) => item.status === "pending")
    countApproved("structure", fresh)
    countSuggestions("structure", "accepted", chosen.length - fresh.length)
}

/** Concluir a revisão guarda o plano original, se ainda não houver um. */
export async function finishReview(campaignId: string, userId: string, revision: number) {
    const viewer = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const now = Date.now()
        const saved = await structures().updateOne({ _id: viewer.campaignId, revision, state: { $ne: "running" } }, { $set: { reviewedAt: now, updatedAt: now }, $inc: { revision: 1 } }, { session })
        if (!saved.matchedCount) throw structureConflict()
        const doc = await planOf(viewer.campaignId, session)
        const content = contentOf(doc)
        // Uma história sem capítulos também é um plano.
        if (doc && doc.originalVersion === null && (content.nodes.length || content.arcs.length || content.story)) {
            const version = await snapshot(viewer, doc.lastVersion + 1, "original", content, session)
            const kept = await CampaignPlans.updateOne({ campaignId: viewer.campaignId, revision: doc.revision }, { $set: { lastVersion: version, originalVersion: version } }, { session })
            if (!kept.matchedCount) throw structureConflict()
        }
        return viewer
    })
    await auditStructure(userId, viewer.campaignId, "ATUALIZAR", { action: "concluir-revisao" })
    await notifyPlan(viewer.campaignId, viewer.ownerId)
    await notifyStructure(viewer.campaignId, viewer.ownerId)
}
