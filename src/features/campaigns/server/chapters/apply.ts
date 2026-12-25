import { randomUUID } from "node:crypto"
import type { ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { fromPlan } from "../../chapters/adopt"
import { CHAPTER_LIMITS as L, isCast } from "../../chapters/constants"
import { changedOutside, marksOf, takesUpdate } from "../../chapters/preview"
import { absorbCommands, isLived } from "../../chapters/sessions"
import { effectivePart, updatedPart, type PartContent, type SessionOption } from "../../chapters/types"
import type { JournalEntryKind } from "../../journal/constants"
import { emptyDetails } from "../../journal/details"
import { chapterPreps } from "../../models/chapters"
import { JournalEntries, type JournalEntryDoc } from "../../models/journal"
import { applyPlan, PlanError } from "../../plan/commands"
import { PLAN_LIMITS, PLAN_SECTIONS } from "../../plan/constants"
import type { PlanBlock, PlanCommand } from "../../plan/schema"
import { planTree } from "../../plan/tree"
import type { PlanContent } from "../../plan/types"
import { hasHappened } from "../../plan/view"
import { recordOf } from "../analysis/records"
import { createEntryIn, ownerTransaction, updateEntryIn } from "../journal/entries"
import { notifyJournal } from "../journal/realtime"
import type { JournalViewer } from "../journal/visibility"
import { livedEntries } from "../plan/facts"
import { contentOf, planConflict, storePlan } from "../plan/plan"
import { notifyPlan } from "../plan/realtime"
import { checkReferences } from "../plan/references"
import { snapshot } from "../plan/versions"
import { nodeChanges, onlyNews } from "../structure/approve"
import { blankSheet, linked, longText, plain, sheetInput, textOf, type Resolve } from "../structure/sheets"
import { chapterConflict, chapterMissing, chapterRunning } from "./access"
import { storeParts, type StoredPart } from "./parts"
import { requestAssembly } from "../atlas/assembly/request"
import { requestDistribution } from "../cast/distribution/request"
import { auditChapter, notifyChapters } from "./realtime"
import { planDocOf } from "./round"
import { chapterState, type ChapterState } from "./state"
import { countApproved, countItems, countSuggestions, measurePreparation } from "../preparation-telemetry"

/**
 * Aplicação de um capítulo (DND-129): fichas, plano, proposta e auditoria numa transação só. Ou entra tudo o que o mestre
 * confirmou, ou não entra nada; e nada fora do capítulo muda.
 */

/** Id usado na proposta → entrada que existe. O que foi recusado ou excluído vira só texto. */
async function resolverOf(campaignId: string, parts: readonly StoredPart[], session: ClientSession): Promise<Resolve> {
    const entries = new Map(parts.flatMap((part) => (isCast(part.kind) ? [[part.id, part.applied?.entryId ?? null] as const] : [])))
    const cited = new Set([...(JSON.stringify(parts.map(updatedPart)).match(/\b[a-f0-9]{24}\b/g) ?? []), ...[...entries.values()].flatMap((id) => id ?? [])])
    const alive = await JournalEntries.find({ campaignId, deletedAt: null, _id: { $in: [...cited] } }).select({ kind: 1 }).session(session).lean<Pick<JournalEntryDoc, "_id" | "kind">[]>()
    const kinds = new Map<string, JournalEntryKind>(alive.map((row) => [String(row._id), row.kind]))
    return (id) => {
        const entryId = entries.has(id) ? entries.get(id) : id
        const kind = entryId && kinds.get(entryId)
        return kind ? { id: entryId, kind } : null
    }
}

/* ------------------------------------------------------------------ fichas */

const PEOPLE: ReadonlySet<string> = new Set(["npc", "character", "faction"])

/** Cria as fichas e só depois as liga umas às outras. Registro que já existe é usado como está. */
async function placeSheets(viewer: JournalViewer, { parts, records }: ChapterState, session: ClientSession): Promise<{ parts: StoredPart[]; resolve: Resolve; created: number; reused: number }> {
    const fresh = new Map<string, ReturnType<typeof blankSheet>>()
    const placed: StoredPart[] = []
    let reused = 0
    for (const part of parts) {
        if (!isCast(part.kind) || part.status !== "pending") {
            placed.push(part)
            continue
        }
        const record = recordOf(records, part.target)
        if (!record && part.target !== "new") throw chapterConflict()
        if (!record?.entry) {
            const input = blankSheet(part.kind, effectivePart(part).title, record)
            await createEntryIn(viewer, session, `chapter:${part.id}`, input, part.id)
            fresh.set(part.id, input)
        } else reused++
        placed.push({ ...part, status: "approved", news: false, applied: { entryId: record?.entry?.id ?? part.id } })
    }
    const resolve = await resolverOf(viewer.campaignId, placed, session)
    for (const part of placed) {
        const base = fresh.get(part.id)
        if (!base) continue
        const content = effectivePart(part)
        const participants = [...new Set(content.participants.flatMap((id) => (PEOPLE.has(resolve(id)?.kind ?? "") ? resolve(id)!.id : [])))]
        const details = { ...emptyDetails(), scope: content.scope, participants: participants.map((id) => ({ kind: "entry" as const, id, count: 1 })) }
        await updateEntryIn(viewer, session, part.id, 1, sheetInput(part, content, { ...base, details }, resolve), { history: false })
    }
    return { parts: placed, resolve, created: fresh.size, reused }
}

/* ------------------------------------------------------------------ plano */

/** O texto com os links; se eles o fizerem passar do limite, ficam os nomes. */
function fitted(title: string, text: string, resolve: Resolve, max: number) {
    const found = [linked(text, resolve), plain(text)].find((value) => value.length <= max)
    if (found === undefined) throw longText(title, max)
    return found
}
function blockOf(part: StoredPart, content: PartContent, resolve: Resolve): PlanBlock {
    const entryOf = (id: string | null) => (id && resolve(id)?.id) || null
    return {
        id: part.id,
        section: part.section!,
        title: content.title,
        text: fitted(content.title, textOf(content.segments), resolve, PLAN_LIMITS.block),
        entryId: entryOf(content.entry),
        ways: content.ways.slice(0, PLAN_LIMITS.ways).map((way) => ({ id: way.id, text: fitted(content.title, way.text, resolve, PLAN_LIMITS.way), entryId: entryOf(way.entry) })),
        requires: part.section === "situation" ? [...new Set(content.requires)] : [],
    }
}
const BLOCK_FIELDS = { title: "title", segments: "text", entry: "entryId", ways: "ways", requires: "requires" } as const satisfies Partial<Record<keyof PartContent, keyof PlanBlock>>
/** Numa atualização, só o que mudou: o resto do bloco fica como o mestre o deixou no plano. */
const updatedBlock = (before: PlanBlock, next: PlanBlock, update: Partial<PartContent>): PlanBlock => ({ ...before, ...Object.fromEntries(Object.entries(BLOCK_FIELDS).flatMap(([key, field]) => (key in update ? [[field, next[field]]] : []))) })

/** O plano com o capítulo aprofundado. `joined`: sessões que passaram a fazer parte de outra. */
export function planWithChapter(before: PlanContent, chapterId: string, { parts, places, sessions, estimates }: Pick<ChapterState, "parts" | "places" | "sessions" | "estimates">, resolve: Resolve, open: ReadonlySet<string>): { plan: PlanContent; joined: Map<string, string> } {
    let plan = before
    const run = (...commands: PlanCommand[]) => {
        if (commands.length) plan = applyPlan(plan, commands)
    }
    const node = (id: string) => plan.nodes.find((row) => row.id === id)
    const taken = (part: StoredPart) => part.status === "pending" || takesUpdate(part, places.get(part.id)!)

    /* blocos */
    const chapter = node(chapterId)!
    const blocks = parts.filter((part) => part.kind === "block" && part.status !== "rejected" && taken(part))
    const brief = [...chapter.brief]
    for (const part of blocks) {
        const next = blockOf(part, updatedPart(part), resolve)
        const at = brief.findIndex((block) => block.id === part.id)
        if (at < 0) brief.push(next)
        else brief[at] = updatedBlock(brief[at]!, next, part.update ?? {})
    }
    if (brief.length > PLAN_LIMITS.blocks) throw new DomainError(400, `Um capítulo aceita até ${PLAN_LIMITS.blocks} trechos. Recuse alguns antes de aplicar.`, "PLAN_LIMIT")
    brief.sort((a, b) => PLAN_SECTIONS.indexOf(a.section) - PLAN_SECTIONS.indexOf(b.section))
    run({ type: "update", id: chapterId, changes: { brief, status: "prepared" } })

    /* sessões: cada uma no lugar dela, entre as que já existem */
    const place = (id: string, parentId: string, previous: string | null, first: number | null) => {
        const siblings = planTree(plan).childrenOf(parentId).filter((row) => row.id !== id)
        return previous ? siblings.findIndex((row) => row.id === previous) + 1 : first
    }
    const orderOf = (id: string) => node(id)!.order
    let previous: string | null = null
    for (const session of sessions) {
        const known = node(session.id)
        if (!known) {
            const next = planTree(plan).childrenOf(chapterId).findIndex((row) => open.has(row.id))
            run({ type: "add", id: session.id, kind: "session", parentId: chapterId, index: place(session.id, chapterId, previous, next < 0 ? null : next), changes: { title: session.title, status: "suggested" } })
        } else if (previous && known.order < orderOf(previous)) run({ type: "move", id: session.id, parentId: chapterId, index: place(session.id, chapterId, previous, null) })
        previous = session.id
    }
    /* a que saiu da divisão entrega o que era dela à que ficou com a maior parte */
    const joined = new Map<string, string>()
    const wanted = new Set(sessions.map((session) => session.id))
    for (const id of open) {
        if (wanted.has(id) || !sessions.length) continue
        const covers = new Set((node(id)!.session?.covers ?? []).map((cover) => cover.id))
        const shared = (row: (typeof sessions)[number]) => row.covers.filter((cover) => covers.has(cover)).length
        const holder = sessions.reduce((a, b) => (shared(b) > shared(a) ? b : a))
        // O resumo da sessão que fica vem da proposta, logo abaixo: o da que sai não conta para o limite.
        run(...absorbCommands(plan, node(holder.id)!, { ...node(id)!, summary: "" }))
        joined.set(id, holder.id)
    }

    /* marcos: primeiro o lugar de cada um; depois o conteúdo, quando tudo a que eles levam já existe */
    const milestones = parts.filter((part) => part.kind === "milestone" && part.status !== "rejected")
    for (const part of milestones) if (part.status === "pending" && !node(part.id)) run({ type: "add", id: part.id, kind: "milestone", parentId: chapterId, index: null, changes: { title: effectivePart(part).title, status: "prepared" } })
    const known = new Set(milestones.map((part) => part.id))
    for (const session of sessions) {
        let last: string | null = null
        for (const id of session.covers.filter((cover) => known.has(cover) && node(cover))) {
            const row = node(id)!
            if (row.parentId !== session.id || (last && row.order < orderOf(last))) {
                // Um caminho entre o marco e a sessão que passa a contê-lo não leva mais a lugar nenhum.
                const loops = plan.paths.filter((path) => (path.from === id && path.to === session.id) || (path.from === session.id && path.to === id))
                run(...loops.map((path): PlanCommand => ({ type: "disconnect", id: path.id })), { type: "move", id, parentId: session.id, index: place(id, session.id, last, 0) })
            }
            last = id
        }
    }
    for (const part of milestones.filter(taken)) {
        const changes = onlyNews({ id: part.id, update: part.status === "pending" ? null : part.update }, nodeChanges(part, updatedPart(part), plan, resolve), plan)
        run({ type: "update", id: part.id, changes })
    }
    for (const session of sessions) {
        const row = node(session.id)!
        const next = estimates.get(session.id)!
        // A duração que o mestre escreveu na sessão fica enquanto o conteúdo previsto for o mesmo.
        const same = row.session && JSON.stringify(row.session.covers) === JSON.stringify(next.covers)
        run({ type: "update", id: session.id, changes: { title: session.title, summary: session.summary, session: same ? row.session : next } })
    }
    return { plan, joined }
}

/** Se algo de fora do capítulo mudou, nada é gravado. */
export function assertOnlyChapter(before: PlanContent, after: PlanContent, chapterId: string) {
    if (changedOutside(before, after, chapterId).length) throw new DomainError(409, "Aplicar mudaria algo fora deste capítulo, então nada foi gravado. Prepare o capítulo de novo.", "CHAPTER_SCOPE")
}

/** A parte depois de aplicada, com a marca de como ficou no plano. */
function settled(part: StoredPart, places: ChapterState["places"], after: PlanContent, chapterId: string, marks: ReadonlyMap<string, string>): StoredPart {
    if (isCast(part.kind) || part.status === "rejected") return part
    const place = places.get(part.id)!
    const updates = takesUpdate(part, place)
    if (part.status === "approved" && !updates) return part
    const { take: _take, ...rest } = part
    const update = updates ? part.update! : {}
    const written = place === "changed" ? { ...part.edit, ...fromPlan(part, after, chapterId) } : part.edit
    const edit = Object.fromEntries(Object.entries(written ?? {}).filter(([key]) => !(key in update)))
    return { ...rest, status: "approved", news: false, machine: { ...part.machine, ...update }, edit: Object.keys(edit).length ? edit : null, update: null, last: marks.get(part.id) ?? null }
}

export const applyChapter = (...args: Parameters<typeof apply>) => measurePreparation("chapter.apply", () => apply(...args))

async function apply(campaignId: string, userId: string, chapterId: string, revision: number, { planRevision, expected }: { planRevision: number; expected: readonly string[] }) {
    const { viewer, created, reused, fresh, updated } = await ownerTransaction(campaignId, userId, async (viewer, session) => {
        const own = viewer.campaignId
        const doc = await chapterPreps().findOne({ _id: chapterId, campaignId: own }, { session })
        if (!doc) throw chapterMissing()
        if (doc.state === "running") throw chapterRunning()
        if (doc.revision !== revision) throw chapterConflict()
        const plan = await planDocOf(own, session)
        if (!plan || plan.revision !== planRevision) throw planConflict()
        const before = contentOf(plan)
        const chapter = before.nodes.find((node) => node.id === chapterId)
        if (chapter?.kind !== "chapter") throw chapterMissing()
        if (hasHappened(chapter, await livedEntries(own, before, session))) throw new DomainError(409, "Este capítulo já aconteceu e não muda mais.", "PLAN_LIVED")

        const state = await chapterState(doc, before, session)
        const { changes, blocked, tied, scripted, counts } = state.preview
        if (blocked.length) throw new DomainError(409, "Escolha a quem cada ficha se refere antes de aplicar.", "AMBIGUOUS")
        if (tied.length) throw new DomainError(409, `Nada foi gravado: “${tied[0]!.by}”, de fora deste capítulo, está ligado à sessão “${tied[0]!.session}”, que sairia nesta divisão. Escolha uma divisão que a mantenha ou mude essa ligação no plano.`, "CHAPTER_SCOPE")
        if (scripted.length) throw new DomainError(409, `Nada foi gravado: a sessão “${scripted[0]!}” já tem roteiro e sairia do plano nesta divisão. Escolha uma divisão que a mantenha ou una as sessões na linha do tempo, que junta os roteiros.`, "SESSION_SCRIPT")
        if (changes.length !== expected.length || changes.some((change) => !expected.includes(change))) throw chapterConflict()
        if (!changes.length) throw new DomainError(400, "Não há nada novo para aplicar.", "NOTHING_TO_APPLY")
        if (counts.sheets > L.sheets) throw new DomainError(400, `Uma aplicação cria até ${L.sheets} fichas. Recuse algumas e prepare de novo depois.`, "CHAPTER_LIMIT")

        const { parts, resolve, created, reused } = await placeSheets(viewer, state, session)
        const open = new Set(before.nodes.filter((node) => node.parentId === chapterId && node.kind === "session" && node.session && !isLived(before, node.id, state.lived)).map((node) => node.id))
        const { plan: after, joined } = (() => {
            try {
                return planWithChapter(before, chapterId, { ...state, parts }, resolve, open)
            } catch (error) {
                throw error instanceof PlanError ? new DomainError(400, error.message, error.code) : error
            }
        })()
        assertOnlyChapter(before, after, chapterId)
        await checkReferences(own, before, after, session)
        const lastVersion = await snapshot(viewer, plan.lastVersion + 1, "auto", before, session)
        await storePlan(viewer, plan, after, { operation: `chapter:${randomUUID()}`, lastVersion, originalVersion: plan.originalVersion, joined: Object.fromEntries(joined) }, session)

        const marks = marksOf(after, chapterId)
        await storeParts(own, chapterId, parts.map((part) => settled(part, state.places, after, chapterId, marks)), session)
        const options: SessionOption[] = state.options.flatMap((option) => (option.id === state.chosen ? [{ ...option, origin: "current" as const }] : option.origin === "current" ? [] : [option]))
        const now = Date.now()
        const saved = await chapterPreps().updateOne({ _id: chapterId, campaignId: own, revision }, { $set: { options, chosen: state.chosen, appliedAt: now, updatedAt: now }, $inc: { revision: 1 } }, { session })
        if (!saved.matchedCount) throw chapterConflict()
        await auditChapter(userId, chapterId, { action: "aplicar", ...counts, joined: joined.size }, session)
        const fresh = state.parts.filter((part) => part.status === "pending")
        const updated = state.parts.filter((part) => part.status === "approved" && !isCast(part.kind) && takesUpdate(part, state.places.get(part.id)!)).length
        return { viewer, created, reused, fresh, updated }
    })
    countItems("chapters", "created", created)
    countItems("chapters", "reused", reused)
    countApproved("chapters", fresh)
    countSuggestions("chapters", "accepted", updated)
    if (created) await notifyJournal(viewer.campaignId, viewer.ownerId, { kind: "owner" })
    await notifyPlan(viewer.campaignId, viewer.ownerId)
    await notifyChapters(viewer.campaignId, viewer.ownerId)
    await requestAssembly(viewer.campaignId, viewer.ownerId, "chapter")
    await requestDistribution(viewer.campaignId, viewer.ownerId)
}
