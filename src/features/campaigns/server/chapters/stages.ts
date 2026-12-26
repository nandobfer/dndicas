import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { CAST_KINDS, CHAPTER_LIMITS as L, CHAPTER_PART_LABELS, isCast, type CastKind, type ChapterPartKind } from "../../chapters/constants"
import { matchParts, type PartDraft } from "../../chapters/merge"
import { unitsOf } from "../../chapters/preview"
import { CAMPAIGN_CHAPTER, chapterCastOutput, namesOutput, ONE_SHOT_CHAPTER, partRedoOutput, waysOutput, type AiCastSheet, type AiRouteMilestone, type AiWay, type ChapterSituations, type SituationsOutput } from "../../chapters/schema"
import { draftSessions, orderUnits, suggest } from "../../chapters/sessions"
import { isEssentialPart, raisedParts } from "../../chapters/timing"
import { effectivePart, emptyPart, independentWays, type ChapterPart, type PartContent, type PartWay, type SessionDraft } from "../../chapters/types"
import { nameKey } from "../../journal/aliases"
import type { JournalEntryKind } from "../../journal/constants"
import { entryLink } from "../../journal/links"
import { join, type Context } from "../structure/prompts"
import type { ChapterContext, ChapterPrepDoc } from "../../models/chapters"
import { PLAN_LIMITS, PLAN_SECTION_LABELS, type PlanSection } from "../../plan/constants"
import { STRUCTURE_LIMITS as S } from "../../structure/constants"
import { plainRefs, refBook, type RefBook, type RefKind, type RefTarget } from "../../structure/refs"
import type { AiSegment } from "../../structure/schema"
import type { Segment } from "../../structure/types"
import { loadRecords } from "../analysis/records"
import { withoutJournalLinks } from "../journal/markdown"
import { StageError } from "../structure/job"
import { slices } from "../structure/blocks"
import { roomFor } from "../structure/capacity"
import { complete, divide, inSlices, memberLabel, partition, sameMember } from "../structure/split"
import { behind, condenser, gather, lanes, listFor, listRoom, mentionedIn, overview, plain, resolver, settleCast, sheetContent, sheetPages, shorten, writer, writeStage, type Reading, type Resolve, type Writer } from "../structure/reading"
import { CHAPTER_RECORDS } from "./context"
import { contextRoom, digested, factsFor, fitTexts, outlineRoom } from "./fit"
import { asks, progress, type ChapterJob } from "./job"
import { loadParts } from "./parts"
import { chapterTable, oneShotMinutes, oneShotNames, oneShotPartRedo, oneShotRoutes, oneShotSituations } from "./one-shot"
import { chapterCastInstructions, chapterCastPrompt, minutesInstructions, minutesPrompt, namesInstructions, namesPrompt, partRedoInstructions, partRedoPrompt, routesInstructions, routesPrompt, situationsInstructions, situationsPrompt, unitRows, waysInstructions, waysPrompt, type PartShape, type UnitRow } from "./prompts"
import { read } from "./scope"

/** Etapas da preparação de um capítulo (DND-129): do trecho das fontes até a proposta e as sessões. Nada é gravado aqui. */

export interface Generated {
    drafts: PartDraft[]
    /** Divisões em sessões, já com nome; a identidade vem depois, junto com o que existe no plano. */
    divisions: SessionDraft[][]
    gaps: ChapterPrepDoc["gaps"]
    told: ChapterPrepDoc["told"]
    /** Só contagens, para acompanhar o uso das fontes. */
    counts: Record<string, number>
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

/** O texto em partes que cabem no lugar dele, na mesma ordem. Um trecho maior que uma parte perde os links e continua na seguinte. */
export function textPages(rows: readonly Segment[], max: number): Segment[][] {
    const pieces = rows.flatMap((row) => (row.text.length > max ? slices(withoutJournalLinks(row.text), max).map((piece) => ({ ...row, text: piece.text.trim() })) : row))
    return partition(pieces, (row) => row.text.length + 2, max + 2, Infinity)
}
export const continued = (title: string, max: number, i = 1) => `${title ? `${title.slice(0, max - 20)} (continuação` : "Continuação"}${i > 1 ? ` ${i}` : ""}${title ? ")" : ""}`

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

/** As formas de chegar a algo. A que passa do espaço dela continua em `rest`, que vai para o texto do bloco. */
function waysOf(write: Writer, rows: readonly AiWay[]): { ways: PartWay[]; rest: Segment[] } {
    const rest: Segment[] = []
    const ways = rows.flatMap((row) =>
        write.segment(row).flatMap((segment) => {
            const [[first] = [], ...more] = textPages([segment], PLAN_LIMITS.way)
            rest.push(...more.flat())
            return first ? [{ ...first, id: randomUUID() as string, entry: row.via ? (write.refs([codeIn(row.via)], ENTITIES, 1)[0] ?? null) : null }] : []
        }),
    )
    return { ways, rest }
}
/** Um texto com as formas de resolvê-lo ou descobri-lo. */
const routed = (write: Writer, row: { text: readonly AiSegment[]; ways: readonly AiWay[] }) => {
    const { ways, rest } = waysOf(write, row.ways)
    return { segments: [...write.segments(row.text), ...rest], ways }
}
/** Bloco maior do que o plano aceita vira mais de um. */
function blockPages(content: PartContent): PartContent[] {
    const texts = textPages(content.segments, PLAN_LIMITS.block)
    const ways = partition(content.ways, () => 0, 1, PLAN_LIMITS.ways)
    return Array.from({ length: Math.max(1, texts.length, ways.length) }, (_, i) => ({ ...content, ...(i ? { title: continued(content.title, PLAN_LIMITS.title, i), requires: [] } : {}), segments: texts[i] ?? [], ways: ways[i] ?? [] }))
}

function milestoneContent(write: Writer, row: AiRouteMilestone, order: number, self: string, resolve: { situation: Resolve; before: Resolve; next: Resolve }): PartContent {
    const requires = row.requires.map(resolve.before)
    const parent = row.situation ? resolve.situation(row.situation) : null
    if (requires.includes(null) || (row.situation && !parent)) write.miss()
    // Frases além do que um marco aceita continuam no texto dele.
    const extra = [row.conditions, row.choices, row.consequences].flatMap((list) => list.slice(S.clauses))
    return {
        ...emptyPart(row.title, order),
        parent,
        segments: write.segments([...row.text, ...extra]),
        involved: write.refs(row.involved, ENTITIES, S.involved),
        requires: [...new Set(requires.flatMap((id) => (id && id !== self ? [id] : [])))],
        conditions: write.clauses(row.conditions.slice(0, S.clauses)),
        choices: row.choices.slice(0, S.clauses).flatMap((choice) => {
            const to = choice.to ? resolve.next(choice.to) : null
            if (choice.to && !to) write.miss()
            return write.clauses([choice]).map((clause) => ({ ...clause, target: to === self ? null : to }))
        }),
        consequences: write.clauses(row.consequences.slice(0, S.clauses)),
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

/** Os textos da campanha que um pedido leva, no espaço reservado a eles. */
export const TEXTS = ["happened", "now", "draft", "master", "story", "arcs", "before", "after", "sheets"] as const satisfies readonly (keyof ChapterContext)[]
/** O que todos os pedidos da rodada repetem: o contexto e os fatos, resumidos uma vez só se não couberem. */
async function settleReading(job: ChapterJob, found: Reading, stage: "situations" | "cast" | "routes") {
    const ask = condenser(asks(job), stage)
    const context = await fitTexts(found, ask, job.doc.context!, TEXTS, contextRoom(found.budget))
    return { context, reading: digested(found, ask), names: (book: RefBook, roles: ReadonlyMap<string, string>, ...texts: string[]) => listFor(book, roles, listRoom(found.budget), mentionedIn(...texts, ...TEXTS.map((key) => context[key] ?? ""))) }
}

/** O elenco vem antes: se a resposta for dividida, o resto já sabe os nomes dele. */
const SITUATION_FIELDS = ["cast", "opening", "goals", "conflicts", "situations", "revelations"] as const satisfies readonly (keyof SituationsOutput)[]
const ONE_SHOT_FIELDS = [...SITUATION_FIELDS, "together", "spotlights"] as const satisfies readonly (keyof ChapterSituations)[]

/** O que muda numa one-shot (DND-169): formas, instruções e o tempo na frente do pedido. Na convencional, tudo sai igual ao que era. */
function formatOf({ doc, settings }: ChapterJob) {
    const shot = doc.config.oneShot
    const [own, freedom] = [settings.structurer.instructions, doc.config.freedom]
    const { before, after } = doc.context!
    const table = shot && chapterTable(shot, { first: !before, last: !after })
    return {
        oneShot: Boolean(shot),
        fields: shot ? ONE_SHOT_FIELDS : SITUATION_FIELDS,
        shapes: shot ? ONE_SHOT_CHAPTER : CAMPAIGN_CHAPTER,
        rules: {
            situations: (shot ? oneShotSituations : situationsInstructions)(own, freedom),
            routes: (shot ? oneShotRoutes : routesInstructions)(own, freedom),
            minutes: (shot ? oneShotMinutes : minutesInstructions)(own, freedom),
            names: (shot ? oneShotNames : namesInstructions)(own, freedom),
            redo: (shape: PartShape) => (shot && shape !== "cast" ? oneShotPartRedo(own, freedom, shape) : partRedoInstructions(own, freedom, shape)),
        },
        timed: (prompt: string) => (table ? join(table, prompt) : prompt),
    }
}

/** Uma rodada inteira. */
export async function prepare(job: ChapterJob): Promise<Generated> {
    const { doc, settings } = job
    const { config, known } = doc
    const own = settings.structurer.instructions
    const run = asks(job)
    const { reading: found, gaps } = await read(job)
    const { context, reading, names } = await settleReading(job, found, "situations")
    const { oneShot, fields, shapes, rules, timed } = formatOf(job)
    const { budget } = reading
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
    const situationRules = rules.situations
    const asked = { list: names(existing, roles, ...reading.facts.map((fact) => fact.text)), loose, out: outTitles((part) => part.kind !== "milestone") }
    const whole = await factsFor(reading, situationRules, (facts) => timed(situationsPrompt(context, facts, asked)), (room) => overview(reading, condenser(run, "situations"), room))
    const { value: told } = await complete<ChapterSituations>(
        (earlier, known) =>
            inSlices<ChapterSituations, Context["facts"][number]>(fields, {
                facts: whole.facts,
                total: budget.total,
                earlier,
                known,
                request: (rows, slice) => ({ instructions: situationRules, prompt: timed(situationsPrompt(context, { ...whole, facts: rows }, { ...asked, ...slice })) }),
                send: (request, { done, only }) => {
                    const more = done.length > 0 || (only.length > 0 && !only.includes("situations"))
                    return writeStage(run, reading, existing, "situations", more ? shapes.situationsMore : shapes.situations, request, (output) => output.cast.map(roleOf))
                },
            }),
        [
            { key: "situations", max: L.situations },
            { key: "revelations", max: L.revelations },
            { key: "cast", max: L.cast, label: memberLabel, repeats: sameMember },
        ],
    )
    const members = await settleMembers(job, reading, existing, told.cast)
    const active = members.filter((member) => !member.out)
    const book = namedBook(existing, members.map((member) => ({ target: entity(member.id, member.kind, member.name, member.linked), aliases: member.aliases })))

    const drafts: PartDraft[] = []
    /** Continuações de um bloco que não coube em um só. */
    const more = new Set<PartDraft>()
    const push = (kind: ChapterPartKind, from: RefBook, build: (write: Writer) => PartContent, over: Partial<PartDraft> = {}) => {
        const write = writer(reading, from)
        const content = build(write)
        // Bloco sem nada aproveitável não ocupa lugar na revisão; no modo Fiel, nem um marco que só tem nome.
        const bare = !content.segments.length && !content.ways.length
        if (bare && (kind === "block" || (kind === "milestone" && config.freedom === "faithful" && ![content.conditions, content.choices, content.consequences].some((rows) => rows.length)))) return
        const pages = kind === "block" ? blockPages(content) : [content]
        pages.forEach((page, i) => {
            const draft = draftOf(kind, page, { ...over, ...(i ? { id: null } : {}), alerts: write.alerts() })
            if (i) more.add(draft)
            drafts.push(draft)
        })
    }
    /** O id definitivo de cada bloco de uma seção: o que ele atualiza ou um novo. */
    const reserve = (section: PlanSection, kind: RefKind | null, rows: readonly { is: string | null; title: string }[]) => {
        const claims = rows.map((row) => {
            const found = kind && row.is ? existing.get(codeIn(row.is)) : undefined
            return found?.kind === kind ? found!.id : null
        })
        return matchParts(knownParts, rows.map((row, i) => draftOf("block", emptyPart(row.title), { section, id: claims[i] }))).map((part) => part?.id ?? newPartId("block"))
    }
    push("block", book, (write) => ({ ...emptyPart(""), segments: write.segments(told.opening) }), { section: "opening" })
    push("block", book, (write) => ({ ...emptyPart(""), segments: write.segments(told.together ?? []) }), { section: "together" })
    for (const [section, rows] of [["goal", told.goals], ["conflict", told.conflicts], ["spotlight", told.spotlights ?? []]] as const) {
        const ids = reserve(section, null, rows)
        rows.forEach((row, order) => push("block", book, (write) => ({ ...emptyPart(row.title, order), segments: write.segments(row.text) }), { section, id: ids[order] }))
    }
    const situationIds = reserve("situation", "situation", told.situations)
    const earlier = new Map<string, string>()
    told.situations.forEach((row, order) => {
        const id = situationIds[order]!
        // Só o que vem antes pode ser exigido: em círculo, nada aconteceria.
        const requires = row.after.flatMap((title) => earlier.get(nameKey(codeIn(title))) ?? [])
        push("block", book, (write) => ({ ...emptyPart(row.title, order), ...routed(write, row), requires: [...new Set(requires)] }), { section: "situation", id })
        earlier.set(nameKey(row.title), id)
    })
    const revelationIds = reserve("revelation", "revelation", told.revelations)
    told.revelations.forEach((row, order) => push("block", book, (write) => ({ ...emptyPart(row.title, order), ...routed(write, row) }), { section: "revelation", id: revelationIds[order] }))

    /* outras formas de chegar às descobertas que só têm uma */
    const people = [...active.map((member) => entity(member.id, member.kind, member.name, member.linked)), ...cast.filter((part) => !members.some((member) => member.id === part.id)).map((part) => entity(part.id, part.kind, part.title)), ...others.map(recordTarget)]
    for (const member of active) roles.set(member.id, plain(reading, existing, [roleOf(member)]) || roles.get(member.id) || "")
    const single = () => drafts.filter((draft) => draft.section === "revelation" && !more.has(draft) && !outIds.has(draft.id!) && independentWays(draft.content.ways) < L.routes)
    const clean = (rows: readonly { text: string }[]) => rows.map((row) => withoutJournalLinks(row.text)).join(" ")
    if (single().length) {
        const wanted = single()
        const list = refBook([...people, ...wanted.map((draft) => place(draft.id!, "revelation", draft.content.title))])
        const rules = waysInstructions(own, config.freedom)
        const pending = { list: names(list, roles, ...wanted.flatMap((draft) => [draft.content.title, clean(draft.content.segments), clean(draft.content.ways)])), wanted: wanted.map((draft) => `${list.codeOf(draft.id!)} | ${draft.content.title} | ${clean(draft.content.segments)} | já existe: ${clean(draft.content.ways) || "nada"}`) }
        const facts = await factsFor(reading, rules, (facts) => waysPrompt(context, facts, pending), (room) => overview(reading, condenser(run, "situations"), room))
        const { revelations } = await writeStage(run, reading, list, "situations", waysOutput, { instructions: rules, prompt: waysPrompt(context, facts, pending) })
        for (const row of revelations) {
            const draft = wanted.find((draft) => draft.id === list.get(codeIn(row.code))?.id)
            if (!draft) continue
            const write = writer(reading, list)
            const { ways, rest } = waysOf(write, row.ways)
            const [first, ...others] = blockPages({ ...draft.content, segments: [...draft.content.segments, ...rest], ways: [...draft.content.ways, ...ways] })
            draft.content = { ...first!, requires: draft.content.requires }
            for (const content of others) {
                const extra = draftOf("block", content, { section: draft.section })
                more.add(extra)
                drafts.push(extra)
            }
            draft.alerts = [...new Set([...draft.alerts, ...write.alerts()])]
        }
    }
    for (const draft of single()) draft.alerts = [...draft.alerts, "single"]

    /* elenco */
    const roster = refBook(people)
    const written = drafts.filter((draft) => !outIds.has(draft.id ?? "")).map((draft) => `${PLAN_SECTION_LABELS[draft.section!]}${draft.content.title ? ` — ${draft.content.title}` : ""}: ${[clean(draft.content.segments), clean(draft.content.ways)].filter(Boolean).join(" / ")}`).join("\n")
    const outline = await shorten(reading, condenser(run, "cast"), written, outlineRoom(budget))
    const groups = Array.from({ length: Math.ceil(active.length / CAST_GROUP) }, (_, i) => active.slice(i * CAST_GROUP, (i + 1) * CAST_GROUP))
    let done = 0
    await progress(job, "cast", 0, Math.max(1, groups.length))
    const castRules = chapterCastInstructions(own, config.freedom)
    const list = names(roster, roles, written)
    const answers = (
        await lanes(groups, settings.concurrency, async (group) => {
            const outputs = await divide(group, async (part, divisible) => {
                const codes = (present: boolean) => part.filter((member) => member.present === present).map((member) => roster.codeOf(member.id)!)
                const wanted = { situations: outline, list, sheets: codes(false), present: codes(true) }
                const about = { codes: factCodes(part.flatMap((member) => member.facts)), names: part.flatMap((member) => [member.name, ...member.aliases]) }
                const facts = await factsFor(reading, castRules, (facts) => chapterCastPrompt(context, facts, wanted), (room) => gather(reading, condenser(run, "cast"), about, room), budget.share)
                return writeStage(run, reading, roster, "cast", chapterCastOutput, { instructions: castRules, prompt: chapterCastPrompt(context, facts, wanted), divisible })
            })
            await progress(job, "cast", ++done, groups.length)
            return outputs
        })
    ).flat()
    const byMember = <T extends { code: string }>(rows: readonly T[]) => new Map(rows.map((row) => [roster.get(codeIn(row.code))?.id, row]))
    const sheets = byMember(answers.flatMap((answer) => answer.sheets))
    const present = byMember(answers.flatMap((answer) => answer.roles))
    active.forEach((member, order) => {
        // Sem resposta, fica ao menos o papel que as situações lhe deram.
        const fallback = (write: Writer, rows: Segment[]) => (rows.length || !member.role ? rows : write.segments([roleOf(member)]))
        if (member.part) {
            const write = writer(reading, roster)
            const content = castContent(write, member, order, member.present ? undefined : sheets.get(member.id))
            const pages = sheetPages({ ...content, segments: fallback(write, content.segments) }, member.id, (title) => cast.find((part) => part.kind === member.kind && nameKey(part.title) === nameKey(title))?.id ?? newPartId(member.kind))
            pages.forEach((page, i) => drafts.push(draftOf(member.kind, i ? { ...emptyPart(page.content.title, order), ...page.content } : { ...content, ...page.content }, { id: page.id, alerts: write.alerts(), ...(i ? {} : { target: member.target, options: member.options }) })))
        }
        if (member.present) push("block", roster, (write) => ({ ...emptyPart(member.name, order), entry: member.linked ? member.id : null, segments: fallback(write, write.segments(present.get(member.id)?.text ?? [])) }), { section: "role" })
    })

    /* marcos e consequências */
    await progress(job, "routes", 0, 1)
    const inPlan = new Set(context.milestones.map((row) => row.id))
    const milestoneTargets = [...context.milestones, ...alive.filter((part) => part.kind === "milestone" && !inPlan.has(part.id))]
    const current = new Set([...context.milestones.filter((row) => row.own).map((row) => row.id), ...alive.filter((part) => part.kind === "milestone").map((part) => part.id)])
    const situations = drafts.filter((draft) => draft.section === "situation" && !outIds.has(draft.id!))
    const stage = refBook([...people, ...situations.map((draft) => place(draft.id!, "situation", draft.content.title)), ...context.chapters.map((row) => place(row.id, "chapter", row.title)), ...milestoneTargets.map((row) => place(row.id, "milestone", row.title))])
    const routeRules = rules.routes
    const route = { situations: outline, list: names(stage, roles, written), existing: stage.rows.filter((row) => current.has(row.target.id)).map((row) => `${row.code} | ${row.target.title}`).join("\n"), out: outTitles((part) => part.kind === "milestone") }
    const near = await factsFor(reading, routeRules, (facts) => timed(routesPrompt(context, facts, route)), (room) => overview(reading, condenser(run, "routes"), room))
    const { value: routes } = await complete((done) => writeStage(run, reading, stage, "routes", shapes.routes, { instructions: routeRules, prompt: timed(routesPrompt(context, near, { ...route, done })) }), [{ key: "milestones", max: L.milestones }])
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
    for (const section of ["success", ...(oneShot ? (["partial"] as const) : []), "failure", "future"] as const) push("block", stage, (write) => ({ ...emptyPart(""), segments: write.segments(routes[section] ?? []) }), { section })
    // O texto de um marco que passa do que o plano aceita continua no que fica para depois do capítulo.
    for (const draft of drafts.filter((draft) => draft.kind === "milestone")) {
        const [text = [], ...rest] = textPages(draft.content.segments, PLAN_LIMITS.text)
        draft.content.segments = text
        for (const content of rest.length ? blockPages({ ...emptyPart(continued(draft.content.title, PLAN_LIMITS.title)), segments: rest.flat() }) : []) drafts.push(draftOf("block", content, { section: "future" }))
    }
    const impacts = routes.impacts.flatMap((row) => {
        const id = stage.get(codeIn(row.chapter))?.id
        return id && chapterIds.has(id) ? [{ chapterId: id, reason: plainRefs(row.reason, stage) }] : []
    })
    if (!drafts.length) throw new StageError("empty", true)

    const divisions = await sessionsFor(job, drafts.filter((draft) => !outIds.has(draft.id ?? "")))
    if (config.freedom === "faithful") await progress(job, "check", 1, 1)
    return { drafts, divisions, gaps, told: [...new Map(impacts.map((row) => [row.chapterId, row])).values()], counts: { facts: reading.facts.length, items: drafts.length } }
}

/** Itens ou sessões por pedido. */
const UNITS = 40
/** A IA estima cada unidade e dá nome às divisões; quem soma e divide é o servidor. */
async function sessionsFor(job: ChapterJob, drafts: readonly PartDraft[]): Promise<SessionDraft[][]> {
    const { config, context } = job.doc
    const { oneShot, shapes, rules, timed } = formatOf(job)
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
    const { budget } = job.doc
    const minuteRules = rules.minutes
    const sizeOfUnit = (row: UnitRow) => unitRows([row]).length + 1
    const estimates = await lanes(partition(rows, sizeOfUnit, roomFor(budget!, budget!.share, minuteRules, timed(minutesPrompt(context!, []))), UNITS), job.settings.concurrency, (group) => divide(group, (part, divisible) => asks(job)("sessions", shapes.minutes, { instructions: minuteRules, prompt: timed(minutesPrompt(context!, part)), divisible })))
    for (const row of estimates.flat().flatMap((answer) => answer.units)) {
        const unit = ordered[rows.findIndex(({ code }) => code === codeIn(row.code).toUpperCase())]
        if (unit) Object.assign(byId.get(unit.id)!.content, { minutes: row.minutes, stop: row.stop, ...(oneShot ? { required: row.required !== false || isEssentialPart(row), beat: row.beat ?? null } : {}) })
    }
    if (oneShot) {
        const own = ordered.map(({ id }) => ({ id, content: byId.get(id)!.content }))
        // Sem resposta, vale o mais seguro: essencial.
        for (const { content } of own) content.required ??= true
        for (const id of raisedParts(own)) byId.get(id)!.content.required = true
    }
    await progress(job, "sessions", 1, 2)
    const settledUnits = units()
    const divisions = suggest(settledUnits, config)
    const groups = [...new Map(divisions.flat().map((covers) => [covers.join(), covers])).values()]
    const codeOf = new Map(ordered.map((unit, i) => [unit.id, rows[i]!.code]))
    const nameRules = rules.names
    const wanted = groups.map((covers, i) => ({ code: `J${i + 1}`, units: covers.map((id) => codeOf.get(id)!) }))
    const unitsIn = (part: readonly (typeof wanted)[number][]) => rows.filter((row) => part.some((session) => session.units.includes(row.code)))
    const nameRoom = roomFor(budget!, budget!.share, nameRules, timed(namesPrompt(context!, [], wanted)))
    const answers = await lanes(partition(wanted, (session) => unitsIn([session]).reduce((sum, row) => sum + sizeOfUnit(row), 0), nameRoom, UNITS), job.settings.concurrency, (group) => divide(group, (part, divisible) => asks(job)("sessions", namesOutput, { instructions: nameRules, prompt: timed(namesPrompt(context!, unitsIn(part), part)), divisible })))
    const named = answers.flat().flatMap((answer) => answer.sessions)
    const empty = refBook([])
    const names = groups.flatMap((covers, i): SessionDraft[] => {
        const row = named.find(({ code }) => codeIn(code).toUpperCase() === `J${i + 1}`)
        return row ? [{ id: "", title: plainRefs(row.title, empty), summary: plainRefs(row.summary, empty), covers }] : []
    })
    const byUnit = new Map(settledUnits.map((unit) => [unit.id, unit]))
    return divisions.map((covers) => draftSessions(covers, [], names, byUnit, randomUUID))
}

/** Uma parte só, com a orientação do mestre; o resto da proposta não muda. O que passa do espaço dela volta em continuações. */
export async function rewrite(job: ChapterJob, id: string, guidance: string): Promise<PartDraft[]> {
    const { config, campaignId, _id: chapterId } = job.doc
    const run = asks(job)
    const { reading: found } = await read(job)
    const parts = await loadParts(campaignId, chapterId)
    const part = parts.find((row) => row.id === id)
    if (!part) throw new StageError("empty", true)
    const shape: PartShape = isCast(part.kind) ? "cast" : (part.kind as "block" | "milestone")
    const stageName = shape === "cast" ? "cast" : shape === "milestone" ? "routes" : "situations"
    await progress(job, stageName, 0, 1)
    const { context, reading, names } = await settleReading(job, found, stageName)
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
    const written = [now.segments, now.ways, now.conditions, now.choices, now.consequences].flat()
    const texts = written.map((row) => withoutJournalLinks(row.text))
    const { rules, timed } = formatOf(job)
    const instructions = rules.redo(shape)
    const framed = (facts: Context) => (shape === "cast" ? partRedoPrompt(context, facts, asked) : timed(partRedoPrompt(context, facts, asked)))
    const asked = { label, current: texts.join("\n\n"), guidance, list: names(book, new Map(others.map((row) => [row.entryId ?? row.id, row.role])), label, guidance, ...texts) }
    // De onde o texto atual saiu vai inteiro, mesmo sem dizer o nome; o resto do trecho das fontes vai junto, resumido se não couber.
    const { segments, ways, conditions, choices, consequences } = part.machine
    const codes = new Set(behind(reading.facts)([...written, ...segments, ...ways, ...conditions, ...choices, ...consequences].flatMap((row) => row.sources)))
    const about = { codes, names: [now.title || context.chapter.title, ...now.aliases], also: () => true }
    const facts = await factsFor(reading, instructions, framed, (room) => gather(reading, condenser(run, stageName), about, room), reading.budget.share)
    const request = { instructions, prompt: framed(facts) }
    const write = writer(reading, book)
    const { order } = part.machine
    const pages = await (async (): Promise<{ id: string | null; content: PartContent }[]> => {
        if (shape === "cast") {
            const row = await writeStage(run, reading, book, stageName, partRedoOutput.cast, request)
            const kind = part.kind as CastKind
            const content = castContent(write, { id, kind, name: row.title, aliases: row.aliases }, order, row)
            return sheetPages(content, id, () => newPartId(kind)).map((page, i) => ({ id: page.id, content: i ? { ...emptyPart(page.content.title, order), ...page.content } : { ...content, ...page.content } }))
        }
        const { minutes, stop, required, beat } = part.machine
        if (shape === "milestone") {
            const row = await writeStage(run, reading, book, stageName, partRedoOutput.milestone, request)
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
            return [{ id, content: { ...redone, parent: redone.parent ?? part.machine.parent, minutes, stop, ...(required === undefined ? {} : { required, beat }) } }]
        }
        const row = await writeStage(run, reading, book, stageName, partRedoOutput.block, request)
        const { segments, ways } = routed(write, part.section === "situation" || part.section === "revelation" ? row : { ...row, ways: [] })
        const title = part.machine.title && part.section !== "role" ? row.title : part.machine.title
        const split = blockPages({ ...part.machine, title, segments, ways })
        // O tempo de mesa é o do trecho inteiro, e só se para depois do fim dele.
        return split.map((content, i) => ({ id: i ? null : id, content: split.length > 1 ? { ...content, minutes: minutes && Math.max(5, Math.round(minutes / split.length)), stop: i === split.length - 1 ? stop : 0 } : content }))
    })()
    // No modo Fiel, uma versão sem apoio nas fontes não apaga a que existia.
    if (!pages.some(({ content }) => content.segments.length || content.ways.length)) throw new StageError("invalid")
    const alone = part.section === "revelation" && independentWays(pages.flatMap(({ content }) => content.ways)) < L.routes
    return pages.map((page, i) => draftOf(part.kind, page.content, { id: page.id, section: part.section, alerts: [...write.alerts(), ...(alone && !i ? (["single"] as const) : [])], ...(i ? {} : { target: part.target, options: part.options }) }))
}
