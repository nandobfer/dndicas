import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import type { z } from "zod"
import { relevantRecords, resolveTarget, type WikiRecord } from "../../analysis/matching"
import { nameKey } from "../../journal/aliases"
import { entryLink } from "../../journal/links"
import type { Contradiction, StructureDoc } from "../../models/structure"
import type { PlanLevels } from "../../plan/schema"
import { isSheet, STORY_SECTION_LABELS, STORY_SECTIONS, STRUCTURE_LIMITS as L, type SheetKind, type StructureKind, type StructureStage } from "../../structure/constants"
import { matchDrafts, type StructureDraft } from "../../structure/merge"
import { evidenceOf, settleSegment, verifyQuote, type SourceFact } from "../../structure/provenance"
import { expandRefs, pickRefs, plainRefs, refBook, type RefBook, type RefKind, type RefTarget } from "../../structure/refs"
import { castOutput, foundationOutput, milestonesOutput, outlineOutput, readOutput, redoOutput, supportOutput, type AiChapter, type AiMilestone, type AiSegment, type AiSheet } from "../../structure/schema"
import { effective, emptyContent, type Segment, type StructureContent, type StructureItem } from "../../structure/types"
import { loadRecords } from "../analysis/records"
import { sha256 } from "../materials/job"
import { progress, runStage } from "./ai"
import { decidedConflicts, loadBlocks, loadSources, slices, type Block } from "./blocks"
import { StageError, type Job } from "./job"
import { castInstructions, castPrompt, foundationInstructions, foundationPrompt, milestonesInstructions, milestonesPrompt, outlineInstructions, outlinePrompt, readInstructions, readPrompt, redoInstructions, redoPrompt, supportInstructions, supportPrompt, type Context, type FactRow, type RedoShape } from "./prompts"

/** Etapas da estruturação (DND-128): dos materiais e da ideia até os rascunhos da proposta. Nada é gravado aqui. */

type Fact = FactRow & SourceFact & { key: string; /** Texto da fonte em volta da citação. */ evidence: string }
export interface Generated {
    drafts: StructureDraft[]
    contradictions: Contradiction[]
    gaps: StructureDoc["gaps"]
    trimmed: number
}

/** Caracteres de fatos por pedido. */
const FACTS = 120_000
const SHARE = 45_000
const CAST_GROUP = 10
/** Trechos por conferência do modo Fiel. */
const CLAIM_GROUP = 40
const CHAPTER_GROUP = 3
const SHEET_REFS = ["npc", "character", "faction", "location", "item", "quest"] as const satisfies readonly RefKind[]
const size = (fact: FactRow) => fact.text.length + fact.name.length + fact.label.length + 20

/** Tarefas em paralelo até o limite do agente. Espera todas: o que ficou pronto é aproveitado mesmo se outra falhar. */
async function lanes<T, R>(items: readonly T[], width: number, run: (item: T, i: number) => Promise<R>): Promise<R[]> {
    const out: R[] = new Array(items.length)
    let next = 0
    let stop = false
    const results = await Promise.allSettled(
        Array.from({ length: Math.min(width, items.length) }, async () => {
            while (!stop && next < items.length) {
                const i = next++
                try {
                    out[i] = await run(items[i]!, i)
                } catch (error) {
                    stop = true
                    throw error
                }
            }
        }),
    )
    const failed = results.find((result) => result.status === "rejected")
    if (failed) throw failed.reason
    return out
}

/** Cada bloco cede fatos por vez, para que o fim de um livro longo não suma da história. */
export function fitFacts<T extends FactRow>(groups: readonly (readonly T[])[], budget: number): { kept: Set<T>; trimmed: number } {
    const kept = new Set<T>()
    let left = budget
    const longest = Math.max(0, ...groups.map((group) => group.length))
    for (let i = 0; i < longest; i++)
        for (const group of groups) {
            const fact = group[i]
            if (!fact || size(fact) > left) continue
            kept.add(fact)
            left -= size(fact)
        }
    return { kept, trimmed: groups.reduce((sum, group) => sum + group.length, 0) - kept.size }
}

const masterFacts = (text: string, label: string, from: number): Fact[] =>
    text
        .split(/\n\s*\n/)
        .flatMap((paragraph) => slices(paragraph.trim(), L.segment))
        .map((piece, i) => ({ code: `M${from + i + 1}`, kind: "mestre", name: "", text: piece.text.trim(), label, key: nameKey(piece.text), evidence: piece.text.trim(), origin: "master", sources: [] }))

/** Uma afirmação a conferir com o texto das fontes que ela cita. */
interface Claim {
    key: string
    text: string
    codes: string[]
}

interface Reading {
    facts: Fact[]
    byCode: ReadonlyMap<string, Fact>
    /** Modo Fiel: trechos que a conferência achou nas fontes que citam. */
    supported: Set<string>
    /** Contradições em que o mestre já trocou de lado. */
    swapped: Contradiction[]
    context: Context
    gaps: StructureDoc["gaps"]
    trimmed: number
}

async function read(job: Job): Promise<Reading> {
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
    const chosen = await standing(job, contradictions.filter((row) => swapped.includes(row.id)), facts)
    const reversed = chosen.map((row) => ({ topic: row.topic, keep: row.dropped.text, drop: row.kept.text }))
    return { facts, byCode: new Map(facts.map((fact) => [fact.code, fact])), supported: new Set(), swapped: chosen, context: { freedom: config.freedom, facts, decisions: [...reversed, ...conflicts] }, gaps, trimmed }
}

/** Só entra o fato cuja citação foi encontrada no trecho de onde ele diz ter saído. */
export function factsOf(block: Block, rows: { kind: string; name: string; text: string; passage: string; quote: string }[], master: boolean): Fact[] {
    const byCode = new Map(block.passages.map((passage) => [passage.code, passage]))
    return rows.flatMap((row) => {
        const passage = byCode.get(row.passage.trim().toUpperCase())
        const { origin, sources } = verifyQuote(passage, row.quote)
        return origin === "ai" ? [] : [{ code: "", kind: row.kind, name: row.name, text: row.text, label: `${block.title}, ${passage!.label}${master ? " (nota do mestre)" : ""}`, key: nameKey(`${row.name} ${row.text}`), evidence: evidenceOf(passage!, sources[0]), origin, sources }]
    })
}

/** Fatos de um pedido menor: os do mestre, os citados e os que falam destes nomes. */
function share({ facts, context }: Reading, codes: ReadonlySet<string>, names: readonly string[], also: (fact: Fact) => boolean = () => false): Context {
    const keys = names.map(nameKey).filter((key) => key.length > 2)
    const rank = (fact: Fact) => (fact.origin === "master" && fact.code.startsWith("M") ? 0 : codes.has(fact.code) ? 1 : keys.some((key) => fact.key.includes(key)) ? 2 : also(fact) ? 3 : 4)
    let left = SHARE
    const kept = new Set<Fact>()
    for (const { fact } of facts.map((fact) => ({ fact, at: rank(fact) })).filter((row) => row.at < 4).sort((a, b) => a.at - b.at)) {
        if (size(fact) > left) continue
        left -= size(fact)
        kept.add(fact)
    }
    return { ...context, facts: facts.filter((fact) => kept.has(fact)) }
}

/** Pergunta à IA, em grupos, que afirmações o texto das fontes sustenta. Devolve as chaves das confirmadas. */
async function confirmed(job: Job, claims: readonly Claim[], evidence: ReadonlyMap<string, string>): Promise<string[]> {
    const out: string[] = []
    for (let at = 0; at < claims.length; at += CLAIM_GROUP) {
        const group = claims.slice(at, at + CLAIM_GROUP)
        const sources = new Map(group.flatMap((claim) => claim.codes.map((code) => [code, evidence.get(code)!] as const)))
        const { supported } = await runStage(job, "check", supportOutput, { instructions: supportInstructions(), prompt: supportPrompt(sources, group) })
        out.push(...supported.flatMap((n) => group[n - 1]?.key ?? []))
    }
    return out
}

/**
 * Contradições de antes que ainda podem orientar esta rodada. No modo Fiel, cada lado que veio de um material é conferido de novo: a
 * escolha pode ser de uma rodada mais livre. O que o mestre escreveu, sem fonte, vale por ser dele.
 */
async function standing(job: Job, rows: Contradiction[], facts: readonly Fact[]): Promise<Contradiction[]> {
    if (job.doc.config.freedom !== "faithful") return rows
    const evidence = new Map<string, string>()
    const claims = rows.flatMap((row) =>
        [row.kept, row.dropped].flatMap(({ text, sources }, side): Claim[] => {
            if (!sources.length) return []
            const code = `A${evidence.size + 1}`
            const fact = facts.find((other) => other.text === text && other.sources[0]?.quote === sources[0]!.quote)
            // Se o material mudou, resta a citação guardada com a contradição.
            evidence.set(code, fact?.evidence ?? sources.map((source) => source.quote).join(" … "))
            return [{ key: `${row.id}:${side}`, text, codes: [code] }]
        }),
    )
    const sides = new Set(await confirmed(job, claims, evidence))
    const refused = claims.filter((claim) => !sides.has(claim.key)).map((claim) => claim.key)
    return rows.filter((row) => !refused.some((key) => key.startsWith(`${row.id}:`)))
}

/** O que o trecho afirma e em que fatos se apoia, já com nomes no lugar dos códigos daquele pedido. */
function claimOf({ byCode }: Reading, book: RefBook, row: AiSegment): Claim {
    const text = plainRefs(row.text, book)
    const codes = row.invented ? [] : [...new Set(row.cites.map((code) => code.trim().toUpperCase()))].filter((code) => byCode.has(code))
    return { key: JSON.stringify([text, codes]), text, codes }
}
/** No modo Fiel, citar um fato que existe não basta: o trecho precisa ter passado pela conferência. */
const stands = (reading: Reading, book: RefBook, row: AiSegment) => reading.context.freedom !== "faithful" || reading.supported.has(claimOf(reading, book, row).key)

const segmentsIn = (value: unknown): AiSegment[] => (Array.isArray(value) ? value.flatMap(segmentsIn) : value && typeof value === "object" ? ("cites" in value ? [value as AiSegment] : Object.values(value).flatMap(segmentsIn)) : [])

/** Uma etapa de escrita. No modo Fiel, outro pedido confere cada trecho com o texto das fontes antes de alguém usar a resposta. */
async function writeStage<T extends z.ZodType>(job: Job, reading: Reading, book: RefBook, stage: StructureStage, schema: T, request: { instructions: string; prompt: string }, also: (output: z.infer<T>) => AiSegment[] = () => []): Promise<z.infer<T>> {
    const output = await runStage(job, stage, schema, request)
    if (reading.context.freedom !== "faithful") return output
    const claims = [...new Map([...segmentsIn(output), ...also(output)].map((row) => claimOf(reading, book, row)).map((claim) => [claim.key, claim])).values()].filter((claim) => claim.codes.length && claim.text && !reading.supported.has(claim.key))
    for (const key of await confirmed(job, claims, new Map(reading.facts.map((fact) => [fact.code, fact.evidence])))) reading.supported.add(key)
    return output
}

/** Transforma a resposta em trechos com origem e links conferidos, e lembra se algum código não existia. */
function writer(reading: Reading, book: RefBook) {
    let unknown = false
    const faithful = reading.context.freedom === "faithful"
    const segment = (row: AiSegment): Segment[] => {
        const { text, unknown: lost } = expandRefs(row.text, book)
        if (lost.length) unknown = true
        const settled = settleSegment({ text, cites: row.cites, invented: row.invented }, reading.byCode)
        // No modo fiel, o que não tem fonte não entra, mesmo que a IA insista.
        return !text || (faithful && (settled.origin === "ai" || !stands(reading, book, row))) ? [] : [settled]
    }
    return {
        segment,
        segments: (rows: readonly AiSegment[]) => rows.flatMap(segment),
        clauses: (rows: readonly AiSegment[]) => rows.flatMap((row) => segment(row).map((settled) => ({ ...settled, id: randomUUID() as string }))),
        refs: (codes: readonly string[], kinds: readonly RefKind[], max: number) => {
            const picked = pickRefs(codes, book, kinds)
            if (picked.unknown.length) unknown = true
            return picked.ids.slice(0, max)
        },
        miss: () => void (unknown = true),
        alerts: (): StructureDraft["alerts"] => (unknown ? ["reference"] : []),
    }
}
type Writer = ReturnType<typeof writer>

const plain = (reading: Reading, book: RefBook, rows: readonly AiSegment[]) => rows.flatMap((row) => (stands(reading, book, row) ? [plainRefs(row.text, book)] : [])).join(" ")
export const newId = (kind: StructureKind) => (isSheet(kind) ? String(new mongoose.Types.ObjectId()) : randomUUID())
const draftOf = (kind: StructureKind, content: StructureContent, over: Partial<StructureDraft> = {}): StructureDraft => ({ id: null, kind, section: null, content, alerts: [], target: isSheet(kind) ? "new" : null, options: [], ...over })

/** Quem já estava na proposta, na forma que a correspondência espera. */
const knownItems = (doc: StructureDoc): StructureItem[] =>
    doc.known.map(({ id, kind, section, title, target }) => ({ id, kind, section, machine: emptyContent(title), edit: null, update: null, news: false, alerts: [], status: "pending", locked: false, target, options: [] }))
/** O id definitivo de cada rascunho, antes de escrever os textos que o citam. */
function reserve(items: readonly StructureItem[], drafts: readonly StructureDraft[]): string[] {
    return matchDrafts(items, drafts).map((item, i) => item?.id ?? newId(drafts[i]!.kind))
}

const target = (id: string, kind: StructureKind | "character", title: string): RefTarget => ({ id, kind: kind as RefKind, title, href: kind === "character" || isSheet(kind) ? entryLink(kind as SheetKind, id) : null })
const REFERABLE = new Set<string>(SHEET_REFS)
const fromRecord = (record: WikiRecord): RefTarget => ({ ...target(record.entry?.id ?? record.id, record.kind as SheetKind, record.title), ...(record.entry ? {} : { href: null }) })

interface Member {
    id: string
    kind: SheetKind
    name: string
    aliases: string[]
    role: string
    facts: Set<string>
    target: string | null
    options: string[]
}

/** Mesmo registro, homônimo ou alguém novo. Dois itens da própria proposta com o mesmo nome também esperam o mestre. */
export function settleCast(cast: { kind: SheetKind; name: string; aliases: string[]; claimed: string | null }[], records: readonly WikiRecord[]): { target: string | null; options: string[] }[] {
    const count = new Map<string, number>()
    const slot = (row: { kind: SheetKind; name: string }) => `${row.kind}:${nameKey(row.name)}`
    for (const row of cast) count.set(slot(row), (count.get(slot(row)) ?? 0) + 1)
    return cast.map((row) => {
        const found = resolveTarget(row, records.filter((record) => record.kind === row.kind || (row.kind === "npc" && record.kind === "character")))
        return count.get(slot(row))! > 1 ? { target: null, options: found.target && found.target !== "new" ? [found.target, ...found.options] : found.options } : found
    })
}

const pairId = (a: string, b: string) => sha256(...[a, b].map(nameKey).sort().flatMap((text) => [text, "\0"])).slice(0, 24)

function levelsOf(from: number | null | undefined, to: number | null | undefined, limits: PlanLevels | null): PlanLevels | null {
    const [a, b] = [from ?? to, to ?? from]
    if (!a || !b) return null
    const inside = (level: number) => Math.min(limits?.to ?? L.level, Math.max(limits?.from ?? 1, level))
    return { from: inside(Math.min(a, b)), to: inside(Math.max(a, b)) }
}

function sheetContent(write: Writer, name: string, aliases: string[], order: number, kind: SheetKind, sheet: AiSheet | undefined, self: string): StructureContent {
    const base = { ...emptyContent(name.slice(0, L.title), order), aliases: aliases.filter((alias) => nameKey(alias) !== nameKey(name)).slice(0, L.aliases) }
    if (!sheet) return base
    const relations = sheet.relations.flatMap((row) => write.refs([row.to], SHEET_REFS, 1).map((id) => ({ id, label: row.label }))).filter((row) => row.id !== self)
    return {
        ...base,
        segments: write.segments(sheet.text),
        motivation: (kind === "npc" || kind === "faction") && sheet.motivation ? (write.segment(sheet.motivation)[0] ?? null) : null,
        location: sheet.location && kind === "npc" ? (write.refs([sheet.location], ["location"], 1).find((id) => id !== self) ?? null) : null,
        relations: relations.filter((row, i) => relations.findIndex((other) => other.id === row.id) === i).slice(0, L.relations),
        steps: kind === "quest" ? sheet.steps : [],
        reward: kind === "quest" ? sheet.reward : "",
    }
}

type Resolve = (code: string) => string | null
/** Código ou título: dentro da mesma resposta os itens novos ainda não têm código. */
const resolver =
    (book: RefBook, kinds: readonly RefKind[], titles: ReadonlyMap<string, string>): Resolve =>
    (code) => {
        const clean = code.replace(/^\[\[|(?:\|.*)?\]\]$/g, "")
        const found = book.get(clean)
        return found && kinds.includes(found.kind) ? found.id : (titles.get(nameKey(clean)) ?? null)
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
    const foundation = await writeStage(job, reading, existing, "foundation", foundationOutput, { instructions: foundationInstructions(own, config.freedom), prompt: foundationPrompt(context, { idea: config.idea, rules: config.houseRules, levels: config.levels, book: existing }) }, (output) => [...output.cast.map(roleOf), ...output.contradictions.flatMap(sidesOf).filter((fact) => fact.sources.length).map(factOf)])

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
        const output = await writeStage(job, reading, roster, "cast", castOutput, { instructions: castInstructions(own, config.freedom), prompt: castPrompt(facts, { story, wanted: group.map((member) => roster.codeOf(member.id)!), book: roster, roles }) })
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
    const outline = await writeStage(job, reading, book, "outline", outlineOutput, {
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
        const { milestones: rows } = await writeStage(job, reading, stage, "milestones", milestonesOutput, {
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
                return { ...item.machine, segments: write.segments((await writeStage(job, reading, book, stage, redoOutput.story, request)).text) }
            case "ending":
            case "arc":
                return titled(await writeStage(job, reading, book, stage, redoOutput[shape], request))
            case "chapter":
                return chapterContent(write, await writeStage(job, reading, book, stage, redoOutput.chapter, request), item.machine.order, config.levels, resolver(book, ["arc"], new Map()))
            case "milestone": {
                const row = await writeStage(job, reading, book, stage, redoOutput.milestone, request)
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
                const row = await writeStage(job, reading, book, stage, redoOutput.sheet, request)
                return sheetContent(write, row.title, row.aliases, item.machine.order, item.kind as SheetKind, row, item.id)
            }
        }
    })()
    return draftOf(item.kind, content, { id: item.id, section: item.section, alerts: write.alerts(), target: item.target, options: item.options })
}
