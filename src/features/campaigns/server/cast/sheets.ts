import { recordAudit } from "@/lib/db"
import type { StatBlock } from "../npc-create"
import { createNpc, initialLife, sourceBlock } from "../npc-create"
import { CAST_LIMITS } from "../../cast/constants"
import { issuesOf, issueText, needsDecision, sheetIssues } from "../../cast/issues"
import { isIntact, liveSlots, slotName, slotOperation } from "../../cast/match"
import { mergeSheet } from "../../cast/merge"
import { castSheetOutput } from "../../cast/schema"
import { traceSheet } from "../../cast/trace"
import type { CastSlot, SheetIssue } from "../../cast/types"
import { foldText, phrasePattern } from "../../materials/text"
import { CampaignModel, MemberModel } from "../../models"
import { castMembers } from "../../models/cast"
import { materials, parts, versions } from "../../models/materials"
import { Npcs } from "../../models/preparation"
import { Tokens } from "../../models/tokens"
import { sessionBlocks } from "../../models/session-prep"
import type { PrepBlock } from "../../session-prep/types"
import { fieldsOf, fieldValue } from "../../session-prep/types"
import type { Passage } from "../../structure/provenance"
import { partyDto } from "../chapters/queries"
import { ownerTransaction } from "../journal/entries"
import { LISTED } from "../materials/queries"
import { notifySheet } from "../preparation"
import { countItems } from "../preparation-telemetry"
import { LostLease, StageError } from "../structure/job"
import { linkRecord, recordsChanged } from "../world/links"
import { correct, problemOf } from "./fix"
import { advance, asks, commit, type CastJob } from "./job"
import { sheetInstructions, sheetPrompt } from "./prompts"

/** Fichas de um participante: lê ou escreve o bloco uma vez e cria uma ficha por vaga, cada uma na sua transação. */

/** Trechos do livro em volta do nome, os que parecem uma ficha primeiro. */
const WINDOW = 3500
const PASSAGES = 5
const STATS = /classe de armadura|armor class|pontos de vida|hit points|\bca\s*\d|\bpv\s*\d|nivel de desafio|challenge/i

type ScriptBlock = Pick<PrepBlock, "id" | "content" | "edited">
async function scriptOf(job: CastJob): Promise<ScriptBlock[]> {
    const { campaignId, places } = job.doc
    const rows = await sessionBlocks().find({ campaignId, removed: false, _id: { $in: places.map((place) => place.blockId) } }, { projection: { content: 1, edited: 1 } }).toArray()
    return rows.map((row) => ({ id: row._id, content: row.content, edited: row.edited }))
}

/** Papel no encontro e jeito de interpretar. O que ele quer, sabe e esconde vai só para as notas do mestre. */
export function publicScript(blocks: readonly ScriptBlock[], name: string, rows: ReadonlySet<string>): string[] {
    return blocks.flatMap(({ content }) => {
        if (content.kind === "npc") return [content.attitude && `Atitude: ${content.attitude}`, content.play && `Como interpretar: ${content.play}`].filter((text): text is string => Boolean(text))
        if (content.kind !== "encounter") return []
        const roles = content.participants.filter((row) => rows.has(row.id)).flatMap((row) => (row.role ? [`Papel de ${name}: ${row.role}`] : []))
        return [...roles, content.strategies && `Como agem: ${content.strategies}`, content.terrain && `Lugar: ${content.terrain}`].filter((text): text is string => Boolean(text))
    })
}
/** Tudo o que o roteiro diz dele, para o mestre ter à mão na ficha. */
export function masterNotesOf(blocks: readonly ScriptBlock[], rows: ReadonlySet<string>): string {
    const texts = blocks.flatMap(({ content }) => {
        if (content.kind === "npc") return fieldsOf("npc").flatMap(({ key, label }) => (fieldValue(content, key) ? [`${label}: ${fieldValue(content, key)}`] : []))
        if (content.kind !== "encounter") return []
        return content.participants.filter((row) => rows.has(row.id) && row.role).map((row) => `Papel${content.title ? ` em ${content.title}` : ""}: ${row.role}`)
    })
    return [...new Set(texts)].join("\n\n").slice(0, 10000)
}

async function passagesOf(job: CastJob, names: string[]): Promise<Map<string, Passage>> {
    const { campaignId, sheet } = job.doc
    const out = new Map<string, Passage>()
    if (sheet.guidance) out.set("M1", { text: sheet.guidance, master: true, ref: null })
    const library = new Map((await materials().find({ campaignId, movedTo: { $exists: false } }, { projection: { current: 1 } }).toArray()).map((row) => [row._id, row.current]))
    const readable = await versions().find({ campaignId, material: { $in: [...library.keys()] }, ...LISTED }, { projection: { material: 1, version: 1 } }).toArray()
    const current = new Map(readable.flatMap((row) => (row.material && row.version === library.get(row.material) ? [[row._id, { materialId: row.material, version: row.version! }] as const] : [])))
    const patterns = [...new Set(names.map(phrasePattern).filter((pattern) => pattern.length > 2))]
    if (!current.size || !patterns.length) return out
    const found = await parts()
        .find({ campaignId, version: { $in: [...current.keys()] }, fold: { $regex: `(${patterns.join("|")})` } }, { projection: { version: 1, n: 1, text: 1 } })
        .limit(60)
        .toArray()
    const matcher = new RegExp(`(?<![\\p{L}\\p{N}])(${patterns.join("|")})(?![\\p{L}\\p{N}])`, "gu")
    const windows = found.flatMap((part) => {
        const folded = foldText(part.text)
        const views: { start: number; text: string; stats: boolean }[] = []
        for (const match of folded.matchAll(matcher)) {
            const last = views.at(-1)
            if (last && match.index < last.start + last.text.length - 500) continue
            const start = Math.max(0, match.index - 400)
            const text = part.text.slice(start, start + WINDOW)
            views.push({ start, text, stats: STATS.test(foldText(text)) })
        }
        return views.map((view) => ({ ...view, part }))
    })
    windows
        .sort((a, b) => Number(b.stats) - Number(a.stats))
        .slice(0, PASSAGES)
        .forEach(({ part, start, text }, i) => out.set(`F${i + 1}`, { text, master: false, ref: { ...current.get(part.version)!, part: part.n, offset: start } }))
    return out
}

const partyText = async (campaignId: string) => {
    const party = await partyDto(campaignId)
    return party ? `${party.count} personagem(ns), nível ${party.from === party.to ? party.from : `${party.from} a ${party.to}`}` : ""
}

interface Written {
    block: StatBlock
    trace: CastJob["doc"]["trace"]
    issues: SheetIssue[]
    review: boolean
}
const texts = (issues: readonly SheetIssue[]) => issues.map(issueText).slice(0, CAST_LIMITS.warnings)
async function write(job: CastJob): Promise<Written> {
    const { doc } = job
    const { choice, guidance } = doc.sheet
    if (!choice || choice.kind === "linked") throw new StageError("internal", true)
    const base = choice.kind === "ai" ? null : await sourceBlock("monster", choice.id, doc.ownerId, null)
    if (choice.kind !== "ai" && !base) throw new CastError("source")
    if (choice.kind === "catalog") return { block: { ...base!, image: "" }, trace: [], issues: [], review: false }
    const blocks = await scriptOf(job)
    const rows = new Set(doc.places.flatMap((place) => place.rowId ?? []))
    const passages = await passagesOf(job, [doc.name])
    const stats: Partial<StatBlock> = { ...base }
    delete stats.image
    const request = {
        instructions: sheetInstructions(job.settings.structurer.instructions),
        prompt: sheetPrompt({ name: doc.name, group: doc.slots.length > 1, script: publicScript(blocks, doc.name, rows), guidance, base: base && stats, party: await partyText(doc.campaignId), round: doc.round }, passages),
    }
    const { sheet, origins, life } = await asks(job)("sheet", castSheetOutput, request)
    const trace = traceSheet(sheet, origins, passages, base && stats)
    const block = { ...sheet, name: doc.name, image: "" } as unknown as StatBlock
    const problem = sheetIssues(sheet, life).find(needsDecision)
    const formula = problem ? await correct(job, block, problem, { trace, passages }) : null
    if (formula) block.hitPointsFormula = formula
    // Escolhido um dos dois números, a ficha já não traz o outro.
    const chosen = formula && problem?.kind === "life"
    return { block, trace, issues: sheetIssues({ ...sheet, hitPointsFormula: block.hitPointsFormula }, chosen ? null : life), review: true }
}
/** Falha que só o mestre resolve, fora das que a estruturação já conhece. */
export class CastError extends Error {
    constructor(readonly code: "source" | "missing") {
        super(code)
    }
}

function lifeOf(block: StatBlock, method: "average" | "roll", issues: SheetIssue[]) {
    for (const way of method === "roll" ? (["roll", "average"] as const) : (["average"] as const)) {
        try {
            const life = initialLife(block, { method: way })
            if (life.value > 0) return life
        } catch {
            // Fórmula que não dá para calcular: a ficha sai mesmo assim, e o PV espera o mestre.
        }
    }
    if (!issues.some((issue) => issue.kind === "formula")) issues.push({ kind: "formula", field: "hitPointsFormula", label: null, written: null, computed: null })
    return { value: 1, roll: undefined }
}

const touch = (campaignId: string, session: Parameters<typeof createNpc>[1]) => CampaignModel.updateOne({ _id: campaignId }, { $inc: { revision: 1 } }, { session, timestamps: false })

async function fill(job: CastJob, written: Written, notes: string) {
    const { doc } = job
    const { campaignId, ownerId } = doc
    const { choice } = doc.sheet
    const total = doc.slots.length
    const single = total === 1
    for (const target of doc.slots.filter((slot) => slot.state === "pending")) {
        const operation = slotOperation(doc._id, target)
        const issues = [...written.issues]
        const done = await ownerTransaction(campaignId, ownerId, async (viewer, session) => {
            await touch(campaignId, session)
            const existing = await Npcs.findOne({ campaignId, createdBy: ownerId, operation }).session(session)
            // `doc` foi lido antes da IA escrever. Quem controlava pode ter saído desde então, e até voltado: o que vale é o controle gravado agora.
            const current = await castMembers().findOne({ _id: doc._id }, { session, projection: { control: 1 } })
            if (!current) throw new LostLease()
            const { memberId, permissions } = current.control
            const controls = !!memberId && !!(await MemberModel.exists({ _id: memberId, campaignId, status: "joined" }).session(session))
            const life = existing ? null : lifeOf(written.block, doc.hp, issues)
            const npc =
                existing ??
                (await createNpc(
                    {
                        campaignId,
                        userId: ownerId,
                        operation,
                        sourceKind: choice?.kind === "catalog" ? "monster" : "custom",
                        sourceId: choice?.kind === "catalog" ? choice.id : undefined,
                        statBlock: { ...structuredClone(written.block), name: slotName(doc.name, target, total).slice(0, CAST_LIMITS.name), image: "" },
                        hp: life!.value,
                        roll: life!.roll,
                        masterNotes: notes,
                        ...(controls ? { controllerMemberId: memberId, permissions } : {}),
                    },
                    session,
                )).doc
            const linked = single && doc.entryId && npc.active ? await linkRecord({ campaignId, userId: ownerId }, doc.entryId, { kind: "npc", id: String(npc._id) }, null, session) : null
            const slot: CastSlot = npc.active ? { ...target, npcId: String(npc._id), state: "ready", base: npc.revision } : { ...target, npcId: null, state: "gone" }
            const slots = doc.slots.map((row) => (row.n === target.n ? slot : row))
            const issued = Math.max(doc.issued ?? 0, target.n)
            await commit(job, { slots, issued, issues, warnings: texts(issues) }, { session })
            return { viewer, slots, issued, linked, controller: controls ? memberId : null, created: existing ? null : { id: String(npc._id), hp: npc.hpMax } }
        })
        Object.assign(doc, { slots: done.slots, issued: done.issued, issues, warnings: texts(issues) })
        if (done.created) countItems("cast", "created", 1)
        if (done.created) await recordAudit({ userId: ownerId, entidade: "NpcCampanha", entidadeId: done.created.id, acao: "CRIAR", depois: { campaignId, operation: "elenco", revision: 1, hpMax: done.created.hp } })
        if (done.linked) await recordsChanged({ campaignId, ownerId, userId: ownerId }, { changes: [done.linked], action: "vincular" })
        await advance(job, {})
        await notifySheet(campaignId, ownerId, "npcs", [done.controller])
    }
}

/** Troca só o que continua como foi escrito. O que o mestre mudou fica, e a versão nova dele vira sugestão. PV nunca muda. */
async function redo(job: CastJob, next: Written) {
    const { doc } = job
    const { campaignId, ownerId } = doc
    const previous = doc.written ?? {}
    const result = await ownerTransaction(campaignId, ownerId, async (_viewer, session) => {
        await touch(campaignId, session)
        let suggestion: Record<string, unknown> = {}
        const slots: CastSlot[] = []
        const members: (string | null | undefined)[] = []
        const { choice } = doc.sheet
        for (const slot of doc.slots) {
            const npc = slot.npcId ? await Npcs.findOne({ _id: slot.npcId, campaignId, active: true }).session(session) : null
            if (!npc) {
                slots.push(slot)
                continue
            }
            const intact = npc.revision <= slot.base
            const merged = mergeSheet(previous, npc.toObject({ flattenMaps: true }).statBlock as Record<string, unknown>, next.block)
            suggestion = { ...suggestion, ...merged.suggestion }
            npc.statBlock = merged.block
            npc.markModified("statBlock")
            npc.sourceKind = choice?.kind === "catalog" ? "monster" : "custom"
            npc.sourceId = choice?.kind === "catalog" ? choice.id : undefined
            npc.updatedBy = ownerId
            npc.revision++
            await npc.save({ session })
            members.push(npc.permissions?.read ? npc.controllerMemberId : null)
            slots.push({ ...slot, base: intact ? npc.revision : slot.base })
        }
        await commit(job, { slots, suggestion: Object.keys(suggestion).length ? suggestion : null }, { session })
        return { slots, suggestion, members }
    })
    Object.assign(doc, { slots: result.slots, suggestion: Object.keys(result.suggestion).length ? result.suggestion : null })
    ;(await import("../combat-refresh")).refreshCombat(campaignId)
    await notifySheet(campaignId, ownerId, "npcs", result.members)
}

const readyNpc = async (campaignId: string, slot: CastSlot, session: Parameters<typeof createNpc>[1]) => (slot.state === "ready" ? Npcs.findOne({ _id: slot.npcId, campaignId, active: true }).session(session) : null)
/** A fórmula certa entra nas fichas prontas. O PV só acompanha se ninguém mexeu nelas desde que foram escritas. */
async function amend(job: CastJob) {
    const { doc } = job
    const { campaignId, ownerId } = doc
    const problem = problemOf(doc)
    const before = doc.written as StatBlock | null
    if (!problem || !before) return
    const formula = await correct(job, before, problem, { trace: doc.trace, passages: await passagesOf(job, [doc.name]) })
    if (!formula) return
    const next = { ...before, hitPointsFormula: formula }
    const done = await ownerTransaction(campaignId, ownerId, async (_viewer, session) => {
        const held = new Map<CastSlot, NonNullable<Awaited<ReturnType<typeof readyNpc>>>>()
        for (const slot of doc.slots) {
            const npc = await readyNpc(campaignId, slot, session)
            if (!npc) continue
            const placed = !!(await Tokens.exists({ campaignId, $or: [{ "live.npcId": slot.npcId }, { "draft.npcId": slot.npcId }, { "base.npcId": slot.npcId }] }).session(session))
            // Alguém mexeu enquanto a IA respondia: a decisão volta para o mestre. Conferido em todas antes de gravar a primeira.
            if (!isIntact(npc, slot.base, placed)) return null
            held.set(slot, npc)
        }
        if (!held.size) return null
        await touch(campaignId, session)
        const slots: CastSlot[] = []
        const members: (string | null | undefined)[] = [], changed: { id: string; from: number; to: number }[] = []
        for (const slot of doc.slots) {
            const npc = held.get(slot)
            if (!npc) {
                slots.push(slot)
                continue
            }
            const from = npc.hpMax
            npc.statBlock = mergeSheet(before, npc.toObject({ flattenMaps: true }).statBlock as Record<string, unknown>, next).block
            npc.markModified("statBlock")
            if (formula !== before.hitPointsFormula) {
                const life = lifeOf(next, doc.hp, [])
                npc.hpMax = npc.hpCurrent = life.value
                npc.set("roll", life.roll)
            }
            npc.updatedBy = ownerId
            npc.revision++
            await npc.save({ session })
            members.push(npc.permissions?.read ? npc.controllerMemberId : null)
            changed.push({ id: String(npc._id), from, to: npc.hpMax })
            slots.push({ ...slot, base: npc.revision })
        }
        // Sem o número antigo ao lado: a escolha entre os dois foi feita.
        const issues = sheetIssues(next as Parameters<typeof sheetIssues>[0])
        const set = { slots, written: next, issues, warnings: texts(issues), fix: { ...doc.fix, allowed: true, done: true } }
        await commit(job, set, { session })
        return { set, members, changed }
    })
    if (!done) return
    Object.assign(doc, done.set)
    for (const { id, from, to } of done.changed) await recordAudit({ userId: ownerId, entidade: "NpcCampanha", entidadeId: id, acao: "ATUALIZAR", antes: { hpMax: from }, depois: { campaignId, operation: "elenco corrigir", hpMax: to } })
    await notifySheet(campaignId, ownerId, "npcs", done.members)
}

export async function runSheet(job: CastJob) {
    const { doc } = job
    await advance(job, { sheet: { ...doc.sheet, state: "running", failure: null } })
    if (doc.sheet.task === "fix") {
        await amend(job)
        await commit(job, { sheet: { ...doc.sheet, state: "ready", task: null, failure: null } })
        return liveSlots(doc.slots).length
    }
    const rewriting = doc.sheet.task === "rewrite"
    const reused = doc.written && !rewriting ? ({ block: doc.written as StatBlock, trace: doc.trace, issues: issuesOf(doc), review: doc.review } satisfies Written) : null
    const written = reused ?? (await write(job))
    const notes = masterNotesOf(await scriptOf(job), new Set(doc.places.flatMap((place) => place.rowId ?? [])))
    if (rewriting) await redo(job, written)
    // Só depois de refeitas: a ficha anterior é o que diz o que o mestre mudou.
    if (!reused) await commit(job, { written: written.block, trace: written.trace, issues: written.issues, warnings: texts(written.issues), resolved: [], review: written.review, sheet: { ...doc.sheet, task: "create" } })
    await fill(job, written, notes)
    await commit(job, { sheet: { ...doc.sheet, state: "ready", task: null, failure: null } })
    return liveSlots(doc.slots).length
}
