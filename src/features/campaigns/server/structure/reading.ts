import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import type { z } from "zod"
import { resolveTarget, type WikiRecord } from "../../analysis/matching"
import { nameKey } from "../../journal/aliases"
import { entryLink } from "../../journal/links"
import { isSheet, STRUCTURE_LIMITS as L, type SheetKind, type StructureKind } from "../../structure/constants"
import { CONTINUES } from "../../structure/coverage"
import type { StructureDraft } from "../../structure/merge"
import { evidenceOf, settleSegment, verifyQuote, type SourceFact } from "../../structure/provenance"
import { expandRefs, pickRefs, plainRefs, type RefBook, type RefKind, type RefTarget } from "../../structure/refs"
import { condenseOutput, splitLong, supportOutput, type AiPiece, type AiSegment, type AiSheet } from "../../structure/schema"
import { emptyContent, type Segment, type SourceRef, type StructureContent } from "../../structure/types"
import type { StageRequest } from "./ai"
import { slices, type Block } from "./blocks"
import { roomFor, type Budget } from "./capacity"
import { StageError } from "./job"
import { bookRows, condenseInstructions, condensePrompt, supportInstructions, supportPrompt, type Context, type FactRow } from "./prompts"
import { codesOf, condense, divide, lanes, partition, sizeOf, type AskCondensed } from "./split"

export { lanes } from "./split"

/**
 * Leitura das fontes e escrita com origem conferida, comum à estruturação da campanha (DND-128) e à preparação de capítulos
 * (DND-129). Nada é gravado aqui.
 */

export type Fact = FactRow & SourceFact & { key: string; interviewRef?: NonNullable<Segment["interviewRefs"]>[number]; /** Texto da fonte em volta da citação. */ evidence: string }
/** Faz um pedido de uma etapa pelo trabalho em andamento. */
export type RunStage<S extends string> = <T extends z.ZodType>(stage: S, schema: T, request: StageRequest) => Promise<z.infer<T>>
/** O que uma rodada já sabe das fontes. */
export interface Reading {
    facts: Fact[]
    byCode: ReadonlyMap<string, Fact>
    /** Modo Fiel: trechos que a conferência achou nas fontes que citam. */
    supported: Set<string>
    context: Context
    budget: Budget
    /** Pedidos ao mesmo tempo. */
    width: number
    /** O que nunca é resumido junto: o que o grupo sabe e o que só o mestre sabe. */
    apart?: (row: FactRow) => string
    /** Resumos já pagos nesta rodada, do maior para o menor. Cada linha traz os códigos do que resume. */
    digest?: readonly (() => Promise<FactRow[]>)[]
}

/** Trechos por conferência do modo Fiel. */
const CLAIM_GROUP = 40
export const SHEET_REFS = ["npc", "character", "faction", "location", "item", "quest"] as const satisfies readonly RefKind[]
/** Conta do histórico, que não mudou com a DND-161. */
const size = (fact: FactRow) => fact.text.length + fact.name.length + fact.label.length + 20

/** Só a preparação do histórico ainda escolhe fatos por espaço: cada bloco cede fatos por vez, para que o fim de um livro longo não suma. */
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

export const masterFacts = (text: string, label: string, from: number): Fact[] =>
    text
        .split(/\n\s*\n/)
        .flatMap((paragraph) => slices(paragraph.trim(), L.segment))
        .map((piece, i) => ({ code: `M${from + i + 1}`, kind: "mestre", name: "", text: piece.text.trim(), label, key: nameKey(piece.text), evidence: piece.text.trim(), origin: "master", sources: [] }))

/** Uma afirmação a conferir com o texto das fontes que ela cita. */
export interface Claim {
    key: string
    text: string
    codes: string[]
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

/** Pede resumos pela etapa em andamento. */
export const condenser =
    <S extends string>(run: RunStage<S>, stage: S): AskCondensed =>
    async (rows, max, divisible) =>
        (await run(stage, condenseOutput, { instructions: condenseInstructions(), prompt: condensePrompt(rows, max), divisible })).lines

/** Os fatos de onde saiu um trecho já escrito: quem diz é a citação guardada com ele. */
export function behind(facts: readonly Fact[]): (sources: readonly SourceRef[]) => string[] {
    const keyOf = (ref: SourceRef) => `${ref.materialId}:${nameKey(ref.quote)}`
    const byQuote = new Map<string, string[]>()
    for (const fact of facts) for (const key of fact.sources.map(keyOf)) byQuote.set(key, [...(byQuote.get(key) ?? []), fact.code])
    return (sources) => sources.flatMap((ref) => byQuote.get(keyOf(ref)) ?? [])
}

export interface Wanted {
    /** Fatos citados: vão inteiros sempre que couberem. */
    codes?: ReadonlySet<string>
    names?: readonly string[]
    also?: (fact: Fact) => boolean
}
/** O que interessa a um pedido menor: os do mestre e os citados; e os que falam destes nomes. Nada é cortado aqui. */
export function pertinent(facts: readonly Fact[], { codes = new Set(), names = [], also = () => false }: Wanted): { own: Fact[]; rest: Fact[] } {
    const keys = names.map(nameKey).filter((key) => key.length > 2)
    const own = facts.filter((fact) => (fact.origin === "master" && fact.code.startsWith("M")) || codes.has(fact.code))
    const held = new Set(own)
    return { own, rest: facts.filter((fact) => !held.has(fact) && (keys.some((key) => fact.key.includes(key)) || also(fact))) }
}

/** Os fatos de um pedido dentro do espaço dele: os específicos inteiros e o resto resumido, se preciso, com o que a rodada já pagou. */
export async function gather(reading: Reading, ask: AskCondensed, wanted: Wanted, room: number): Promise<Context> {
    const { own, rest } = pertinent(reading.facts, wanted)
    if (sizeOf(own) + sizeOf(rest) <= room) {
        const kept = new Set([...own, ...rest])
        return { ...reading.context, facts: reading.facts.filter((fact) => kept.has(fact)) }
    }
    const short = (rows: readonly FactRow[], space: number) => condense({ rows, room: space, budget: reading.budget, width: reading.width, ask, apart: reading.apart })
    const first = sizeOf(own) <= room * 0.8 ? own : await short(own, room * (rest.length ? 0.7 : 1))
    if (!rest.length) return { ...reading.context, facts: first }
    const left = room - sizeOf(first)
    const codes = new Set(rest.map((fact) => fact.code))
    let rows: FactRow[] = rest
    for (const level of reading.digest ?? []) {
        if (sizeOf(rows) <= left) break
        rows = (await level()).filter((row) => codesOf(row).some((code) => codes.has(code)))
    }
    return { ...reading.context, facts: [...first, ...(await short(rows, left))] }
}

/** Todos os fatos da rodada, no espaço de um pedido. */
export async function overview(reading: Reading, ask: AskCondensed, room: number): Promise<Context> {
    let rows: FactRow[] = reading.facts
    for (const level of reading.digest ?? []) {
        if (sizeOf(rows) <= room) break
        rows = await level()
    }
    return { ...reading.context, facts: await condense({ rows, room, budget: reading.budget, width: reading.width, ask, apart: reading.apart }) }
}

/** Texto já escrito (a história, os capítulos, o diário) no espaço de outro pedido. As linhas com `mark` são resumidas à parte e continuam com ela. */
export async function shorten(reading: Pick<Reading, "budget" | "width">, ask: AskCondensed, text: string, room: number, mark = ""): Promise<string> {
    if (text.length <= room) return text
    const lines = text.split("\n").filter((row) => row.trim())
    const rows = lines.flatMap((row) => slices(row, L.segment).map((piece) => ({ text: piece.text.trim(), from: row })))
    const from = new Map(rows.map((row, i) => [`P${i + 1}`, row.from]))
    const marked = (row: FactRow) => Boolean(mark) && from.get(codesOf(row)[0]!)!.includes(mark)
    const short = await condense({ rows: rows.map((row, i) => ({ code: `P${i + 1}`, kind: "texto", name: "", text: row.text, label: "" })), room, budget: reading.budget, width: reading.width, ask, apart: (row) => String(marked(row)) })
    return short.map((row) => (marked(row) && !row.text.includes(mark) ? `${row.text}${mark}` : row.text)).join("\n")
}

/** A lista de nomes de um pedido. Se não couber, perde primeiro os papéis e depois quem não tem a ver com o pedido; os códigos não mudam. */
export function listFor(book: RefBook, notes: ReadonlyMap<string, string>, room: number, near: (target: RefTarget) => boolean = () => true): string {
    const full = bookRows(book, notes)
    if (full.length <= room) return full
    const names = bookRows(book)
    if (names.length <= room) return names
    const some = bookRows({ ...book, rows: book.rows.filter((row) => near(row.target)) })
    if (some.length > room) throw new StageError("size", true)
    return some
}
/** Parte de um pedido que a lista de nomes pode ocupar. */
export const listRoom = (budget: Budget) => Math.floor(budget.total * 0.3)
export const mentionedIn = (...texts: string[]) => {
    const key = nameKey(texts.join("\n"))
    return (target: Pick<RefTarget, "title">) => key.includes(nameKey(target.title))
}

/** Pergunta à IA, em grupos, que afirmações o texto das fontes sustenta. Devolve as chaves das confirmadas. */
export async function confirmed(run: RunStage<"check">, claims: readonly Claim[], evidence: ReadonlyMap<string, string>, { budget, width }: Pick<Reading, "budget" | "width">, brief: ReadonlyMap<string, string> = evidence): Promise<string[]> {
    const instructions = supportInstructions()
    const room = roomFor(budget, budget.facts, instructions)
    const weigh = (claim: Claim, sources: ReadonlyMap<string, string>) => claim.text.length + 40 + claim.codes.reduce((sum, code) => sum + (sources.get(code)?.length ?? 0) + code.length * 2 + 6, 0)
    // Trecho que resume fontes demais: primeiro só com as citações; se ainda não couber, uma parte das fontes que o sustente basta.
    const pieces = claims.flatMap((claim) => {
        if (weigh(claim, evidence) <= room) return [{ claim, sources: evidence }]
        if (weigh(claim, brief) <= room) return [{ claim, sources: brief }]
        return partition(claim.codes, (code) => (brief.get(code)?.length ?? 0) + code.length * 2 + 6, room - claim.text.length - 40, Infinity).map((codes) => ({ claim: { ...claim, codes }, sources: brief }))
    })
    const groups = partition(pieces, (piece) => weigh(piece.claim, piece.sources), room, CLAIM_GROUP)
    const found = await lanes(groups, width, async (group) =>
        (
            await divide(group, async (part, divisible) => {
                const sources = new Map(part.flatMap(({ claim, sources }) => claim.codes.map((code) => [code, sources.get(code)!] as const)))
                const { supported } = await run("check", supportOutput, { instructions, prompt: supportPrompt(sources, part.map((piece) => piece.claim)), divisible })
                return supported.flatMap((n) => part[n - 1]?.claim.key ?? [])
            })
        ).flat(),
    )
    return [...new Set(found.flat())]
}

/** O que o trecho afirma e em que fatos se apoia, já com nomes no lugar dos códigos daquele pedido. */
function claimOf({ byCode }: Reading, book: RefBook, row: AiSegment): Claim {
    const text = plainRefs(row.text, book)
    const codes = row.invented ? [] : [...new Set(row.cites.map((code) => code.trim().toUpperCase()))].filter((code) => byCode.has(code))
    return { key: JSON.stringify([text, codes]), text, codes }
}
/** No modo Fiel, citar um fato que existe não basta: o trecho precisa ter passado pela conferência. */
export const stands = (reading: Reading, book: RefBook, row: AiSegment) => reading.context.freedom !== "faithful" || reading.supported.has(claimOf(reading, book, row).key)

const segmentsIn = (value: unknown): AiSegment[] => (Array.isArray(value) ? value.flatMap(segmentsIn) : value && typeof value === "object" ? ("cites" in value ? [value as AiSegment] : Object.values(value).flatMap(segmentsIn)) : [])

/** Uma etapa de escrita. No modo Fiel, outro pedido confere cada trecho com o texto das fontes antes de alguém usar a resposta. */
export async function writeStage<S extends string, T extends z.ZodType>(run: RunStage<S | "check">, reading: Reading, book: RefBook, stage: S, schema: T, request: StageRequest, also: (output: z.infer<T>) => AiSegment[] = () => []): Promise<z.infer<T>> {
    const output = await run(stage, schema, request)
    await checkRows(run, reading, book, [...segmentsIn(output), ...also(output)])
    return output
}

/** Modo Fiel: confere com o texto das fontes o que ainda não foi conferido nesta rodada. Quem passou responde em `stands`. */
export async function checkRows(run: RunStage<"check">, reading: Reading, book: RefBook, rows: readonly AiSegment[]): Promise<void> {
    if (reading.context.freedom !== "faithful") return
    const claims = [...new Map(rows.map((row) => claimOf(reading, book, row)).map((claim) => [claim.key, claim])).values()].filter((claim) => claim.codes.length && claim.text && !reading.supported.has(claim.key))
    const [evidence, brief] = [new Map(reading.facts.map((fact) => [fact.code, fact.evidence])), new Map(reading.facts.map((fact) => [fact.code, fact.sources[0]?.quote || fact.evidence]))]
    for (const key of await confirmed(run, claims, evidence, reading, brief)) reading.supported.add(key)
}

/** Pedaço que já termina com pontuação só precisa de um espaço antes do próximo. */
const CLOSED = /[.!?…,;:]["”’')\]*_]*$/

/** Fatos citados por um trecho que ficou no texto final. */
export interface Cited {
    codes: string[]
    text: string
}

/** Transforma a resposta em trechos com origem e links conferidos, e lembra se algum código não existia. */
export function writer(reading: Reading, book: RefBook) {
    let unknown = false
    const cited: Cited[] = []
    const faithful = reading.context.freedom === "faithful"
    const segment = (row: AiSegment): Segment[] => {
        const { text, unknown: lost } = expandRefs(row.text, book)
        if (lost.length) unknown = true
        const settled = settleSegment({ text, cites: row.cites, invented: row.invented }, reading.byCode)
        // No modo fiel, o que não tem fonte não entra, mesmo que a IA insista.
        if (!text || (faithful && (settled.origin === "ai" || !stands(reading, book, row)))) return []
        const codes = row.invented ? [] : row.cites.map((code) => code.trim().toUpperCase()).filter((code) => reading.byCode.has(code))
        if (codes.length) {
            cited.push({ codes, text })
            const refs = [...new Set(codes)].flatMap(code => reading.byCode.get(code)?.interviewRef ?? [])
            if (refs.length) settled.interviewRefs = refs
        }
        return [settled]
    }
    return {
        segment,
        segments: (rows: readonly AiSegment[]) => rows.flatMap(segment),
        /** Um texto só, sem origem nem links. No modo Fiel, o que a IA diz que inventou sai antes de juntar. */
        flat: (rows: readonly AiPiece[], max = Infinity) =>
            rows
                .flatMap((row) => (faithful && row.invented ? [] : [row.text.replace(/\s+/g, " ").trim()]))
                .filter(Boolean)
                .reduce((text, next) => (text ? `${text}${CLOSED.test(text) ? " " : "; "}${next}` : next), "")
                .slice(0, max),
        clauses: (rows: readonly AiSegment[]) => rows.flatMap((row) => segment(row).map((settled) => ({ ...settled, id: randomUUID() as string }))),
        refs: (codes: readonly string[], kinds: readonly RefKind[], max = Infinity) => {
            const picked = pickRefs(codes, book, kinds)
            if (picked.unknown.length) unknown = true
            return picked.ids.slice(0, max)
        },
        cited,
        miss: () => void (unknown = true),
        alerts: (): StructureDraft["alerts"] => (unknown ? ["reference"] : []),
    }
}
export type Writer = ReturnType<typeof writer>

export const plain = (reading: Reading, book: RefBook, rows: readonly AiSegment[]) => rows.flatMap((row) => (stands(reading, book, row) ? [plainRefs(row.text, book)] : [])).join(" ")
export const newId = (kind: StructureKind) => (isSheet(kind) ? String(new mongoose.Types.ObjectId()) : randomUUID())
export const draftOf = (kind: StructureKind, content: StructureContent, over: Partial<StructureDraft> = {}): StructureDraft => ({ id: null, kind, section: null, content, alerts: [], target: isSheet(kind) ? "new" : null, options: [], ...over })

export const target = (id: string, kind: StructureKind | "character", title: string): RefTarget => ({ id, kind: kind as RefKind, title, href: kind === "character" || isSheet(kind) ? entryLink(kind as SheetKind, id) : null })
export const REFERABLE = new Set<string>(SHEET_REFS)
export const fromRecord = (record: WikiRecord): RefTarget => ({ ...target(record.entry?.id ?? record.id, record.kind as SheetKind, record.title), ...(record.entry ? {} : { href: null }) })

export interface Member {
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
export function settleCast(cast: { kind: string; name: string; aliases: string[]; claimed: string | null }[], records: readonly WikiRecord[]): { target: string | null; options: string[] }[] {
    const count = new Map<string, number>()
    const slot = (row: { kind: string; name: string }) => `${row.kind}:${nameKey(row.name)}`
    for (const row of cast) count.set(slot(row), (count.get(slot(row)) ?? 0) + 1)
    return cast.map((row) => {
        const found = resolveTarget(row, records.filter((record) => record.kind === row.kind || (row.kind === "npc" && record.kind === "character")))
        return count.get(slot(row))! > 1 ? { target: null, options: found.target && found.target !== "new" ? [found.target, ...found.options] : found.options } : found
    })
}

export function sheetContent(write: Writer, name: string, aliases: string[], order: number, kind: string, sheet: AiSheet | undefined, self: string): StructureContent {
    const base = { ...emptyContent(name.slice(0, L.title), order), aliases: aliases.filter((alias) => nameKey(alias) !== nameKey(name)) }
    if (!sheet) return base
    const relations = sheet.relations.flatMap((row) => write.refs([row.to], SHEET_REFS, 1).map((id) => ({ id, label: row.label }))).filter((row) => row.id !== self)
    // O que não couber na motivação continua no texto.
    const [motivation, ...more] = (kind === "npc" || kind === "faction") && sheet.motivation ? splitLong(sheet.motivation) : []
    return {
        ...base,
        segments: write.segments([...sheet.text, ...more]),
        motivation: motivation ? (write.segment(motivation)[0] ?? null) : null,
        location: sheet.location && kind === "npc" ? (write.refs([sheet.location], ["location"], 1).find((id) => id !== self) ?? null) : null,
        relations: relations.filter((row, i) => relations.findIndex((other) => other.id === row.id) === i),
        steps: kind === "quest" ? sheet.steps.flatMap((step) => slices(write.flat(step), L.step).map((piece) => piece.text.trim())) : [],
        reward: kind === "quest" ? write.flat(sheet.reward) : "",
    }
}

const chunks = <T,>(rows: readonly T[], size: number) => Array.from({ length: Math.ceil(rows.length / size) }, (_, i) => rows.slice(i * size, (i + 1) * size))
/** Ficha maior do que o diário aceita vira mais de uma, ligadas entre si. `next` dá o id de cada continuação. */
export function sheetPages(content: StructureContent, self: string, next: (title: string) => string): { id: string; content: StructureContent }[] {
    const texts = partition(content.segments, (row) => row.text.length + 2, L.sheet, L.segments)
    // Duas vagas para as ligações entre as páginas.
    const [relations, aliases, steps, rewards] = [chunks(content.relations, L.relations - 2), chunks(content.aliases, L.aliases), chunks(content.steps, L.steps), slices(content.reward, L.reward).map((piece) => piece.text.trim())]
    const count = Math.max(1, texts.length, relations.length, aliases.length, steps.length, rewards.length)
    if (count === 1) return [{ id: self, content }]
    const titleOf = (i: number) => (i ? `${content.title.slice(0, L.title - 20)} (continuação${count > 2 ? ` ${i}` : ""})` : content.title)
    const ids = Array.from({ length: count }, (_, i) => (i ? next(titleOf(i)) : self))
    return ids.map((id, i) => ({
        id,
        content: {
            ...(i ? emptyContent(titleOf(i), content.order) : content),
            segments: texts[i] ?? [],
            relations: [...(relations[i] ?? []), ...(i ? [{ id: self, label: CONTINUES }] : [{ id: ids[1]!, label: "continua em" }])],
            aliases: aliases[i] ? [...aliases[i]] : [],
            steps: steps[i] ? [...steps[i]] : [],
            reward: rewards[i] ?? "",
        },
    }))
}

export type Resolve = (code: string) => string | null
/** Código ou título: dentro da mesma resposta os itens novos ainda não têm código. */
export const resolver =
    (book: RefBook, kinds: readonly RefKind[], titles: ReadonlyMap<string, string>): Resolve =>
    (code) => {
        const clean = code.replace(/^\[\[|(?:\|.*)?\]\]$/g, "")
        const found = book.get(clean)
        return found && kinds.includes(found.kind) ? found.id : (titles.get(nameKey(clean)) ?? null)
    }
