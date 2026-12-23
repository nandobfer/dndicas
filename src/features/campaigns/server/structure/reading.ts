import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import type { z } from "zod"
import { resolveTarget, type WikiRecord } from "../../analysis/matching"
import { nameKey } from "../../journal/aliases"
import { entryLink } from "../../journal/links"
import { isSheet, STRUCTURE_LIMITS as L, type SheetKind, type StructureKind } from "../../structure/constants"
import type { StructureDraft } from "../../structure/merge"
import { evidenceOf, settleSegment, verifyQuote, type SourceFact } from "../../structure/provenance"
import { expandRefs, pickRefs, plainRefs, type RefBook, type RefKind, type RefTarget } from "../../structure/refs"
import { supportOutput, type AiPiece, type AiSegment, type AiSheet } from "../../structure/schema"
import { emptyContent, type Segment, type StructureContent } from "../../structure/types"
import type { StageRequest } from "./ai"
import { slices, type Block } from "./blocks"
import { supportInstructions, supportPrompt, type Context, type FactRow } from "./prompts"

/**
 * Leitura das fontes e escrita com origem conferida, comum à estruturação da campanha (DND-128) e à preparação de capítulos
 * (DND-129). Nada é gravado aqui.
 */

export type Fact = FactRow & SourceFact & { key: string; /** Texto da fonte em volta da citação. */ evidence: string }
/** Faz um pedido de uma etapa pelo trabalho em andamento. */
export type RunStage<S extends string> = <T extends z.ZodType>(stage: S, schema: T, request: StageRequest) => Promise<z.infer<T>>
/** O que uma rodada já sabe das fontes. */
export interface Reading {
    facts: Fact[]
    byCode: ReadonlyMap<string, Fact>
    /** Modo Fiel: trechos que a conferência achou nas fontes que citam. */
    supported: Set<string>
    context: Context
}

const SHARE = 45_000
/** Trechos por conferência do modo Fiel. */
const CLAIM_GROUP = 40
export const SHEET_REFS = ["npc", "character", "faction", "location", "item", "quest"] as const satisfies readonly RefKind[]
const size = (fact: FactRow) => fact.text.length + fact.name.length + fact.label.length + 20

/** Tarefas em paralelo até o limite do agente. Espera todas: o que ficou pronto é aproveitado mesmo se outra falhar. */
export async function lanes<T, R>(items: readonly T[], width: number, run: (item: T, i: number) => Promise<R>): Promise<R[]> {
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

/** Fatos de um pedido menor: os do mestre, os citados e os que falam destes nomes. */
export function share({ facts, context }: Reading, codes: ReadonlySet<string>, names: readonly string[], also: (fact: Fact) => boolean = () => false): Context {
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
export async function confirmed(run: RunStage<"check">, claims: readonly Claim[], evidence: ReadonlyMap<string, string>): Promise<string[]> {
    const out: string[] = []
    for (let at = 0; at < claims.length; at += CLAIM_GROUP) {
        const group = claims.slice(at, at + CLAIM_GROUP)
        const sources = new Map(group.flatMap((claim) => claim.codes.map((code) => [code, evidence.get(code)!] as const)))
        const { supported } = await run("check", supportOutput, { instructions: supportInstructions(), prompt: supportPrompt(sources, group) })
        out.push(...supported.flatMap((n) => group[n - 1]?.key ?? []))
    }
    return out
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
    if (reading.context.freedom !== "faithful") return output
    const claims = [...new Map([...segmentsIn(output), ...also(output)].map((row) => claimOf(reading, book, row)).map((claim) => [claim.key, claim])).values()].filter((claim) => claim.codes.length && claim.text && !reading.supported.has(claim.key))
    for (const key of await confirmed(run, claims, new Map(reading.facts.map((fact) => [fact.code, fact.evidence])))) reading.supported.add(key)
    return output
}

/** Pedaço que já termina com pontuação só precisa de um espaço antes do próximo. */
const CLOSED = /[.!?…,;:]["”’')\]*_]*$/

/** Transforma a resposta em trechos com origem e links conferidos, e lembra se algum código não existia. */
export function writer(reading: Reading, book: RefBook) {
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
        /** Um texto só, sem origem nem links. No modo Fiel, o que a IA diz que inventou sai antes de juntar. */
        flat: (rows: readonly AiPiece[], max: number) =>
            rows
                .flatMap((row) => (faithful && row.invented ? [] : [row.text.replace(/\s+/g, " ").trim()]))
                .filter(Boolean)
                .reduce((text, next) => (text ? `${text}${CLOSED.test(text) ? " " : "; "}${next}` : next), "")
                .slice(0, max),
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
    const base = { ...emptyContent(name.slice(0, L.title), order), aliases: aliases.filter((alias) => nameKey(alias) !== nameKey(name)).slice(0, L.aliases) }
    if (!sheet) return base
    const relations = sheet.relations.flatMap((row) => write.refs([row.to], SHEET_REFS, 1).map((id) => ({ id, label: row.label }))).filter((row) => row.id !== self)
    return {
        ...base,
        segments: write.segments(sheet.text),
        motivation: (kind === "npc" || kind === "faction") && sheet.motivation ? (write.segment(sheet.motivation)[0] ?? null) : null,
        location: sheet.location && kind === "npc" ? (write.refs([sheet.location], ["location"], 1).find((id) => id !== self) ?? null) : null,
        relations: relations.filter((row, i) => relations.findIndex((other) => other.id === row.id) === i).slice(0, L.relations),
        steps: kind === "quest" ? sheet.steps.map((step) => write.flat(step, L.step)).filter(Boolean).slice(0, L.steps) : [],
        reward: kind === "quest" ? write.flat(sheet.reward, L.reward) : "",
    }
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
