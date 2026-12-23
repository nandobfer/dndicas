import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { CAST_KINDS, CHAPTER_LIMITS as L, CHAPTER_PART_LABELS, isCast, type CastKind, type ChapterPartKind } from "../../chapters/constants"
import { matchParts, type PartDraft } from "../../chapters/merge"
import { unitsOf } from "../../chapters/preview"
import { chapterCastOutput, minutesOutput, namesOutput, partRedoOutput, routesOutput, situationsOutput, waysOutput, type AiCastSheet, type AiRouteMilestone, type AiWay, type SituationsOutput } from "../../chapters/schema"
import { draftSessions, orderUnits, suggest } from "../../chapters/sessions"
import { effectivePart, emptyPart, independentWays, type ChapterPart, type PartContent, type PartWay, type SessionDraft } from "../../chapters/types"
import { nameKey } from "../../journal/aliases"
import type { JournalEntryKind } from "../../journal/constants"
import { entryLink } from "../../journal/links"
import type { ChapterContext, ChapterPrepDoc } from "../../models/chapters"
import { PLAN_LIMITS, PLAN_SECTION_LABELS, type PlanSection } from "../../plan/constants"
import { STRUCTURE_LIMITS as S } from "../../structure/constants"
import { plainRefs, refBook, type RefBook, type RefKind, type RefTarget } from "../../structure/refs"
import type { AiSegment } from "../../structure/schema"
import type { Segment } from "../../structure/types"
import { loadRecords } from "../analysis/records"
import { withoutJournalLinks } from "../journal/markdown"
import { StageError } from "../structure/job"
import { lanes, plain, resolver, settleCast, share, sheetContent, writer, writeStage, type Reading, type Resolve, type Writer } from "../structure/reading"
import { CHAPTER_RECORDS } from "./context"
import { asks, progress, type ChapterJob } from "./job"
import { loadParts } from "./parts"
import { chapterCastInstructions, chapterCastPrompt, minutesInstructions, minutesPrompt, namesInstructions, namesPrompt, partRedoInstructions, partRedoPrompt, routesInstructions, routesPrompt, situationsInstructions, situationsPrompt, waysInstructions, waysPrompt, type PartShape, type UnitRow } from "./prompts"
import { read } from "./scope"

/** Etapas da preparação de um capítulo (DND-129): do trecho das fontes até a proposta e as sessões. Nada é gravado aqui. */

export interface Generated {
    drafts: PartDraft[]
    /** Divisões em sessões, já com nome; a identidade vem depois, junto com o que existe no plano. */
    divisions: SessionDraft[][]
    gaps: ChapterPrepDoc["gaps"]
    trimmed: number
    told: ChapterPrepDoc["told"]
}

const CAST_GROUP = 10
/** Tudo o que um capítulo pode citar com página própria. */
const ENTITIES = [...CAST_KINDS, "character"] as const satisfies readonly RefKind[]
const PEOPLE = ["npc", "character", "faction"] as const satisfies readonly RefKind[]
const codeIn = (code: string) => code.replace(/^\[\[|(?:\|.*)?\]\]$/g, "").trim()
const factCodes = (rows: readonly string[]) => new Set(rows.map((code) => code.trim().toUpperCase()))

export const newPartId = (kind: ChapterPartKind) => (isCast(kind) ? String(new mongoose.Types.ObjectId()) : randomUUID())
const draftOf = (kind: ChapterPartKind, content: PartContent, over: Partial<PartDraft> = {}): PartDraft => ({ id: null, kind, section: null, content, alerts: [], target: isCast(kind) ? "new" : null, options: [], ...over })

const entity = (id: string, kind: string, title: string, linked = true): RefTarget => ({ id, kind: kind as RefKind, title, href: linked ? entryLink(kind as JournalEntryKind, id) : null })
const place = (id: string, kind: RefKind, title: string): RefTarget => ({ id, kind, title, href: null })

type Known = ChapterPrepDoc["known"][number]
/** A proposta de antes, na forma que a correspondência espera. */
const knownPart = ({ id, kind, section, title, target }: Known): ChapterPart => ({ id, kind, section, machine: emptyPart(title), edit: null, update: null, news: false, alerts: [], status: "pending", locked: false, target, options: [], last: null })

/** Quem já existe na campanha e não é uma parte desta proposta. */
function othersIn(context: ChapterContext, cast: readonly Pick<Known, "entryId" | "target">[]) {
    const taken = new Set(cast.flatMap((row) => [row.entryId ? `entry:${row.entryId}` : [], row.target ?? []].flat()))
    return context.records.filter((record) => !taken.has(record.id))
}
const recordTarget = (record: ChapterContext["records"][number]) => entity(record.entryId ?? record.id, record.kind, record.title, Boolean(record.entryId))

/** O texto cabe no plano: saem os últimos trechos e, se um só já passa, os links dele. */
export function fitSegments(rows: readonly Segment[], max: number): Segment[] {
    const kept = [...rows]
    while (kept.length > 1 && kept.reduce((sum, row) => sum + row.text.length + 2, -2) > max) kept.pop()
    return kept.map((row) => (row.text.length > max ? { ...row, text: withoutJournalLinks(row.text).slice(0, max).trim() } : row))
}

/** Na resposta que lista o elenco novo, quem ainda não tem código é citado pelo nome. O nome fica como a IA o escreveu, para a conferência do modo Fiel reconhecer o mesmo trecho. */
export function namedBook(book: RefBook, people: readonly { target: RefTarget; aliases: readonly string[] }[]): RefBook {
    const names = new Map<string, RefTarget | null>()
    for (const { target, aliases } of people) for (const key of new Set([target.title, ...aliases].map(nameKey))) names.set(key, names.has(key) && names.get(key)?.id !== target.id ? null : target)
    return {
        ...book,
        get: (code) => {
            const found = names.get(nameKey(code))
            return book.get(code) ?? (found ? { ...found, title: code.trim() } : undefined)
        },
    }
}

function waysOf(write: Writer, rows: readonly AiWay[]): PartWay[] {
    return rows.flatMap((row) => fitSegments(write.segment(row), PLAN_LIMITS.way).map((segment) => ({ ...segment, id: randomUUID() as string, entry: row.via ? (write.refs([codeIn(row.via)], ENTITIES, 1)[0] ?? null) : null })))
}
const blockText = (write: Writer, rows: readonly AiSegment[]) => fitSegments(write.segments(rows), PLAN_LIMITS.block)

function milestoneContent(write: Writer, row: AiRouteMilestone, order: number, self: string, resolve: { situation: Resolve; before: Resolve; next: Resolve }): PartContent {
    const requires = row.requires.map(resolve.before)
    const parent = row.situation ? resolve.situation(row.situation) : null
    if (requires.includes(null) || (row.situation && !parent)) write.miss()
    return {
        ...emptyPart(row.title, order),
        parent,
        segments: write.segments(row.text),
        involved: write.refs(row.involved, ENTITIES, S.involved),
        requires: [...new Set(requires.flatMap((id) => (id && id !== self ? [id] : [])))],
        conditions: write.clauses(row.conditions),
        choices: row.choices.flatMap((choice) => {
            const to = choice.to ? resolve.next(choice.to) : null
            if (choice.to && !to) write.miss()
            return write.clauses([choice]).map((clause) => ({ ...clause, target: to === self ? null : to }))
        }),
        consequences: write.clauses(row.consequences),
    }
}

function castContent(write: Writer, member: Pick<Member, "id" | "kind" | "name" | "aliases">, order: number, sheet: AiCastSheet | undefined): PartContent {
    return {
        ...emptyPart(member.name, order),
        ...sheetContent(write, member.name, member.aliases, order, member.kind, sheet, member.id),
        scope: member.kind === "quest" ? (sheet?.scope ?? null) : null,
        participants: member.kind === "encounter" && sheet ? write.refs(sheet.participants, PEOPLE, S.involved).filter((id) => id !== member.id) : [],
    }
}

interface Member {
    /** O que os textos da proposta citam: a parte dela ou, sem parte, a entrada que já existe. */
    id: string
    kind: CastKind
    name: string
    aliases: string[]
    role: string
    facts: string[]
    /** Vira ou continua sendo parte da proposta; sem isso, é só um registro da campanha. */
    part: boolean
    /** Já tem registro: aqui só o papel dele neste capítulo é escrito. */
    present: boolean
    /** O mestre recusou: continua fora. */
    out: boolean
    linked: boolean
    target: string | null
    options: string[]
}

const roleOf = (row: { role: string; facts: string[] }): AiSegment => ({ text: row.role, cites: row.facts, invented: false })

/** Dá identidade ao elenco antes das fichas: a parte que já existia, o registro da campanha com o mesmo nome ou alguém novo. */
async function settleMembers(job: ChapterJob, reading: Reading, book: RefBook, rows: SituationsOutput["cast"]): Promise<Member[]> {
    const { known, campaignId, config } = job.doc
    const byId = new Map(known.map((part) => [part.id, part]))
    const cast = rows.filter((row) => config.freedom !== "faithful" || row.facts.some((code) => reading.byCode.has(code.trim().toUpperCase())))
    const claimed = cast.map((row) => (row.is ? (book.get(codeIn(row.is))?.id ?? null) : null))
    const matched = matchParts(known.map(knownPart), cast.map((row, i) => draftOf(row.kind, emptyPart(row.name), { id: claimed[i] })))
    // Lido agora, e não do contexto: um registro com o mesmo nome, mesmo que ninguém cite aqui, não pode virar um segundo.
    const mine = new Set(known.flatMap((part) => part.entryId ?? []))
    const records = (await loadRecords(campaignId, null)).filter((record) => CHAPTER_RECORDS.has(record.kind) && !mine.has(record.entry?.id ?? ""))
    const settled = settleCast(cast.map((row, i) => ({ ...row, claimed: records.find((record) => (record.entry?.id ?? record.id) === claimed[i])?.id ?? null })), records)
    const seen = new Set<string>()
    return cast.flatMap((row, i): Member[] => {
        const base = { kind: row.kind, name: row.name, aliases: row.aliases, role: row.role, facts: row.facts }
        const part = matched[i] && byId.get(matched[i].id)
        const own = part?.target ? { target: part.target, options: [] } : settled[i]!
        const record = own.target ? records.find((row) => row.id === own.target) : undefined
        const member: Member = part
            ? { ...base, ...own, id: part.id, part: !part.entryId, present: Boolean(part.entryId || own.target?.startsWith("entry:")), out: part.out, linked: !part.out }
            : record?.entry || record?.kind === "character"
              ? { ...base, ...own, id: record.entry?.id ?? record.id, part: false, present: true, out: false, linked: Boolean(record.entry) }
              : { ...base, ...own, id: newPartId(row.kind), part: true, present: false, out: false, linked: true }
        if (seen.has(member.id)) return []
        seen.add(member.id)
        return [member]
    })
}

/** Uma rodada inteira. */
export async function prepare(job: ChapterJob): Promise<Generated> {
    const { doc, settings } = job
    const { config, known } = doc
    const context = doc.context!
    const own = settings.structurer.instructions
    const run = asks(job)
    const { reading, gaps, trimmed } = await read(job)
    const knownParts = known.map(knownPart)
    const alive = known.filter((part) => !part.out)
    const outIds = new Set(known.flatMap((part) => (part.out ? [part.id] : [])))
    const outTitles = (test: (part: Known) => boolean) => known.filter((part) => part.out && part.title && test(part)).map((part) => part.title)
    const cast = alive.filter((part) => isCast(part.kind))
    const others = othersIn(context, cast)
    const roles = new Map(others.map((record) => [record.entryId ?? record.id, record.role]))

    /* situações */
    await progress(job, "situations", 0, 1)
    const placesIn = (section: PlanSection, kind: RefKind) => alive.filter((part) => part.section === section).map((part) => place(part.id, kind, part.title))
    const existing = refBook([...cast.map((part) => entity(part.id, part.kind, part.title)), ...others.map(recordTarget), ...placesIn("situation", "situation"), ...placesIn("revelation", "revelation")])
    const loose = alive.flatMap((part) => (part.section === "goal" || part.section === "conflict" ? [{ label: PLAN_SECTION_LABELS[part.section], title: part.title }] : []))
    const told = await writeStage(run, reading, existing, "situations", situationsOutput, {
        instructions: situationsInstructions(own, config.freedom),
        prompt: situationsPrompt(context, reading.context, { book: existing, roles, loose, out: outTitles((part) => part.kind !== "milestone") }),
    }, (output) => output.cast.map(roleOf))
    const members = await settleMembers(job, reading, existing, told.cast)
    const active = members.filter((member) => !member.out)
    const book = namedBook(existing, members.map((member) => ({ target: entity(member.id, member.kind, member.name, member.linked), aliases: member.aliases })))

    const drafts: PartDraft[] = []
    const push = (kind: ChapterPartKind, from: RefBook, build: (write: Writer) => PartContent, over: Partial<PartDraft> = {}) => {
        const write = writer(reading, from)
        const content = build(write)
        // Bloco sem nada aproveitável não ocupa lugar na revisão; no modo Fiel, nem um marco que só tem nome.
        const bare = !content.segments.length && !content.ways.length
        if (bare && (kind === "block" || (kind === "milestone" && config.freedom === "faithful" && ![content.conditions, content.choices, content.consequences].some((rows) => rows.length)))) return
        drafts.push(draftOf(kind, content, { ...over, alerts: write.alerts() }))
    }
    /** O id definitivo de cada bloco de uma seção: o que ele atualiza ou um novo. */
    const reserve = (section: PlanSection, kind: RefKind | null, rows: readonly { is: string | null; title: string }[]) => {
        const claims = rows.map((row) => {
            const found = kind && row.is ? existing.get(codeIn(row.is)) : undefined
            return found?.kind === kind ? found!.id : null
        })
        return matchParts(knownParts, rows.map((row, i) => draftOf("block", emptyPart(row.title), { section, id: claims[i] }))).map((part) => part?.id ?? newPartId("block"))
    }
    push("block", book, (write) => ({ ...emptyPart(""), segments: blockText(write, told.opening) }), { section: "opening" })
    for (const [section, rows] of [["goal", told.goals], ["conflict", told.conflicts]] as const) {
        const ids = reserve(section, null, rows)
        rows.forEach((row, order) => push("block", book, (write) => ({ ...emptyPart(row.title, order), segments: blockText(write, row.text) }), { section, id: ids[order] }))
    }
    const situationIds = reserve("situation", "situation", told.situations)
    const earlier = new Map<string, string>()
    told.situations.forEach((row, order) => {
        const id = situationIds[order]!
        // Só o que vem antes pode ser exigido: em círculo, nada aconteceria.
        const requires = row.after.flatMap((title) => earlier.get(nameKey(codeIn(title))) ?? [])
        push("block", book, (write) => ({ ...emptyPart(row.title, order), segments: blockText(write, row.text), ways: waysOf(write, row.ways), requires: [...new Set(requires)] }), { section: "situation", id })
        earlier.set(nameKey(row.title), id)
    })
    const revelationIds = reserve("revelation", "revelation", told.revelations)
    told.revelations.forEach((row, order) => push("block", book, (write) => ({ ...emptyPart(row.title, order), segments: blockText(write, row.text), ways: waysOf(write, row.ways) }), { section: "revelation", id: revelationIds[order] }))

    /* outras formas de chegar às descobertas que só têm uma */
    const people = [...active.map((member) => entity(member.id, member.kind, member.name, member.linked)), ...cast.filter((part) => !members.some((member) => member.id === part.id)).map((part) => entity(part.id, part.kind, part.title)), ...others.map(recordTarget)]
    for (const member of active) roles.set(member.id, plain(reading, existing, [roleOf(member)]) || roles.get(member.id) || "")
    const single = () => drafts.filter((draft) => draft.section === "revelation" && !outIds.has(draft.id!) && independentWays(draft.content.ways) < L.routes)
    const clean = (rows: readonly { text: string }[]) => rows.map((row) => withoutJournalLinks(row.text)).join(" ")
    if (single().length) {
        const wanted = single()
        const list = refBook([...people, ...wanted.map((draft) => place(draft.id!, "revelation", draft.content.title))])
        const { revelations } = await writeStage(run, reading, list, "situations", waysOutput, {
            instructions: waysInstructions(own, config.freedom),
            prompt: waysPrompt(context, reading.context, { book: list, roles, wanted: wanted.map((draft) => `${list.codeOf(draft.id!)} | ${draft.content.title} | ${clean(draft.content.segments)} | já existe: ${clean(draft.content.ways) || "nada"}`) }),
        })
        for (const row of revelations) {
            const draft = wanted.find((draft) => draft.id === list.get(codeIn(row.code))?.id)
            if (!draft) continue
            const write = writer(reading, list)
            draft.content.ways = [...draft.content.ways, ...waysOf(write, row.ways)].slice(0, PLAN_LIMITS.ways)
            draft.alerts = [...new Set([...draft.alerts, ...write.alerts()])]
        }
    }
    for (const draft of single()) draft.alerts = [...draft.alerts, "single"]

    /* elenco */
    const roster = refBook(people)
    const outline = drafts.filter((draft) => !outIds.has(draft.id ?? "")).map((draft) => `${PLAN_SECTION_LABELS[draft.section!]}${draft.content.title ? ` — ${draft.content.title}` : ""}: ${[clean(draft.content.segments), clean(draft.content.ways)].filter(Boolean).join(" / ")}`).join("\n").slice(0, 24_000)
    const groups = Array.from({ length: Math.ceil(active.length / CAST_GROUP) }, (_, i) => active.slice(i * CAST_GROUP, (i + 1) * CAST_GROUP))
    let done = 0
    await progress(job, "cast", 0, Math.max(1, groups.length))
    const answers = await lanes(groups, settings.concurrency, async (group) => {
        const facts = share(reading, factCodes(group.flatMap((member) => member.facts)), group.flatMap((member) => [member.name, ...member.aliases]))
        const codes = (present: boolean) => group.filter((member) => member.present === present).map((member) => roster.codeOf(member.id)!)
        const output = await writeStage(run, reading, roster, "cast", chapterCastOutput, { instructions: chapterCastInstructions(own, config.freedom), prompt: chapterCastPrompt(context, facts, { situations: outline, book: roster, roles, sheets: codes(false), present: codes(true) }) })
        await progress(job, "cast", ++done, groups.length)
        return output
    })
    const byMember = <T extends { code: string }>(rows: readonly T[]) => new Map(rows.map((row) => [roster.get(codeIn(row.code))?.id, row]))
    const sheets = byMember(answers.flatMap((answer) => answer.sheets))
    const present = byMember(answers.flatMap((answer) => answer.roles))
    active.forEach((member, order) => {
        // Sem resposta, fica ao menos o papel que as situações lhe deram.
        const fallback = (write: Writer, rows: Segment[]) => (rows.length || !member.role ? rows : write.segments([roleOf(member)]))
        if (member.part)
            push(member.kind, roster, (write) => {
                const content = castContent(write, member, order, member.present ? undefined : sheets.get(member.id))
                return { ...content, segments: fallback(write, content.segments) }
            }, { id: member.id, target: member.target, options: member.options })
        if (member.present) push("block", roster, (write) => ({ ...emptyPart(member.name, order), entry: member.linked ? member.id : null, segments: fitSegments(fallback(write, blockText(write, present.get(member.id)?.text ?? [])), PLAN_LIMITS.block) }), { section: "role" })
    })

    /* marcos e consequências */
    await progress(job, "routes", 0, 1)
    const inPlan = new Set(context.milestones.map((row) => row.id))
    const milestoneTargets = [...context.milestones, ...alive.filter((part) => part.kind === "milestone" && !inPlan.has(part.id))]
    const current = new Set([...context.milestones.filter((row) => row.own).map((row) => row.id), ...alive.filter((part) => part.kind === "milestone").map((part) => part.id)])
    const situations = drafts.filter((draft) => draft.section === "situation" && !outIds.has(draft.id!))
    const stage = refBook([...people, ...situations.map((draft) => place(draft.id!, "situation", draft.content.title)), ...context.chapters.map((row) => place(row.id, "chapter", row.title)), ...milestoneTargets.map((row) => place(row.id, "milestone", row.title))])
    const routes = await writeStage(run, reading, stage, "routes", routesOutput, {
        instructions: routesInstructions(own, config.freedom),
        prompt: routesPrompt(context, reading.context, { situations: outline, book: stage, roles, existing: stage.rows.filter((row) => current.has(row.target.id)).map((row) => `${row.code} | ${row.target.title}`).join("\n"), out: outTitles((part) => part.kind === "milestone") }),
    })
    const claims = routes.milestones.map((row) => {
        const id = row.is ? stage.get(codeIn(row.is))?.id : undefined
        return id && current.has(id) ? id : null
    })
    const ids = matchParts(knownParts, routes.milestones.map((row, i) => draftOf("milestone", emptyPart(row.title), { id: claims[i] }))).map((part) => part?.id ?? newPartId("milestone"))
    const titles = new Map(routes.milestones.map((row, i) => [nameKey(row.title), ids[i]!]))
    const past = context.milestones.filter((row) => !row.own).map((row) => row.id)
    const chapterIds = new Set(context.chapters.map((row) => row.id))
    const only = (find: Resolve, allowed: (id: string) => boolean): Resolve => (code) => {
        const id = find(code)
        return id && allowed(id) ? id : null
    }
    routes.milestones.forEach((row, order) => {
        const self = ids[order]!
        const before = new Set([...past, ...ids.slice(0, order)])
        push("milestone", stage, (write) => milestoneContent(write, row, order, self, {
            situation: resolver(stage, ["situation"], new Map(situations.map((draft) => [nameKey(draft.content.title), draft.id!]))),
            before: only(resolver(stage, ["milestone"], titles), (id) => before.has(id)),
            next: only(resolver(stage, ["chapter", "milestone"], titles), (id) => ids.includes(id) || chapterIds.has(id) || inPlan.has(id)),
        }), { id: self })
    })
    // Nada depende nem leva a algo que ficou de fora.
    const settledIds = new Set(drafts.map((draft) => draft.id))
    const gone = new Set([...situationIds, ...ids].filter((id) => !settledIds.has(id)))
    for (const { content } of drafts) {
        content.requires = content.requires.filter((id) => !gone.has(id))
        content.choices = content.choices.map((choice) => (choice.target && gone.has(choice.target) ? { ...choice, target: null } : choice))
    }
    for (const section of ["success", "failure", "future"] as const) push("block", stage, (write) => ({ ...emptyPart(""), segments: blockText(write, routes[section]) }), { section })
    const impacts = routes.impacts.flatMap((row) => {
        const id = stage.get(codeIn(row.chapter))?.id
        return id && chapterIds.has(id) ? [{ chapterId: id, reason: plainRefs(row.reason, stage) }] : []
    })
    if (!drafts.length) throw new StageError("empty", true)

    const divisions = await sessionsFor(job, drafts.filter((draft) => !outIds.has(draft.id ?? "")))
    if (config.freedom === "faithful") await progress(job, "check", 1, 1)
    return { drafts, divisions, gaps, trimmed, told: [...new Map(impacts.map((row) => [row.chapterId, row])).values()] }
}

/** A IA estima cada unidade e dá nome às divisões; quem soma e divide é o servidor. */
async function sessionsFor(job: ChapterJob, drafts: readonly PartDraft[]): Promise<SessionDraft[][]> {
    const { config, context } = job.doc
    const own = job.settings.structurer.instructions
    const byId = new Map(drafts.flatMap((draft) => (draft.id ? [[draft.id, draft] as const] : [])))
    const parts = () => [...byId].map(([id, draft]): ChapterPart => ({ ...knownPart({ id, kind: draft.kind, section: draft.section, title: "", target: null, entryId: null, out: false }), machine: draft.content }))
    const units = () => orderUnits(unitsOf(parts(), new Map([...byId.keys()].map((id) => [id, "new" as const]))))
    const ordered = units()
    if (!ordered.length) return []
    await progress(job, "sessions", 0, 2)
    const rowOf = (id: string, i: number): UnitRow => {
        const { kind, content } = byId.get(id)!
        return { code: `T${i + 1}`, label: kind === "milestone" ? CHAPTER_PART_LABELS.milestone : PLAN_SECTION_LABELS.situation, title: content.title, text: withoutJournalLinks(content.segments.map((row) => row.text).join(" ")) }
    }
    const rows = ordered.map((unit, i) => rowOf(unit.id, i))
    const estimate = await asks(job)("sessions", minutesOutput, { instructions: minutesInstructions(own, config.freedom), prompt: minutesPrompt(context!, rows) })
    for (const row of estimate.units) {
        const unit = ordered[rows.findIndex(({ code }) => code === codeIn(row.code).toUpperCase())]
        if (unit) Object.assign(byId.get(unit.id)!.content, { minutes: row.minutes, stop: row.stop })
    }
    await progress(job, "sessions", 1, 2)
    const timed = units()
    const divisions = suggest(timed, config)
    const groups = [...new Map(divisions.flat().map((covers) => [covers.join(), covers])).values()]
    const codeOf = new Map(ordered.map((unit, i) => [unit.id, rows[i]!.code]))
    const named = await asks(job)("sessions", namesOutput, { instructions: namesInstructions(own, config.freedom), prompt: namesPrompt(context!, rows, groups.map((covers, i) => ({ code: `J${i + 1}`, units: covers.map((id) => codeOf.get(id)!) }))) })
    const empty = refBook([])
    const names = groups.flatMap((covers, i): SessionDraft[] => {
        const row = named.sessions.find(({ code }) => codeIn(code).toUpperCase() === `J${i + 1}`)
        return row ? [{ id: "", title: plainRefs(row.title, empty), summary: plainRefs(row.summary, empty), covers }] : []
    })
    const byUnit = new Map(timed.map((unit) => [unit.id, unit]))
    return divisions.map((covers) => draftSessions(covers, [], names, byUnit, randomUUID))
}

/** Uma parte só, com a orientação do mestre; o resto da proposta não muda. */
export async function rewrite(job: ChapterJob, id: string, guidance: string): Promise<PartDraft> {
    const { config, campaignId, _id: chapterId } = job.doc
    const context = job.doc.context!
    const { reading } = await read(job)
    const parts = await loadParts(campaignId, chapterId)
    const part = parts.find((row) => row.id === id)
    if (!part) throw new StageError("empty", true)
    const shape: PartShape = isCast(part.kind) ? "cast" : (part.kind as "block" | "milestone")
    const stageName = shape === "cast" ? "cast" : shape === "milestone" ? "routes" : "situations"
    await progress(job, stageName, 0, 1)
    const now = effectivePart(part)
    const alive = parts.filter((row) => row.status !== "rejected")
    const cast = alive.filter((row) => isCast(row.kind))
    const others = othersIn(context, cast.map((row) => ({ target: row.target, entryId: row.applied?.entryId ?? null })))
    const own = alive.filter((row) => row.kind === "milestone")
    const ownIds = new Set(own.map((row) => row.id))
    const milestones = [...own.map((row) => ({ id: row.id, title: effectivePart(row).title })), ...context.milestones.filter((row) => !ownIds.has(row.id) && !row.own)]
    const book = refBook([
        ...cast.map((row) => entity(row.id, row.kind, effectivePart(row).title)),
        ...others.map(recordTarget),
        ...alive.filter((row) => row.section === "situation").map((row) => place(row.id, "situation", effectivePart(row).title)),
        ...context.chapters.map((row) => place(row.id, "chapter", row.title)),
        ...milestones.map((row) => place(row.id, "milestone", row.title)),
    ])
    const label = `${part.section ? PLAN_SECTION_LABELS[part.section] : CHAPTER_PART_LABELS[part.kind]}${now.title ? ` — ${now.title}` : ""}`
    const texts = [now.segments, now.ways, now.conditions, now.choices, now.consequences].flat().map((row) => withoutJournalLinks(row.text))
    const request = {
        instructions: partRedoInstructions(job.settings.structurer.instructions, config.freedom, shape),
        prompt: partRedoPrompt(context, share(reading, new Set(), [now.title || context.chapter.title, ...now.aliases], (fact) => shape !== "cast" && (fact.kind === "event" || fact.kind === "quest")), { label, current: texts.join("\n\n"), guidance, book, roles: new Map(others.map((row) => [row.entryId ?? row.id, row.role])) }),
    }
    const write = writer(reading, book)
    const { order } = part.machine
    const content = await (async (): Promise<PartContent> => {
        if (shape === "cast") {
            const row = await writeStage(asks(job), reading, book, stageName, partRedoOutput.cast, request)
            return castContent(write, { id, kind: part.kind as CastKind, name: row.title, aliases: row.aliases }, order, row)
        }
        const { minutes, stop } = part.machine
        if (shape === "milestone") {
            const row = await writeStage(asks(job), reading, book, stageName, partRedoOutput.milestone, request)
            const before = new Set([...context.milestones.filter((other) => !other.own).map((other) => other.id), ...own.filter((other) => effectivePart(other).order < now.order).map((other) => other.id)])
            const find = resolver(book, ["milestone"], new Map())
            const redone = milestoneContent(write, row, order, id, {
                situation: resolver(book, ["situation"], new Map()),
                before: (code) => {
                    const found = find(code)
                    return found && before.has(found) ? found : null
                },
                next: resolver(book, ["chapter", "milestone"], new Map()),
            })
            return { ...redone, parent: redone.parent ?? part.machine.parent, minutes, stop }
        }
        const row = await writeStage(asks(job), reading, book, stageName, partRedoOutput.block, request)
        const routed = part.section === "situation" || part.section === "revelation"
        return { ...part.machine, title: part.machine.title && part.section !== "role" ? row.title : part.machine.title, segments: blockText(write, row.text), ways: routed ? waysOf(write, row.ways) : [] }
    })()
    // No modo Fiel, uma versão sem apoio nas fontes não apaga a que existia.
    if (!content.segments.length && !content.ways.length) throw new StageError("invalid")
    const alone = part.section === "revelation" && independentWays(content.ways) < L.routes
    return draftOf(part.kind, content, { id, section: part.section, alerts: [...write.alerts(), ...(alone ? (["single"] as const) : [])], target: part.target, options: part.options })
}
