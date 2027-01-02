import { nameScore, relevantRecords, type WikiRecord } from "../../analysis/matching"
import { nameKey } from "../../journal/aliases"
import type { Contradiction, Cut, Doubt, MissingEntity, StructureDoc } from "../../models/structure"
import type { PlanLevels } from "../../plan/schema"
import { isSheet, STORY_SECTION_LABELS, STORY_SECTIONS, STRUCTURE_KIND_LABELS, STRUCTURE_LIMITS as L, type SheetKind, type StructureKind, type StructureStage } from "../../structure/constants"
import { coverageOf, entitiesOf, entityKey, placedOf, type Entity } from "../../structure/coverage"
import { matchDrafts, type StructureDraft } from "../../structure/merge"
import { pickRefs, plainRefs, refBook, type RefBook, type RefKind } from "../../structure/refs"
import { CAMPAIGN_SHAPES, castOutput, coverOutput, ONE_SHOT_SHAPES, readOutput, redoOutput, type AiChapter, type AiCut, type AiContradiction, type AiMilestone, type AiMinor, type AiSegment, type AiSheet } from "../../structure/schema"
import { neededBy, promoted, timeOf } from "../../structure/timing"
import { effective, emptyContent, type Segment, type StructureContent, type StructureItem } from "../../structure/types"
import { loadRecords } from "../analysis/records"
import { sha256 } from "../materials/job"
import { progress, runStage } from "./ai"
import { decidedConflicts, loadBlocks, loadSources, passageAt } from "./blocks"
import { roomFor, settleBudget } from "./capacity"
import { readBlock } from "./paid"
import { commit, StageError, TooLong, type Job } from "./job"
import { oneShotFoundation, oneShotMilestones, oneShotOutline, oneShotRedo, oneShotStory, tableText } from "./one-shot"
import { bookRows, castInstructions, castInstructionsBefore, castPrompt, coverInstructions, coverPrompt, foundationInstructions, foundationPrompt, join, milestonesInstructions, milestonesPrompt, outlineInstructions, outlinePrompt, redoInstructions, redoPrompt, redoSheetInstructionsBefore, storyInstructions, type RedoShape } from "./prompts"
import { behind, checkRows, condenser, confirmed, draftOf, factsOf, fromRecord, gather, lanes, listFor, listRoom, masterFacts, mentionedIn, newId, overview, plain, REFERABLE, resolver, settleCast, SHEET_REFS, sheetContent, sheetPages, shorten, stands, target, writer, writeStage, type Cited, type Claim, type Fact, type Member, type Reading, type Resolve, type RunStage, type Writer } from "./reading"
import { complete, condense, divide, fits, memberLabel, once, partition, sameMember, samePair, sizeOf } from "./split"
import { castParts, survey, unify, type Found } from "./survey"

export { factsOf, fitFacts, newId, settleCast } from "./reading"

/** Etapas da estruturação (DND-128): dos materiais e da ideia até os rascunhos da proposta. Nada é gravado aqui. */

export interface Generated {
    drafts: StructureDraft[]
    contradictions: Contradiction[]
    gaps: StructureDoc["gaps"]
    /** O que ficou sem lugar e quem está dentro de quem, sobre os itens já mesclados com as decisões do mestre. */
    settle: <T extends StructureItem>(items: readonly T[]) => { items: T[]; missing: MissingEntity[] }
    doubts: Doubt[]
    /** Só na one-shot: o que a fonte tem e não entrou inteiro. */
    cuts?: Cut[]
    /** Só contagens, para acompanhar o uso das fontes. */
    counts: Record<string, number>
}

const CAST_GROUP = 10
const CHAPTER_GROUP = 3
/** Nomes por pedido do que faltou, e quantas vezes ele é feito. */
const COVER_GROUP = 15
const COVER_TURNS = 2
/** A história e os capítulos já escritos, dentro dos pedidos seguintes. */
const STORY = 16_000
const CHAPTERS = 14_000
interface Round extends Reading {
    /** Contradições em que o mestre já trocou de lado. */
    swapped: Contradiction[]
    gaps: StructureDoc["gaps"]
}

const asks = (job: Job): RunStage<StructureStage> => (stage, schema, request) => runStage(job, stage, schema, request)

/** O que muda numa one-shot (DND-169): formas, instruções e o tempo na frente do pedido. Na convencional, tudo sai igual ao que era. */
function formatOf({ doc, settings }: Job) {
    const shot = doc.config.oneShot && { ...doc.config.oneShot, ...doc.time }
    const [own, freedom] = [settings.structurer.instructions, doc.config.freedom]
    const table = shot && tableText(shot)
    return {
        oneShot: Boolean(shot),
        shapes: shot ? ONE_SHOT_SHAPES : CAMPAIGN_SHAPES,
        rules: {
            foundation: (shot ? oneShotFoundation : foundationInstructions)(own, freedom),
            story: (shot ? oneShotStory : storyInstructions)(own, freedom),
            outline: (shot ? oneShotOutline : outlineInstructions)(own, freedom),
            milestones: (shot ? oneShotMilestones : milestonesInstructions)(own, freedom),
            redo: (shape: RedoShape) => (shot && shape !== "sheet" ? oneShotRedo(own, freedom, shape) : redoInstructions(own, freedom, shape)),
        },
        timed: (prompt: string) => (table ? join(table, prompt) : prompt),
    }
}

async function read(job: Job): Promise<Round> {
    const { config, _id: campaignId, contradictions, swapped } = job.doc
    const budget = await settleBudget(job.doc.budget, job.settings)
    if (budget !== job.doc.budget) await commit(job, { budget })
    job.doc.budget = budget
    if (job.adapter) {
        const interview = job.adapter.interview
        const facts = masterFacts(config.idea, "Cenário confirmado", 0).map((fact, i) => ({
            ...fact, code: `E${i + 1}`, interviewRef: { interview, revision: campaignId, code: `E${i + 1}`, quote: fact.text },
        }))
        return { budget, width: job.settings.concurrency, facts, byCode: new Map(facts.map(f => [f.code, f])), supported: new Set(), swapped: [], context: { freedom: config.freedom, facts, decisions: [] }, gaps: [] }
    }
    const sources = await loadSources(campaignId, config)
    const [{ blocks, gaps }, conflicts] = await Promise.all([loadBlocks(campaignId, config, sources), decidedConflicts(campaignId, config)])
    if (!blocks.length && !config.idea) throw new StageError("empty", true)
    let done = 0
    if (blocks.length) await progress(job, "read", 0, blocks.length)
    const lists = await lanes(blocks, job.settings.concurrency, async (block) => {
        const rows = await readBlock(block, job.settings.structurer.instructions, (request) => runStage(job, "read", readOutput, request))
        await progress(job, "read", ++done, blocks.length)
        return factsOf(block, rows, sources.find((source) => source.materialId === block.materialId)?.master ?? false)
    })
    const own = [...masterFacts(config.idea, "ideia do mestre", 0)]
    own.push(...masterFacts(config.houseRules, "regra da casa", own.length))
    const facts = [...own, ...lists.flat().map((fact, i): Fact => ({ ...fact, code: `E${i + 1}` }))]
    const desk = { budget, width: job.settings.concurrency }
    const chosen = await standing(job, contradictions.filter((row) => swapped.includes(row.id)), desk)
    const reversed = chosen.map((row) => ({ topic: row.topic, keep: row.dropped.text, drop: row.kept.text }))
    return { ...desk, facts, byCode: new Map(facts.map((fact) => [fact.code, fact])), supported: new Set(), swapped: chosen, context: { freedom: config.freedom, facts, decisions: [...reversed, ...conflicts] }, gaps }
}

/**
 * Contradições de antes que ainda podem orientar esta rodada. No modo Fiel, cada lado que veio de um material é conferido de novo: a
 * escolha pode ser de uma rodada mais livre. O texto conferido é o da fonte do próprio lado, nunca o de um fato parecido. O que o mestre escreveu, sem fonte, vale por ser dele.
 */
async function standing(job: Job, rows: Contradiction[], desk: Pick<Reading, "budget" | "width">): Promise<Contradiction[]> {
    if (job.doc.config.freedom !== "faithful") return rows
    const evidence = new Map<string, string>()
    const claims: Claim[] = []
    for (const row of rows)
        for (const [side, { text, sources }] of [row.kept, row.dropped].entries()) {
            if (!sources.length) continue
            const code = `A${evidence.size + 1}`
            evidence.set(code, (await Promise.all(sources.map((source) => passageAt(job.doc._id, source)))).join(" … "))
            claims.push({ key: `${row.id}:${side}`, text, codes: [code] })
        }
    const sides = new Set(await confirmed(asks(job), claims, evidence, desk))
    const refused = claims.filter((claim) => !sides.has(claim.key)).map((claim) => claim.key)
    return rows.filter((row) => !refused.some((key) => key.startsWith(`${row.id}:`)))
}

/** Quem já estava na proposta, na forma que a correspondência espera. */
const knownItems = (doc: StructureDoc): StructureItem[] =>
    doc.known.map(({ id, kind, section, title, target, aliases = [] }) => ({ id, kind, section, machine: { ...emptyContent(title), aliases }, edit: null, update: null, news: false, alerts: [], status: "pending", locked: false, target, options: [] }))
/** O id definitivo de cada rascunho, antes de escrever os textos que o citam. */
function reserve(items: readonly StructureItem[], drafts: readonly StructureDraft[]): string[] {
    return matchDrafts(items, drafts).map((item, i) => item?.id ?? newId(drafts[i]!.kind))
}

const pairId = (a: string, b: string) => sha256(...[a, b].map(nameKey).sort().flatMap((text) => [text, "\0"])).slice(0, 24)

function levelsOf(from: number | null | undefined, to: number | null | undefined, limits: PlanLevels | null): PlanLevels | null {
    const [a, b] = [from ?? to, to ?? from]
    if (!a || !b) return null
    const inside = (level: number) => Math.min(limits?.to ?? L.level, Math.max(limits?.from ?? 1, level))
    return { from: inside(Math.min(a, b)), to: inside(Math.max(a, b)) }
}

function chapterContent(write: Writer, row: AiChapter, order: number, limits: PlanLevels | null, arc: Resolve): StructureContent {
    const arcs = row.arcs.map(arc)
    if (arcs.includes(null)) write.miss()
    return { ...emptyContent(row.title, order), segments: write.segments(row.text), levels: levelsOf(row.from, row.to, limits), arcs: [...new Set(arcs.flatMap((id) => id ?? []))], involved: write.refs(row.involved, SHEET_REFS) }
}
function milestoneContent(write: Writer, row: AiMilestone, order: number, parent: string, self: string, resolve: { before: Resolve; next: Resolve }): StructureContent {
    const requires = row.requires.map(resolve.before)
    if (requires.some((id) => !id)) write.miss()
    // Frases além do que um marco aceita continuam no texto dele.
    const extra = [row.conditions, row.choices, row.consequences].flatMap((list) => list.slice(L.clauses))
    return {
        ...emptyContent(row.title, order),
        parent,
        segments: write.segments([...row.text, ...extra]),
        involved: write.refs(row.involved, SHEET_REFS),
        requires: [...new Set(requires.flatMap((id) => (id && id !== self ? [id] : [])))],
        conditions: write.clauses(row.conditions.slice(0, L.clauses)),
        choices: row.choices.slice(0, L.clauses).flatMap((choice) => {
            const to = choice.to ? resolve.next(choice.to) : null
            if (choice.to && !to) write.miss()
            return write.clauses([choice]).map((clause) => ({ ...clause, target: to === self ? null : to }))
        }),
        consequences: write.clauses(row.consequences.slice(0, L.clauses)),
    }
}

/** Acontecimentos e missões que ninguém citou, nem a IA disse ter deixado de fora. */
const UNUSED_KINDS = new Set(["event", "quest"])
const UNUSED = { id: "unused", kind: "unused", title: "Trechos não usados", reason: "A proposta não cita estes trechos. Confira se algum faz falta.", minutes: null } as const
/** O que não coube, com a origem. O que a IA diz ter cortado sem apontar um fato lido, ou sem a fonte confirmar, não vale. */
function cutsOf(rows: readonly AiCut[], facts: readonly Fact[], listed: (code: string) => Fact[], stand: (fact: Fact) => boolean, used: ReadonlySet<string>): Cut[] {
    const segment = ({ text, origin, sources }: Fact): Segment => ({ text, origin, sources })
    const held = new Set<Fact>()
    let groups: { row: AiCut; facts: Set<Fact> }[] = []
    for (const row of rows) {
        const own = [...new Set(row.facts.flatMap(listed))].filter(stand)
        if (!own.length) continue
        for (const fact of own) held.add(fact)
        // O mesmo corte dito de novo junta os fatos; outro trecho com o mesmo nome continua sendo outro.
        const same = groups.filter((group) => group.row.kind === row.kind && nameKey(group.row.title) === nameKey(row.title) && own.some((fact) => group.facts.has(fact)))
        const [first = { row, facts: new Set<Fact>() }, ...others] = same
        for (const fact of [...others.flatMap((group) => [...group.facts]), ...own]) first.facts.add(fact)
        groups = same.length ? groups.filter((group) => !others.includes(group)) : [...groups, first]
    }
    const cuts = groups.map(({ row: { kind, title, reason, minutes }, facts: own }): Cut => {
        const segments = [...own].map(segment)
        return { id: sha256(kind, "\0", nameKey(title), ...[...own].map((fact) => `\0${fact.code}`)).slice(0, 24), kind, title, reason, minutes: kind === "reserved" ? minutes : null, segments }
    })
    // O mesmo acontecimento contado por dois materiais basta aparecer uma vez.
    const told = new Set(facts.filter((fact) => held.has(fact) || used.has(fact.code)).map((fact) => nameKey(fact.text)))
    const unused = facts.filter((fact) => UNUSED_KINDS.has(fact.kind) && !told.has(nameKey(fact.text)))
    return [...cuts, ...(unused.length ? [{ ...UNUSED, segments: unused.map(segment) }] : [])]
}

const entityId = (name: string) => sha256(entityKey(name)).slice(0, 24)
const upper = (codes: readonly string[]) => codes.map((code) => code.trim().toUpperCase())
const bare = (code: string) => code.replace(/^\[\[|(?:\|.*)?\]\]$/g, "").trim()

/** Registros da campanha que os fatos citam pelo nome. Num texto grande, a procura rápida basta: a lista só orienta. */
function citedRecords(records: WikiRecord[], facts: readonly Fact[]): WikiRecord[] {
    const text = facts.map((fact) => fact.text).join("\n")
    const names = [...new Set(facts.flatMap((fact) => (fact.name ? [fact.name] : [])))]
    if (text.length <= 60_000 && names.length <= 300) return relevantRecords(records, names, text, Infinity)
    const key = nameKey(text)
    return records.filter((record) => record.names.some((name) => key.includes(nameKey(name))) || names.some((name) => nameScore(name, record) > 0) || (record.kind === "quest" && record.entry?.status === "active"))
}

/** Uma rodada inteira. */
export async function generate(job: Job): Promise<Generated> {
    const { doc, settings } = job
    const { config } = doc
    const own = settings.structurer.instructions
    const run = asks(job)
    const { oneShot, shapes, rules, timed } = formatOf(job)
    const reading = await read(job)
    const { budget, width } = reading
    const { context, facts } = reading
    const faithful = config.freedom === "faithful"
    const items = knownItems(doc)
    const records = job.adapter ? [] : (await loadRecords(doc._id, null)).filter((record) => REFERABLE.has(record.kind))
    const known = new Set(items.flatMap((item) => [`entry:${item.id}`, ...(item.target ? [item.target] : [])]))
    const related = citedRecords(records, facts).filter((record) => !known.has(record.id))
    const everything = facts.map((fact) => `${fact.name} ${fact.text}`).join("\n")

    const sheets = items.filter((item) => isSheet(item.kind))
    const existing = refBook([...sheets.map((item) => target(item.id, item.kind, item.machine.title)), ...related.map(fromRecord)])
    // Um fato lido também pode não dizer o que a citação dele diz: os lados de uma contradição passam pela mesma conferência.
    const sideOf = (code: string) => upper(code.split(/[\s,;]+/)).flatMap((one) => reading.byCode.get(one) ?? [])[0]
    const factOf = (fact: Fact): AiSegment => ({ text: fact.text, cites: [fact.code], invented: false })
    const checked = (row: AiContradiction) => [row.keep, row.drop].flatMap((code) => sideOf(code) ?? []).filter((fact) => fact.sources.length).map(factOf)

    // 1. Quem e o que faz parte: num pedido só, junto com a história, ou levantado por partes.
    const listed = listFor(existing, new Map(), listRoom(budget), mentionedIn(everything))
    const input = { idea: job.adapter ? "A entrevista confirmada está nos fatos. Respeite todos os acordos." : config.idea, rules: config.houseRules, levels: config.levels, list: listed }
    const instructions = rules.foundation
    const count1 = facts.filter((fact) => !fact.code.startsWith("M")).length
    const together = async () => {
        await progress(job, "foundation", 0, 1)
        const { value, full, turns } = await complete(
            (done) => writeStage(run, reading, existing, "foundation", shapes.foundation, { instructions, prompt: timed(foundationPrompt(context, { ...input, done })), divisible: count1 > 1 }, (output) => [...output.cast.map((row) => ({ text: row.role, cites: row.facts, invented: false })), ...output.contradictions.flatMap(checked)]),
            [
                { key: "cast", max: L.cast, label: memberLabel, repeats: sameMember },
                { key: "minor", max: L.cast, label: memberLabel, repeats: sameMember },
                { key: "contradictions", max: L.contradictions, repeats: samePair },
            ],
        )
        if (full && count1 > 1) throw new TooLong()
        return { ...value, parts: castParts(turns.map((turn) => turn.cast)) }
    }
    const whole = fits(facts, roomFor(budget, budget.facts, instructions, timed(foundationPrompt({ ...context, facts: [] }, input))), budget.count)
    const first = whole
        ? await together().catch((error: unknown) => {
              // A resposta não coube: as partes são menores que o pedido inteiro.
              if (error instanceof TooLong && count1 > 1) return null
              throw error
          })
        : null
    const levy = first
        ? { parts: first.parts, minor: first.minor, contradictions: first.contradictions, notes: null }
        : await survey(run, reading, { own, book: existing, list: listed, count: whole ? Math.ceil(count1 / 2) : budget.count, checked, step: (done, total) => progress(job, "survey", done, total) })
    if (levy.notes) {
        const notes = levy.notes
        reading.digest = [async () => notes, once(() => condense({ rows: notes, room: Math.floor(budget.share * 0.4), budget, width, ask: condenser(run, "survey") }))]
    }
    const { cast, doubts } = await unify(run, reading, levy.parts.map((part) => part.filter((row) => !faithful || upper(row.facts).some((code) => reading.byCode.has(code)))), doc.identities ?? [], (done, total) => progress(job, "unify", done, total))

    // 2. O elenco ganha identidade antes dos textos, para que todos possam citar todos.
    const claims = cast.map((row) => (row.is ? existing.get(bare(row.is))?.id : undefined) ?? null)
    const ids = reserve(items, cast.map((row, i) => draftOf(row.kind, { ...emptyContent(row.name), aliases: row.aliases }, { id: claims[i]! })))
    const free = (taken: readonly string[]) => records.filter((record) => !taken.includes(record.entry?.id ?? ""))
    const settled = settleCast(cast.map((row, i) => ({ ...row, claimed: related.find((record) => (record.entry?.id ?? record.id) === claims[i])?.id ?? null })), free(ids))
    const rolesOf = (row: Found) => row.roles.map((role) => ({ ...role, text: plainRefs(role.text, existing) }))
    const members = cast.map((row, i): Member & { roles: AiSegment[] } => ({ ...row, roles: rolesOf(row), role: plain(reading, existing, row.roles), id: ids[i]!, facts: new Set(upper(row.facts)), ...settled[i]! }))
    const joined = new Set(members.flatMap((member) => (member.target?.startsWith("entry:") ? [member.target.slice(6)] : [])))
    const people = [
        ...members.map((member) => target(member.id, member.kind, member.name)),
        ...sheets.filter((item) => !ids.includes(item.id)).map((item) => target(item.id, item.kind, item.machine.title)),
        ...related.filter((record) => record.entry && !joined.has(record.entry.id)).map(fromRecord),
    ]
    const roles = new Map(members.map((member) => [member.id, member.role]))
    const roster = refBook(people)
    const names = (book: RefBook, ...texts: string[]) => listFor(book, roles, listRoom(budget), mentionedIn(...texts))
    const contradictory: AiContradiction[] = [...levy.contradictions]

    // 3. A história. Cada resposta é lida com os códigos do pedido dela.
    const told = first ?? (await (async () => {
        await progress(job, "foundation", 0, 1)
        const request = { ...input, list: names(roster, everything), settled: true }
        const instructions = rules.story
        const all = await overview(reading, condenser(run, "foundation"), roomFor(budget, budget.facts, instructions, timed(foundationPrompt({ ...context, facts: [] }, request))))
        const output = await writeStage(run, reading, roster, "foundation", shapes.story, { instructions, prompt: timed(foundationPrompt(all, request)) }, (output) => output.contradictions.flatMap(checked))
        contradictory.push(...output.contradictions)
        return output
    })())
    const telling = first ? existing : roster
    const story = await shorten(reading, condenser(run, "foundation"), [...STORY_SECTIONS.map((section) => `${STORY_SECTION_LABELS[section]}: ${plain(reading, telling, told.story[section])}`), ...told.endings.map((ending) => `Desfecho possível — ${ending.title}: ${plain(reading, telling, ending.text)}`)].join("\n"), STORY)

    const drafts: StructureDraft[] = []
    /** Os fatos que cada trecho escrito cita. */
    const proof = new Map<string, Set<string>>()
    const prove = (cited: readonly Cited[]) => {
        for (const { text, codes } of cited) proof.set(text, new Set([...(proof.get(text) ?? []), ...codes]))
    }
    const push = (kind: StructureKind, build: (write: Writer) => StructureContent, over: Partial<StructureDraft>, book: RefBook) => {
        const write = writer(reading, book)
        const draft = draftOf(kind, build(write), over)
        draft.alerts = write.alerts()
        drafts.push(draft)
        prove(write.cited)
        return draft
    }
    STORY_SECTIONS.forEach((section, order) => push("story", (write) => ({ ...emptyContent(STORY_SECTION_LABELS[section], order), segments: write.segments(told.story[section]) }), { section }, telling))
    told.endings.forEach((ending, order) => push("ending", (write) => ({ ...emptyContent(ending.title, order), segments: write.segments(ending.text), ...(oneShot ? { outcome: ending.outcome ?? null } : {}) }), { id: null }, telling))
    // Parte da história ou desfecho sem nada aproveitável não ocupa lugar na revisão.
    const kept1 = drafts.filter((draft) => draft.content.segments.length)
    drafts.splice(0, drafts.length, ...kept1)

    // 4. As fichas, em grupos do tamanho dos fatos delas. Quem não terá ficha é contado dentro de outra.
    const byName = new Map<string, (typeof members)[number] | null>()
    for (const member of members) for (const name of new Set([member.name, ...member.aliases].map(entityKey))) byName.set(name, byName.has(name) ? null : member)
    const minors = levy.minor.map((row) => ({ ...row, facts: upper(row.facts).filter((code) => reading.byCode.has(code)) }))
    const holderOf = (row: AiMinor, left = 5): (typeof members)[number] | null => {
        const parent = byName.get(entityKey(row.within))
        if (parent || !left) return parent ?? null
        const next = minors.find((other) => other !== row && entityKey(other.name) === entityKey(row.within))
        return next ? holderOf(next, left - 1) : null
    }
    const inside = new Map<string, AiMinor[]>()
    for (const row of minors) {
        const holder = byName.has(entityKey(row.name)) ? null : holderOf(row)
        if (!holder) continue
        inside.set(holder.id, [...(inside.get(holder.id) ?? []), row])
        for (const code of row.facts) holder.facts.add(code)
    }
    const castRules = castInstructions(own, config.freedom)
    const castRoom = roomFor(budget, budget.share, castRules, story, "x".repeat(Math.min(listRoom(budget), bookRows(roster, roles).length)))
    const weight = (codes: ReadonlySet<string>) => sizeOf([...codes].flatMap((code) => reading.byCode.get(code) ?? []))
    const groups = partition(members, (member) => Math.min(castRoom, weight(member.facts)), castRoom, CAST_GROUP)
    const written = new Map<string, AiSheet>()
    const writeSheets = async (group: readonly (typeof members)[number][], divisible: boolean, again = true): Promise<void> => {
        const said = group.flatMap((member) => (inside.has(member.id) ? [`${roster.codeOf(member.id)}: ${inside.get(member.id)!.map((row) => `${row.name}${row.facts.length ? ` (${row.facts.join(" ")})` : ""}`).join("; ")}`] : [])).join("\n")
        const wanted = group.map((member) => roster.codeOf(member.id)!)
        const list = names(roster, story, said, ...group.flatMap((member) => [member.name, ...[...member.facts].map((code) => reading.byCode.get(code)?.text ?? "")]))
        const room = roomFor(budget, budget.share, castRules, castPrompt({ ...context, facts: [] }, { story, wanted, list, inside: said }))
        const own2 = await gather(reading, condenser(run, "cast"), { codes: new Set(group.flatMap((member) => [...member.facts])), names: group.flatMap((member) => [member.name, ...member.aliases]) }, room)
        const output = await writeStage(run, reading, roster, "cast", castOutput, { instructions: castRules, earlier: [castInstructionsBefore(own, config.freedom)], prompt: castPrompt(own2, { story, wanted, list, inside: said }), divisible }, (output) => output.contradictions.flatMap(checked))
        contradictory.push(...output.contradictions)
        const asked = new Set(group.map((member) => member.id))
        for (const sheet of output.sheets) {
            const id = roster.get(bare(sheet.code))?.id
            if (id && asked.has(id)) written.set(id, sheet)
        }
        // Ficha pedida que não veio é pedida mais uma vez, sozinha com as outras que faltaram.
        const missing = group.filter((member) => !written.has(member.id))
        if (again && missing.length && missing.length < group.length) await divide(missing, (part, divisible) => writeSheets(part, divisible, false))
    }
    let done = 0
    if (groups.length) await progress(job, "cast", 0, groups.length)
    await lanes(groups, width, async (group) => {
        await divide(group, (part, divisible) => writeSheets(part, divisible))
        await progress(job, "cast", ++done, groups.length)
    })
    members.forEach((member, order) =>
        push(
            member.kind,
            (write) => {
                const content = sheetContent(write, member.name, member.aliases, order, member.kind, written.get(member.id), member.id)
                // Sem ficha escrita, fica ao menos o papel que a história lhe deu.
                return content.segments.length || !member.role ? content : { ...content, segments: write.segments(member.roles) }
            },
            { id: member.id, target: member.target, options: member.options },
            roster,
        ),
    )

    // 5. Arcos e capítulos.
    await progress(job, "outline", 0, 1)
    const route = items.filter((item) => ["arc", "chapter", "milestone"].includes(item.kind)).map((item) => target(item.id, item.kind, item.machine.title))
    const book = refBook([...people, ...route])
    const outlineRules = rules.outline
    const outlined = { story, list: names(roster, story), levels: config.levels, chapters: config.chapters, existing: book.rows.filter((row) => ["arc", "chapter"].includes(row.target.kind)).map((row) => `${row.code} | ${row.target.title}`).join("\n") }
    const overall = await overview(reading, condenser(run, "outline"), roomFor(budget, budget.facts, outlineRules, timed(outlinePrompt({ ...context, facts: [] }, outlined))))
    const listedFacts = (code: string) => upper(code.split(/[\s,;]+/)).flatMap((one) => reading.byCode.get(one) ?? [])
    const { value: outline } = await complete(
        (done) => writeStage(run, reading, book, "outline", done.length ? shapes.outlineMore : shapes.outline, { instructions: outlineRules, prompt: timed(outlinePrompt(overall, { ...outlined, done })) }, (output) => (output.cuts ?? []).flatMap((cut) => cut.facts.flatMap(listedFacts)).filter((fact) => fact.sources.length).map(factOf)),
        [
            { key: "arcs", max: L.arcs },
            // A quantidade pedida pelo mestre não é uma lista cheia.
            { key: "chapters", max: config.chapters ? Infinity : L.chapters },
            ...(oneShot ? [{ key: "cuts" as const, max: L.cuts }] : []),
        ],
    )
    const claimed = (code: string | null, kind: RefKind) => {
        const target = code ? book.get(bare(code)) : undefined
        return target?.kind === kind ? target.id : null
    }
    const arcIds = reserve(items, outline.arcs.map((arc) => draftOf("arc", emptyContent(arc.title), { id: claimed(arc.is, "arc") })))
    const chapterIds = reserve(items, outline.chapters.map((chapter) => draftOf("chapter", emptyContent(chapter.title), { id: claimed(chapter.is, "chapter") })))
    const arcTitles = new Map(outline.arcs.map((arc, i) => [nameKey(arc.title), arcIds[i]!]))
    const kept = new Set(arcIds)
    const arcOf: Resolve = (code) => {
        const id = resolver(book, ["arc"], arcTitles)(code)
        return id && kept.has(id) ? id : null
    }
    outline.arcs.forEach((arc, order) => push("arc", (write) => ({ ...emptyContent(arc.title, order), segments: write.segments(arc.text) }), { id: arcIds[order]! }, book))
    outline.chapters.forEach((chapter, order) => push("chapter", (write) => chapterContent(write, chapter, order, config.levels, arcOf), { id: chapterIds[order]! }, book))

    // 6. Marcos, em série: os de um capítulo podem depender dos anteriores.
    const chapters = outline.chapters.map((chapter, i) => ({ ...chapter, id: chapterIds[i]! }))
    const total = Math.ceil(chapters.length / CHAPTER_GROUP)
    const milestones: { id: string; title: string }[] = []
    const chapterText = chapters.map((chapter) => plain(reading, book, chapter.text))
    const milestoneRules = rules.milestones
    for (let at = 0; at < total; at++) {
        await progress(job, "milestones", at, total)
        const group = chapters.slice(at * CHAPTER_GROUP, (at + 1) * CHAPTER_GROUP)
        const stage = refBook([...people, ...chapters.map((chapter) => target(chapter.id, "chapter", chapter.title)), ...milestones.map((milestone) => target(milestone.id, "milestone", milestone.title)), ...route.filter((row) => row.kind === "milestone")])
        const lines = chapters.map((chapter, i) => `${stage.codeOf(chapter.id)} ${chapter.title}: ${chapterText[i]}`)
        const written = lines.join("\n")
        // Quando os textos não cabem, todos os capítulos continuam na lista, com os textos resumidos à parte.
        const route1 = written.length <= CHAPTERS ? written : `${chapters.map((chapter) => `${stage.codeOf(chapter.id)} ${chapter.title}`).join("\n")}\n\nResumo dos capítulos:\n${await shorten(reading, condenser(run, "milestones"), chapters.map((chapter, i) => `${chapter.title}: ${chapterText[i]}`).join("\n"), CHAPTERS)}`
        const rows = (
            await divide(group, async (part, divisible) => {
                const present = new Set(part.flatMap((chapter) => pickRefs(chapter.involved, roster, SHEET_REFS).ids))
                const request = {
                    story: `${story}\n\nCapítulos:\n${route1}`,
                    list: names(stage, story, written),
                    wanted: part.map((chapter) => stage.codeOf(chapter.id)!),
                    existing: stage.rows.filter((row) => row.target.kind === "milestone" && !milestones.some((milestone) => milestone.id === row.target.id)).map((row) => `${row.code} | ${row.target.title}`).join("\n"),
                }
                const facts = await gather(
                    reading,
                    condenser(run, "milestones"),
                    { codes: new Set(part.flatMap((chapter) => chapter.text.flatMap((row) => upper(row.cites)))), names: members.filter((member) => present.has(member.id)).map((member) => member.name), also: (fact) => fact.kind === "event" || fact.kind === "quest" },
                    roomFor(budget, budget.share, milestoneRules, timed(milestonesPrompt({ ...context, facts: [] }, request))),
                )
                const byChapter = (list: readonly { chapter: string }[]) => part.some((chapter) => list.filter((row) => stage.get(bare(row.chapter))?.id === chapter.id).length >= L.milestones)
                const { value, full } = await complete((done) => writeStage(run, reading, stage, "milestones", shapes.milestones, { instructions: milestoneRules, prompt: timed(milestonesPrompt(facts, { ...request, done })), divisible }), [{ key: "milestones", max: Infinity, full: byChapter, label: (row: { chapter: string; title: string }) => `${row.chapter} ${row.title}` }])
                if (full && divisible) throw new TooLong()
                return value.milestones
            })
        ).flat()
        const placed = group.flatMap((chapter) => rows.filter((row) => stage.get(bare(row.chapter))?.id === chapter.id).map((row, order) => ({ row, order, chapter: chapter.id })))
        const taken = new Set(milestones.map((milestone) => milestone.id))
        const reserved = reserve(items.filter((item) => !taken.has(item.id)), placed.map(({ row }) => draftOf("milestone", emptyContent(row.title), { id: row.is ? (stage.get(row.is)?.id ?? null) : null })))
        const titles = new Map([...milestones.map((milestone) => [nameKey(milestone.title), milestone.id] as const), ...placed.map(({ row }, i) => [nameKey(row.title), reserved[i]!] as const)])
        const order = [...milestones.map((milestone) => milestone.id), ...reserved]
        placed.forEach(({ row, order: position, chapter }, i) => {
            const self = reserved[i]!
            // Só um marco anterior pode ser exigido: depender do que vem depois, ou em círculo, nunca se cumpriria.
            const earlier = new Set(order.slice(0, order.indexOf(self)))
            const find = resolver(stage, ["milestone"], titles)
            const before: Resolve = (code) => {
                const id = find(code)
                return id && earlier.has(id) ? id : null
            }
            const next: Resolve = (code) => {
                const id = resolver(stage, ["chapter", "milestone"], titles)(code)
                return id && (order.includes(id) || chapterIds.includes(id)) ? id : null
            }
            push("milestone", (write) => ({ ...milestoneContent(write, row, position, chapter, self, { before, next }), ...(oneShot ? { time: timeOf(row) } : {}) }), { id: self }, stage)
        })
        milestones.push(...placed.map(({ row }, i) => ({ id: reserved[i]!, title: row.title })))
    }

    if (oneShot) {
        const steps = drafts.filter((draft) => draft.kind === "milestone").map((draft) => ({ id: draft.id!, content: draft.content }))
        const raised = new Set(promoted(steps))
        for (const draft of drafts) if (draft.content.time && raised.has(draft.id!)) draft.content = { ...draft.content, time: { ...draft.content.time, required: true } }
    }

    // 7. Tudo o que os materiais citam pelo nome tem de estar em alguma ficha ou marco.
    const dismissed = new Set(doc.dismissed ?? [])
    const decided = new Set([...doc.known.flatMap((row) => (row.kept ? [row.title, ...(row.aliases ?? [])].map(entityKey) : []))])
    const entities = entitiesOf(facts, minors).filter((entity) => !dismissed.has(entityId(entity.name)))
    // O trecho que já estava na proposta não passou por esta rodada: quem diz de que fatos ele veio é a citação guardada com ele.
    const quoted = behind(facts)
    const codesOf = ({ text, sources }: Segment) => [...(proof.get(text) ?? []), ...quoted(sources)]
    const holds = (kind: StructureKind) => isSheet(kind) || kind === "milestone"
    const placed = ({ id, kind, content }: StructureDraft) => placedOf({ id: id!, kind, content }, codesOf)
    const check = (rows: readonly StructureDraft[] = drafts) => coverageOf(entities, rows.filter((draft) => holds(draft.kind)).map(placed), decided)
    const emptySheet = (name: string) => drafts.find((draft) => isSheet(draft.kind) && !placed(draft).sheet && entityKey(draft.content.title) === entityKey(name))
    let coverage = check()
    const before = coverage.missing.length
    const coverRules = coverInstructions(own, config.freedom)
    for (let turn = 0; turn < COVER_TURNS && coverage.missing.length; turn++) {
        const book = refBook([...people, ...milestones.map((milestone) => target(milestone.id, "milestone", milestone.title))])
        const coverRoom = roomFor(budget, budget.share, coverRules, "x".repeat(Math.min(listRoom(budget), bookRows(book, roles).length)))
        const groups = partition(coverage.missing, (entity) => Math.min(coverRoom, weight(entity.codes) + 60), coverRoom, COVER_GROUP)
        let done = 0
        await progress(job, "cover", 0, groups.length)
        const answers = await lanes(groups, width, async (group) => {
            const answer = await divide(group, async (part, divisible) => {
                const wanted = part.map((entity, i) => `U${i + 1} | ${STRUCTURE_KIND_LABELS[entity.kind]} | ${entity.name} | ${[...entity.codes].join(" ")}`).join("\n")
                const request = { wanted, list: names(book, story, ...part.flatMap((entity) => [...entity.codes].map((code) => reading.byCode.get(code)?.text ?? ""))) }
                const facts = await gather(reading, condenser(run, "cover"), { codes: new Set(part.flatMap((entity) => [...entity.codes])) }, roomFor(budget, budget.share, coverRules, coverPrompt({ ...context, facts: [] }, request)))
                return { part, output: await writeStage(run, reading, book, "cover", coverOutput, { instructions: coverRules, prompt: coverPrompt(facts, request), divisible }) }
            })
            await progress(job, "cover", ++done, groups.length)
            return answer
        })
        for (const { part, output } of answers.flat()) {
            for (const { to, text } of output.into) {
                const id = book.get(bare(to))?.id
                const draft = id && drafts.find((row) => row.id === id)
                if (!draft) continue
                const write = writer(reading, book)
                draft.content = { ...draft.content, segments: [...draft.content.segments, ...write.segments(text)] }
                draft.alerts = [...new Set([...draft.alerts, ...write.alerts()])]
                prove(write.cited)
            }
            for (const sheet of output.sheets) {
                const entity = part[Number(/^U(\d+)$/i.exec(bare(sheet.code))?.[1] ?? 0) - 1]
                if (!entity) continue
                const old = emptySheet(entity.name)
                if (!old && drafts.some((draft) => isSheet(draft.kind) && entityKey(draft.content.title) === entityKey(entity.name))) continue
                const id = old?.id ?? reserve(items.filter((item) => !drafts.some((draft) => draft.id === item.id)), [draftOf(entity.kind, emptyContent(entity.name))])[0]!
                const write = writer(reading, book)
                const content = sheetContent(write, entity.name, old?.content.aliases ?? [], old?.content.order ?? drafts.filter((draft) => isSheet(draft.kind)).length, entity.kind, sheet, id)
                if (!content.segments.length) continue
                prove(write.cited)
                if (old) {
                    old.content = content
                    old.alerts = write.alerts()
                    continue
                }
                const [place] = settleCast([{ kind: entity.kind, name: entity.name, aliases: [], claimed: null }], free([...ids, id]))
                const draft = draftOf(entity.kind, content, { id, alerts: write.alerts(), ...place! })
                drafts.push(draft)
                people.push(target(id, entity.kind, entity.name))
            }
        }
        coverage = check()
    }
    const included = doc.known.filter((row) => row.included).map((item) => ({ item, names: [item.title, ...(item.aliases ?? [])].map(entityKey) }))
    // No modo Fiel, o que foi lido só vira texto depois da mesma conferência. Quem só aparece em algo que o mestre já decidiu pode ficar sem lugar na mesclagem.
    const untouched = new Set(doc.known.flatMap((row) => (row.kept ? [row.id] : [])))
    const loose = [...check(drafts.filter((draft) => !untouched.has(draft.id!))).missing, ...entities.filter((entity) => included.some(({ names }) => names.includes(entityKey(entity.name))))]
    const sourced = (codes: ReadonlySet<string>) => [...codes].flatMap((code) => reading.byCode.get(code) ?? [])
    await checkRows(run, reading, existing, loose.flatMap((entity) => sourced(entity.codes)).filter((fact) => fact.sources.length).map(factOf))
    /** O que foi lido sobre alguém, sem passar pela escrita da IA. `unchecked`: o que a conferência não confirmou. */
    const readings = (codes: ReadonlySet<string>): Pick<MissingEntity, "segments" | "unchecked"> => {
        const passes = (fact: Fact) => !fact.sources.length || stands(reading, existing, factOf(fact))
        const rows = sourced(codes)
        const segment = ({ text, origin, sources }: Fact): Segment => ({ text, origin, sources })
        const unchecked = rows.filter((fact) => !passes(fact)).map(segment)
        return { segments: rows.filter(passes).map(segment), ...(unchecked.length ? { unchecked } : {}) }
    }
    /** Fichas feitas direto do que foi lido: o que a conferência recusou continua à vista. */
    const direct = new Set<string>()
    // Ficha que ficou em branco leva ao menos o que foi lido sobre ela.
    for (const entity of coverage.missing) {
        const draft = emptySheet(entity.name)
        if (!draft) continue
        draft.content = { ...draft.content, segments: readings(entity.codes).segments }
        direct.add(entityKey(entity.name))
    }
    // Quem o mestre incluiu à mão continua com ficha, mesmo que a IA o tenha contado em outro lugar.
    for (const { item, names } of included) {
        if (drafts.some((draft) => isSheet(draft.kind) && (draft.id === item.id || names.includes(entityKey(draft.content.title))))) continue
        const codes = new Set(entities.flatMap((entity) => (names.includes(entityKey(entity.name)) ? [...entity.codes] : [])))
        if (!codes.size) continue
        const draft = draftOf(item.kind, { ...emptyContent(item.title, drafts.filter((row) => isSheet(row.kind)).length), aliases: item.aliases ?? [], segments: readings(codes).segments }, { id: item.id })
        drafts.push(draft)
        for (const name of names) direct.add(name)
    }
    const settle: Generated["settle"] = (items) => {
        // O que ele decidiu durante a rodada também vale. A novidade de um item aprovado está à vista, esperando por ele.
        const now = new Set([...decided, ...items.flatMap((item) => (item.status !== "pending" || item.locked || item.edit ? [effective(item).title, ...effective(item).aliases].map(entityKey) : []))])
        const rows = items.filter((item) => holds(item.kind) && item.status !== "rejected")
        const found = coverageOf(entities, rows.map((item) => placedOf({ id: item.id, kind: item.kind, content: { ...effective(item), ...item.update } }, codesOf)), now)
        const row = ({ kind, name, codes }: Entity): MissingEntity => ({ id: entityId(name), kind, name, aliases: [], ...readings(codes) })
        const absent = new Set(found.missing)
        const refused = entities.filter((entity) => !absent.has(entity) && direct.has(entityKey(entity.name)) && !now.has(entityKey(entity.name))).map(row).filter((one) => one.unchecked)
        return {
            items: items.map((item) => (holds(item.kind) && (item.holds?.length || found.holds.has(item.id)) ? { ...item, holds: found.holds.get(item.id) ?? [] } : item)),
            missing: [...found.missing.map(row), ...refused.map((one) => ({ ...one, segments: [] }))],
        }
    }
    const absent = check().missing
    const left = absent.length

    await progress(job, "check", 0, 1)
    const contradictions = contradictory.flatMap((row): Contradiction[] => {
        const [keep, drop] = [sideOf(row.keep), sideOf(row.drop)]
        if (!keep || !drop || keep === drop) return []
        if ([keep, drop].some((fact) => fact.sources.length && !stands(reading, existing, factOf(fact)))) return []
        const side = ({ text, origin, sources }: Fact): Segment => ({ text, origin, sources })
        return [{ id: pairId(keep.text, drop.text), topic: row.topic, reason: row.reason, kept: side(keep), dropped: side(drop) }]
    })
    const all = [...reading.swapped, ...contradictions]
    const used = new Set([
        ...[...proof.values()].flatMap((codes) => [...codes]),
        ...drafts.flatMap(({ content }) => content.segments.flatMap(codesOf)),
        // Já à vista em outro lugar da revisão: o que faltou e os lados de uma contradição.
        ...absent.flatMap((entity) => [...entity.codes]),
        ...contradictory.flatMap((row) => [row.keep, row.drop].flatMap((code) => sideOf(code)?.code ?? [])),
    ])
    const paged = drafts.flatMap((draft) => (isSheet(draft.kind) ? pagesOf(draft, items) : [draft]))
    return {
        drafts: paged,
        contradictions: all.filter((row, i) => all.findIndex((other) => other.id === row.id) === i),
        gaps: reading.gaps,
        settle,
        ...(oneShot ? { cuts: cutsOf(outline.cuts ?? [], facts, listedFacts, (fact) => !fact.sources.length || stands(reading, existing, factOf(fact)), used) } : {}),
        doubts: doubts.map((row) => ({ id: sha256(...[members[row.a]!.id, members[row.b]!.id].sort().flatMap((id) => [id, "\0"])).slice(0, 24), a: members[row.a]!.id, b: members[row.b]!.id, reason: row.reason })),
        counts: { facts: facts.length, cited: new Set([...proof.values()].flatMap((codes) => [...codes])).size, parts: first ? 1 : levy.parts.length, members: members.length, entities: entities.length, completed: before - left },
    }
}

/** A ficha e as continuações dela, quando passa do que o diário aceita. */
function pagesOf(draft: StructureDraft, items: readonly StructureItem[]): StructureDraft[] {
    const pages = sheetPages(draft.content, draft.id!, (title) => reserve(items, [draftOf(draft.kind, emptyContent(title))])[0]!)
    return pages.map(({ id, content }, i) => (i ? draftOf(draft.kind, content, { id }) : { ...draft, content }))
}

/** Refaz só um item, com a orientação do mestre. As leituras já pagas são reaproveitadas. Uma ficha grande demais volta com as continuações. */
export async function regenerate(job: Job, item: StructureItem, all: readonly StructureItem[], guidance: string): Promise<StructureDraft[]> {
    const { config } = job.doc
    const reading = await read(job)
    const run = asks(job)
    const { oneShot, shapes, rules: format, timed } = formatOf(job)
    const stage = isSheet(item.kind) ? "cast" : "outline"
    const ask = condenser(run, stage)
    await progress(job, isSheet(item.kind) ? "cast" : item.kind === "milestone" ? "milestones" : item.kind === "story" || item.kind === "ending" ? "foundation" : "outline", 0, 1)
    const current = effective(item)
    const alive = all.filter((other) => other.status !== "rejected")
    const book = refBook(alive.filter((other) => !["story", "ending"].includes(other.kind)).map((other) => target(other.id, other.kind, effective(other).title)))
    const story = await shorten(reading, ask, alive.filter((other) => other.kind === "story").map((other) => `${effective(other).title}: ${effective(other).segments.map((row) => row.text).join(" ")}`).join("\n"), STORY)
    const shape: RedoShape = isSheet(item.kind) ? "sheet" : (item.kind as Exclude<StructureKind, SheetKind>)
    const texts = [current.segments, current.conditions, current.choices, current.consequences].flat().map((row) => row.text)
    const rules = format.redo(shape)
    const framed = (context: Parameters<typeof redoPrompt>[0]) => (shape === "sheet" ? redoPrompt(context, now) : timed(redoPrompt(context, now)))
    const now = { story, label: current.title, current: texts.join("\n\n"), guidance, list: listFor(book, new Map(), listRoom(reading.budget), mentionedIn(story, current.title, ...texts, guidance)) }
    // O que a proposta já conta dentro deste item continua fazendo parte dele, mesmo o fato que não diz o nome.
    const codes = new Set(behind(reading.facts)([item.machine, current].flatMap((row) => [...row.segments, ...(row.motivation ? [row.motivation] : []), ...row.conditions, ...row.choices, ...row.consequences]).flatMap((row) => row.sources)))
    const context = await gather(reading, ask, { codes, names: [current.title, ...current.aliases, ...(item.holds ?? [])], also: (fact) => !isSheet(item.kind) && (fact.kind === "event" || fact.kind === "theme") }, roomFor(reading.budget, reading.budget.share, rules, framed({ ...reading.context, facts: [] })))
    const request = { instructions: rules, prompt: framed(context) }
    const write = writer(reading, book)
    const titled = (row: { title: string; text: AiSegment[] }) => ({ ...item.machine, title: row.title, segments: write.segments(row.text) })
    const content = await (async (): Promise<StructureContent> => {
        switch (shape) {
            case "story":
                return { ...item.machine, segments: write.segments((await writeStage(run, reading, book, stage, redoOutput.story, request)).text) }
            case "ending": {
                const row = await writeStage(run, reading, book, stage, shapes.ending, request)
                return { ...titled(row), ...(oneShot ? { outcome: row.outcome ?? null } : {}) }
            }
            case "arc":
                return titled(await writeStage(run, reading, book, stage, redoOutput.arc, request))
            case "chapter":
                return chapterContent(write, await writeStage(run, reading, book, stage, redoOutput.chapter, request), item.machine.order, config.levels, resolver(book, ["arc"], new Map()))
            case "milestone": {
                const row = await writeStage(run, reading, book, stage, shapes.milestone, request)
                const position = new Map(alive.filter((other) => other.kind === "chapter").map((other) => [other.id, effective(other).order]))
                const place = (other: StructureItem) => (position.get(effective(other).parent ?? "") ?? 0) * 1000 + effective(other).order
                const earlier = new Set(alive.filter((other) => other.kind === "milestone" && place(other) < place(item)).map((other) => other.id))
                const find = resolver(book, ["milestone"], new Map())
                const time = timeOf(row)
                return {
                    ...milestoneContent(write, row, item.machine.order, item.machine.parent!, item.id, {
                        before: (code) => {
                            const id = find(code)
                            return id && earlier.has(id) ? id : null
                        },
                        next: resolver(book, ["chapter", "milestone"], new Map()),
                    }),
                    ...(oneShot ? { time: { ...time, required: time.required || neededBy(alive, item.id) !== null } } : {}),
                }
            }
            case "sheet": {
                const row = await writeStage(run, reading, book, stage, redoOutput.sheet, { ...request, earlier: [redoSheetInstructionsBefore(job.settings.structurer.instructions, config.freedom)] })
                return sheetContent(write, row.title, row.aliases, item.machine.order, item.kind as SheetKind, row, item.id)
            }
        }
    })()
    const draft = draftOf(item.kind, content, { id: item.id, section: item.section, alerts: write.alerts(), target: item.target, options: item.options })
    return isSheet(item.kind) ? pagesOf(draft, all) : [draft]
}
