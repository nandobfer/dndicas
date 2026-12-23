import { relevantRecords } from "../../analysis/matching"
import { nameKey } from "../../journal/aliases"
import type { Contradiction, StructureDoc } from "../../models/structure"
import type { PlanLevels } from "../../plan/schema"
import { isSheet, STORY_SECTION_LABELS, STORY_SECTIONS, STRUCTURE_LIMITS as L, type SheetKind, type StructureKind, type StructureStage } from "../../structure/constants"
import { matchDrafts, type StructureDraft } from "../../structure/merge"
import { pickRefs, refBook, type RefBook, type RefKind } from "../../structure/refs"
import { castOutput, foundationOutput, milestonesOutput, outlineOutput, readOutput, redoOutput, type AiChapter, type AiMilestone, type AiSegment } from "../../structure/schema"
import { effective, emptyContent, type Segment, type StructureContent, type StructureItem } from "../../structure/types"
import { loadRecords } from "../analysis/records"
import { sha256 } from "../materials/job"
import { progress, runStage } from "./ai"
import { decidedConflicts, loadBlocks, loadSources, passageAt } from "./blocks"
import { StageError, type Job } from "./job"
import { castInstructions, castInstructionsBefore, castPrompt, foundationInstructions, foundationPrompt, milestonesInstructions, milestonesPrompt, outlineInstructions, outlinePrompt, readInstructions, readPrompt, redoInstructions, redoPrompt, redoSheetInstructionsBefore, type RedoShape } from "./prompts"
import { confirmed, draftOf, factsOf, fitFacts, fromRecord, lanes, masterFacts, newId, plain, REFERABLE, resolver, settleCast, share, SHEET_REFS, sheetContent, stands, target, writer, writeStage, type Claim, type Fact, type Member, type Reading, type Resolve, type RunStage, type Writer } from "./reading"

export { factsOf, fitFacts, newId, settleCast } from "./reading"

/** Etapas da estruturação (DND-128): dos materiais e da ideia até os rascunhos da proposta. Nada é gravado aqui. */

export interface Generated {
    drafts: StructureDraft[]
    contradictions: Contradiction[]
    gaps: StructureDoc["gaps"]
    trimmed: number
}

/** Caracteres de fatos por pedido. */
const FACTS = 120_000
const CAST_GROUP = 10
const CHAPTER_GROUP = 3
interface Round extends Reading {
    /** Contradições em que o mestre já trocou de lado. */
    swapped: Contradiction[]
    gaps: StructureDoc["gaps"]
    trimmed: number
}

const asks = (job: Job): RunStage<StructureStage> => (stage, schema, request) => runStage(job, stage, schema, request)

async function read(job: Job): Promise<Round> {
    const { config, _id: campaignId, contradictions, swapped } = job.doc
    const sources = await loadSources(campaignId, config)
    const [{ blocks, gaps }, conflicts] = await Promise.all([loadBlocks(campaignId, config, sources), decidedConflicts(campaignId, config)])
    if (!blocks.length && !config.idea) throw new StageError("empty", true)
    const instructions = readInstructions(job.settings.structurer.instructions)
    let done = 0
    if (blocks.length) await progress(job, "read", 0, blocks.length)
    const found = await lanes(blocks, job.settings.concurrency, async (block) => {
        const output = await runStage(job, "read", readOutput, { instructions, prompt: readPrompt(block) })
        await progress(job, "read", ++done, blocks.length)
        return factsOf(block, output.facts, sources.find((source) => source.materialId === block.materialId)?.master ?? false)
    })
    const own = [...masterFacts(config.idea, "ideia do mestre", 0)]
    own.push(...masterFacts(config.houseRules, "regra da casa", own.length))
    const { kept, trimmed } = fitFacts(found, FACTS)
    const facts = [...own, ...found.flat().filter((fact) => kept.has(fact))].map((fact, i): Fact => (fact.code ? fact : { ...fact, code: `E${i - own.length + 1}` }))
    const chosen = await standing(job, contradictions.filter((row) => swapped.includes(row.id)))
    const reversed = chosen.map((row) => ({ topic: row.topic, keep: row.dropped.text, drop: row.kept.text }))
    return { facts, byCode: new Map(facts.map((fact) => [fact.code, fact])), supported: new Set(), swapped: chosen, context: { freedom: config.freedom, facts, decisions: [...reversed, ...conflicts] }, gaps, trimmed }
}

/**
 * Contradições de antes que ainda podem orientar esta rodada. No modo Fiel, cada lado que veio de um material é conferido de novo: a
 * escolha pode ser de uma rodada mais livre. O texto conferido é o da fonte do próprio lado, nunca o de um fato parecido. O que o mestre escreveu, sem fonte, vale por ser dele.
 */
async function standing(job: Job, rows: Contradiction[]): Promise<Contradiction[]> {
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
    const sides = new Set(await confirmed(asks(job), claims, evidence))
    const refused = claims.filter((claim) => !sides.has(claim.key)).map((claim) => claim.key)
    return rows.filter((row) => !refused.some((key) => key.startsWith(`${row.id}:`)))
}

/** Quem já estava na proposta, na forma que a correspondência espera. */
const knownItems = (doc: StructureDoc): StructureItem[] =>
    doc.known.map(({ id, kind, section, title, target }) => ({ id, kind, section, machine: emptyContent(title), edit: null, update: null, news: false, alerts: [], status: "pending", locked: false, target, options: [] }))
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
    return { ...emptyContent(row.title, order), segments: write.segments(row.text), levels: levelsOf(row.from, row.to, limits), arcs: [...new Set(arcs.flatMap((id) => id ?? []))], involved: write.refs(row.involved, SHEET_REFS, L.involved) }
}
function milestoneContent(write: Writer, row: AiMilestone, order: number, parent: string, self: string, resolve: { before: Resolve; next: Resolve }): StructureContent {
    const requires = row.requires.map(resolve.before)
    if (requires.some((id) => !id)) write.miss()
    return {
        ...emptyContent(row.title, order),
        parent,
        segments: write.segments(row.text),
        involved: write.refs(row.involved, SHEET_REFS, L.involved),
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

/** Uma rodada inteira. */
export async function generate(job: Job): Promise<Generated> {
    const { doc, settings } = job
    const { config } = doc
    const own = settings.structurer.instructions
    const reading = await read(job)
    const { context, facts } = reading
    const items = knownItems(doc)
    const records = (await loadRecords(doc._id, null)).filter((record) => REFERABLE.has(record.kind))
    const known = new Set(items.flatMap((item) => [`entry:${item.id}`, ...(item.target ? [item.target] : [])]))
    const text = facts.map((fact) => fact.text).join("\n").slice(0, 60_000)
    const names = [...new Set(facts.flatMap((fact) => (fact.name ? [fact.name] : [])))].slice(0, 300)
    const related = relevantRecords(records, names, text, 60).filter((record) => !known.has(record.id))

    await progress(job, "foundation", 0, 1)
    const sheets = items.filter((item) => isSheet(item.kind))
    const existing = refBook([...sheets.map((item) => target(item.id, item.kind, item.machine.title)), ...related.map(fromRecord)])
    // Um fato lido também pode não dizer o que a citação dele diz: os lados de uma contradição passam pela mesma conferência.
    const sidesOf = (row: { keep: string; drop: string }) => [row.keep, row.drop].flatMap((code) => reading.byCode.get(code.trim().toUpperCase()) ?? [])
    const factOf = (fact: Fact): AiSegment => ({ text: fact.text, cites: [fact.code], invented: false })
    const roleOf = (row: { role: string; facts: string[] }): AiSegment => ({ text: row.role, cites: row.facts, invented: false })
    const foundation = await writeStage(asks(job), reading, existing, "foundation", foundationOutput, { instructions: foundationInstructions(own, config.freedom), prompt: foundationPrompt(context, { idea: config.idea, rules: config.houseRules, levels: config.levels, book: existing }) }, (output) => [...output.cast.map(roleOf), ...output.contradictions.flatMap(sidesOf).filter((fact) => fact.sources.length).map(factOf)])

    // O elenco ganha identidade antes das fichas, para que todas possam citar todas.
    const cast = foundation.cast.filter((row) => config.freedom !== "faithful" || row.facts.some((code) => reading.byCode.has(code.trim().toUpperCase())))
    const claims = cast.map((row) => (row.is ? existing.get(row.is.replace(/^\[\[|\]\]$/g, ""))?.id : undefined) ?? null)
    const ids = reserve(items, cast.map((row, i) => draftOf(row.kind, emptyContent(row.name), { id: claims[i]! })))
    const settled = settleCast(cast.map((row, i) => ({ ...row, claimed: related.find((record) => (record.entry?.id ?? record.id) === claims[i])?.id ?? null })), records.filter((record) => !ids.includes(record.entry?.id ?? "")))
    const members = cast.map((row, i): Member => ({ ...row, role: plain(reading, existing, [roleOf(row)]), id: ids[i]!, facts: new Set(row.facts.map((code) => code.trim().toUpperCase())), ...settled[i]! }))
    const joined = new Set(members.flatMap((member) => (member.target?.startsWith("entry:") ? [member.target.slice(6)] : [])))
    const people = [
        ...members.map((member) => target(member.id, member.kind, member.name)),
        ...sheets.filter((item) => !ids.includes(item.id)).map((item) => target(item.id, item.kind, item.machine.title)),
        ...related.filter((record) => record.entry && !joined.has(record.entry.id)).map(fromRecord),
    ]
    const roles = new Map(members.map((member) => [member.id, member.role]))
    const roster = refBook(people)
    const story = [...STORY_SECTIONS.map((section) => `${STORY_SECTION_LABELS[section]}: ${plain(reading, existing, foundation.story[section])}`), ...foundation.endings.map((ending) => `Desfecho possível — ${ending.title}: ${plain(reading, existing, ending.text)}`)].join("\n").slice(0, 16_000)

    const drafts: StructureDraft[] = []
    const push = (kind: StructureKind, build: (write: Writer) => StructureContent, over: Partial<StructureDraft>, book: RefBook) => {
        const write = writer(reading, book)
        const content = build(write)
        drafts.push(draftOf(kind, content, { ...over, alerts: write.alerts() }))
    }
    // Cada resposta é lida com os códigos do pedido dela: aqui os do que já existia, e não os do elenco novo.
    STORY_SECTIONS.forEach((section, order) => push("story", (write) => ({ ...emptyContent(STORY_SECTION_LABELS[section], order), segments: write.segments(foundation.story[section]) }), { section }, existing))
    foundation.endings.forEach((ending, order) => push("ending", (write) => ({ ...emptyContent(ending.title, order), segments: write.segments(ending.text) }), { id: null }, existing))
    // Parte da história ou desfecho sem nada aproveitável não ocupa lugar na revisão.
    const told = drafts.filter((draft) => draft.content.segments.length)
    drafts.splice(0, drafts.length, ...told)

    const groups = Array.from({ length: Math.ceil(members.length / CAST_GROUP) }, (_, i) => members.slice(i * CAST_GROUP, (i + 1) * CAST_GROUP))
    let done = 0
    if (groups.length) await progress(job, "cast", 0, groups.length)
    const answers = await lanes(groups, settings.concurrency, async (group) => {
        const facts = share(reading, new Set(group.flatMap((member) => [...member.facts])), group.flatMap((member) => [member.name, ...member.aliases]))
        const output = await writeStage(asks(job), reading, roster, "cast", castOutput, { instructions: castInstructions(own, config.freedom), earlier: [castInstructionsBefore(own, config.freedom)], prompt: castPrompt(facts, { story, wanted: group.map((member) => roster.codeOf(member.id)!), book: roster, roles }) })
        await progress(job, "cast", ++done, groups.length)
        return output.sheets
    })
    const written = new Map(answers.flat().map((sheet) => [roster.get(sheet.code.replace(/^\[\[|\]\]$/g, ""))?.id, sheet]))
    members.forEach((member, order) =>
        push(
            member.kind,
            (write) => {
                const content = sheetContent(write, member.name, member.aliases, order, member.kind, written.get(member.id), member.id)
                // Sem ficha escrita, fica ao menos o papel que a história lhe deu.
                return content.segments.length || !member.role ? content : { ...content, segments: write.segments([{ text: member.role, cites: [...member.facts], invented: false }]) }
            },
            { id: member.id, target: member.target, options: member.options },
            roster,
        ),
    )

    await progress(job, "outline", 0, 1)
    const route = items.filter((item) => ["arc", "chapter", "milestone"].includes(item.kind)).map((item) => target(item.id, item.kind, item.machine.title))
    const book = refBook([...people, ...route])
    const listed = (kinds: StructureKind[]) => book.rows.filter((row) => kinds.includes(row.target.kind as StructureKind)).map((row) => `${row.code} | ${row.target.title}`).join("\n")
    const outline = await writeStage(asks(job), reading, book, "outline", outlineOutput, {
        instructions: outlineInstructions(own, config.freedom),
        prompt: outlinePrompt(context, { story, book: roster, roles, levels: config.levels, chapters: config.chapters, existing: listed(["arc", "chapter"]) }),
    })
    const claimed = (code: string | null, kind: RefKind) => {
        const found = code ? book.get(code.replace(/^\[\[|\]\]$/g, "")) : undefined
        return found?.kind === kind ? found.id : null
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

    // Em série: os marcos de um capítulo podem depender dos anteriores.
    const chapters = outline.chapters.map((chapter, i) => ({ ...chapter, id: chapterIds[i]! }))
    const total = Math.ceil(chapters.length / CHAPTER_GROUP)
    const milestones: { id: string; title: string }[] = []
    for (let at = 0; at < total; at++) {
        await progress(job, "milestones", at, total)
        const group = chapters.slice(at * CHAPTER_GROUP, (at + 1) * CHAPTER_GROUP)
        const stage = refBook([...people, ...chapters.map((chapter) => target(chapter.id, "chapter", chapter.title)), ...milestones.map((milestone) => target(milestone.id, "milestone", milestone.title)), ...route.filter((row) => row.kind === "milestone")])
        const present = new Set(group.flatMap((chapter) => pickRefs(chapter.involved, roster, SHEET_REFS).ids))
        const facts = share(reading, new Set(group.flatMap((chapter) => chapter.text.flatMap((row) => row.cites.map((code) => code.trim().toUpperCase())))), members.filter((member) => present.has(member.id)).map((member) => member.name), (fact) => fact.kind === "event" || fact.kind === "quest")
        const { milestones: rows } = await writeStage(asks(job), reading, stage, "milestones", milestonesOutput, {
            instructions: milestonesInstructions(own, config.freedom),
            prompt: milestonesPrompt(facts, {
                story: `${story}\n\nCapítulos:\n${chapters.map((chapter) => `${stage.codeOf(chapter.id)} ${chapter.title}: ${plain(reading, book, chapter.text)}`).join("\n")}`.slice(0, 30_000),
                book: stage,
                roles,
                wanted: group.map((chapter) => stage.codeOf(chapter.id)!),
                existing: stage.rows.filter((row) => row.target.kind === "milestone" && !milestones.some((milestone) => milestone.id === row.target.id)).map((row) => `${row.code} | ${row.target.title}`).join("\n"),
            }),
        })
        const placed = group.flatMap((chapter) => rows.filter((row) => stage.get(row.chapter.replace(/^\[\[|\]\]$/g, ""))?.id === chapter.id).slice(0, L.milestones).map((row, order) => ({ row, order, chapter: chapter.id })))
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
            push("milestone", (write) => milestoneContent(write, row, position, chapter, self, { before, next }), { id: self }, stage)
        })
        milestones.push(...placed.map(({ row }, i) => ({ id: reserved[i]!, title: row.title })))
    }
    await progress(job, "check", 0, 1)

    const contradictions = foundation.contradictions.flatMap((row): Contradiction[] => {
        const [keep, drop] = sidesOf(row)
        if (!keep || !drop || keep === drop) return []
        if ([keep, drop].some((fact) => fact.sources.length && !stands(reading, existing, factOf(fact)))) return []
        const side = ({ text, origin, sources }: Fact): Segment => ({ text, origin, sources })
        return [{ id: pairId(keep.text, drop.text), topic: row.topic, reason: row.reason, kept: side(keep), dropped: side(drop) }]
    })
    const all = [...reading.swapped, ...contradictions]
    return { drafts, contradictions: all.filter((row, i) => all.findIndex((other) => other.id === row.id) === i).slice(0, L.contradictions), gaps: reading.gaps, trimmed: reading.trimmed }
}

/** Refaz só um item, com a orientação do mestre. As leituras já pagas são reaproveitadas. */
export async function regenerate(job: Job, item: StructureItem, all: readonly StructureItem[], guidance: string): Promise<StructureDraft> {
    const { config } = job.doc
    const reading = await read(job)
    await progress(job, isSheet(item.kind) ? "cast" : item.kind === "milestone" ? "milestones" : item.kind === "story" || item.kind === "ending" ? "foundation" : "outline", 0, 1)
    const current = effective(item)
    const alive = all.filter((other) => other.status !== "rejected")
    const book = refBook(alive.filter((other) => !["story", "ending"].includes(other.kind)).map((other) => target(other.id, other.kind, effective(other).title)))
    const story = alive.filter((other) => other.kind === "story").map((other) => `${effective(other).title}: ${effective(other).segments.map((row) => row.text).join(" ")}`).join("\n").slice(0, 16_000)
    const shape: RedoShape = isSheet(item.kind) ? "sheet" : (item.kind as Exclude<StructureKind, SheetKind>)
    const context = share(reading, new Set(), [current.title, ...current.aliases], (fact) => !isSheet(item.kind) && (fact.kind === "event" || fact.kind === "theme"))
    const texts = [current.segments, current.conditions, current.choices, current.consequences].flat().map((row) => row.text)
    const request = { instructions: redoInstructions(job.settings.structurer.instructions, config.freedom, shape), prompt: redoPrompt(context, { story, label: current.title, current: texts.join("\n\n"), guidance, book }) }
    const stage = isSheet(item.kind) ? "cast" : "outline"
    const write = writer(reading, book)
    const titled = (row: { title: string; text: AiSegment[] }) => ({ ...item.machine, title: row.title, segments: write.segments(row.text) })
    const content = await (async (): Promise<StructureContent> => {
        switch (shape) {
            case "story":
                return { ...item.machine, segments: write.segments((await writeStage(asks(job), reading, book, stage, redoOutput.story, request)).text) }
            case "ending":
            case "arc":
                return titled(await writeStage(asks(job), reading, book, stage, redoOutput[shape], request))
            case "chapter":
                return chapterContent(write, await writeStage(asks(job), reading, book, stage, redoOutput.chapter, request), item.machine.order, config.levels, resolver(book, ["arc"], new Map()))
            case "milestone": {
                const row = await writeStage(asks(job), reading, book, stage, redoOutput.milestone, request)
                const position = new Map(alive.filter((other) => other.kind === "chapter").map((other) => [other.id, effective(other).order]))
                const place = (other: StructureItem) => (position.get(effective(other).parent ?? "") ?? 0) * 1000 + effective(other).order
                const earlier = new Set(alive.filter((other) => other.kind === "milestone" && place(other) < place(item)).map((other) => other.id))
                const find = resolver(book, ["milestone"], new Map())
                return milestoneContent(write, row, item.machine.order, item.machine.parent!, item.id, {
                    before: (code) => {
                        const id = find(code)
                        return id && earlier.has(id) ? id : null
                    },
                    next: resolver(book, ["chapter", "milestone"], new Map()),
                })
            }
            case "sheet": {
                const row = await writeStage(asks(job), reading, book, stage, redoOutput.sheet, { ...request, earlier: [redoSheetInstructionsBefore(job.settings.structurer.instructions, config.freedom)] })
                return sheetContent(write, row.title, row.aliases, item.machine.order, item.kind as SheetKind, row, item.id)
            }
        }
    })()
    return draftOf(item.kind, content, { id: item.id, section: item.section, alerts: write.alerts(), target: item.target, options: item.options })
}
