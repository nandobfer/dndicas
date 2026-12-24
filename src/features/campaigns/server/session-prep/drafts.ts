import { randomUUID } from "node:crypto"
import { resolveTarget } from "../../analysis/matching"
import { nameKey } from "../../journal/aliases"
import type { JournalCatalogKind } from "../../journal/constants"
import type { PrepContext } from "../../models/session-prep"
import { PREP_LIMITS as L, type PrepAlert } from "../../session-prep/constants"
import type { AiClue, AiEncounter, AiNpc, AiReward, PrepContent, PrepContentOf, PrepRef } from "../../session-prep/schema"
import { emptyBlock, sameRef, type BlockDraft, type PrepTrace } from "../../session-prep/types"
import { sourceKey, uniqueSources } from "../../structure/provenance"
import { plainRefs, type RefBook, type RefKind } from "../../structure/refs"
import { hasCoins } from "../../rewards/rules"
import type { AiSegment } from "../../structure/schema"
import type { Segment } from "../../structure/types"
import { continued, textPages } from "../chapters/stages"
import { loadRecords } from "../analysis/records"
import { catalogByName } from "../journal/catalog"
import { writer, type Reading } from "../structure/reading"
import { partition } from "../structure/split"

/** Da resposta da IA para o bloco do roteiro (DND-130), com origem, links e referências conferidos aqui. */

export const codeIn = (code: string) => code.replace(/^\[\[|(?:\|.*)?\]\]$/g, "").trim()
const PEOPLE = ["npc", "character", "faction"] as const satisfies readonly RefKind[]
const LEADS = [...PEOPLE, "location", "item", "quest", "clue", "secret", "encounter"] as const satisfies readonly RefKind[]
const HIDDEN: ReadonlySet<RefKind> = new Set(["clue", "secret", "encounter"])

/** O que é lido aos jogadores não cita pista, segredo nem encontro, mesmo que a IA insista. */
export const aloudBook = (book: RefBook): RefBook => ({
    ...book,
    get: (code) => {
        const target = book.get(code)
        return target && HIDDEN.has(target.kind) ? undefined : target
    },
})

export interface Names {
    /** Todas as fichas da campanha: a cena pode nomear quem não estava no contexto do pedido. */
    records: { id: string; kind: string; names: string[] }[]
    catalog: Awaited<ReturnType<typeof catalogByName>>
    /** Modo Fiel: só entra na cena quem as fontes ou a campanha conhecem. */
    allowed: (name: string) => boolean
}
export async function loadNames(campaignId: string, context: PrepContext, reading: Reading, names: readonly string[]): Promise<Names> {
    const faithful = reading.context.freedom === "faithful"
    const [records, catalog] = await Promise.all([loadRecords(campaignId, null), catalogByName([...names])])
    return {
        records: [
            ...records.flatMap((record) => (record.entry ? [{ id: record.entry.id, kind: record.kind, names: record.names }] : [])),
            ...context.records.flatMap((record) => (record.kind === "encounter" && record.entryId ? [{ id: record.entryId, kind: record.kind, names: [record.title] }] : [])),
        ],
        catalog,
        allowed: (name) => !faithful || reading.facts.some((fact) => fact.key.includes(nameKey(name))),
    }
}

const CATALOG: Partial<Record<string, JournalCatalogKind>> = { Monstro: "monster", Item: "item" }
const catalogRef = (href: string): PrepRef | null => {
    const [, type, id] = /:([^:]+):([a-f0-9]{24})$/.exec(decodeURIComponent(href)) ?? []
    const kind = CATALOG[type ?? ""]
    return kind && id ? { type: "catalog", kind, id } : null
}

interface Found {
    title: string
    ref: PrepRef | null
    alerts: PrepAlert[]
}
/** De quem se fala: um código da lista, o registro da campanha com este nome, a definição do catálogo ou só o nome. */
export function identify(raw: string, book: RefBook, { records, catalog }: Names, kinds: readonly RefKind[], from: JournalCatalogKind | null): Found {
    const coded = book.get(codeIn(raw))
    if (coded && (kinds.includes(coded.kind) || coded.kind === "block")) return { title: coded.title.slice(0, L.title), ref: coded.href ? { type: "entry", id: coded.id } : null, alerts: [] }
    const title = plainRefs(raw, book).slice(0, L.title)
    const { target, options } = resolveTarget({ name: title, aliases: [], claimed: null }, records.filter((record) => kinds.includes(record.kind as RefKind)))
    if (target && target !== "new") return { title, ref: { type: "entry", id: target }, alerts: [] }
    const definitions = from ? (catalog.get(nameKey(title)) ?? []).flatMap((row) => catalogRef(row.href) ?? []).filter((ref) => ref.type === "catalog" && ref.kind === from) : []
    if (definitions.length === 1) return { title, ref: definitions[0]!, alerts: [] }
    return { title, ref: null, alerts: definitions.length || options.length ? ["ambiguous"] : [] }
}

const RANK = ["ai", "master", "material"]
/** O mesmo texto apoiado em origens diferentes aparece uma vez, com todas elas: o limite por trecho vale para cada resposta, não para a soma. */
function gathered<T extends Segment>(rows: readonly T[]): T[] {
    const out = new Map<string, T>()
    for (const row of rows) {
        const old = out.get(row.text)
        out.set(row.text, old ? { ...old, origin: RANK.indexOf(row.origin) > RANK.indexOf(old.origin) ? row.origin : old.origin, sources: uniqueSources([...old.sources, ...row.sources], Infinity) } : row)
    }
    return [...out.values()]
}

type Pages = ReturnType<typeof textPages>
const chunks = <T,>(rows: readonly T[], max: number) => partition(rows, () => 0, 1, max)
const LISTS = { checks: L.checks, participants: L.participants, items: L.items }
/** O bloco e as continuações dele, do mesmo tipo: um texto ou uma lista maior do que ele aceita segue no próximo. */
function blockPages(content: PrepContent, over: ReadonlyMap<string, Pages>, trace: readonly PrepTrace[]): Pick<BlockDraft, "content" | "trace">[] {
    const own = content as unknown as Record<string, unknown>
    const lists = Object.entries(LISTS).flatMap(([key, max]) => (Array.isArray(own[key]) ? [[key, chunks(own[key], max)] as const] : []))
    const count = Math.max(1, ...[...over.values()].map((pages) => pages.length + 1), ...lists.map(([, pages]) => pages.length))
    return Array.from({ length: count }, (_, i) => {
        const listed = Object.fromEntries(lists.map(([key, pages]) => [key, pages[i] ?? []]))
        if (!i) return { content: { ...content, ...listed } as PrepContent, trace: [...trace] }
        const base = emptyBlock(content.kind === "pace" ? "notes" : content.kind, continued(content.title, L.title, i))
        const fields = [...over].flatMap(([field, pages]) => (pages[i - 1] ? [{ field, rows: pages[i - 1]! }] : []))
        return {
            content: { ...base, ...(content.kind === "encounter" ? { type: content.type } : {}), ...listed, ...Object.fromEntries(fields.map(({ field, rows }) => [field, rows.map((row) => row.text).join("\n\n")])) } as PrepContent,
            trace: [...fields.flatMap(({ field, rows }) => rows.map((row) => ({ ...row, field }))), ...trace.filter((row) => row.field === "checks" && ((listed.checks ?? []) as { text: string }[]).some((check) => check.text === row.text))],
        }
    })
}

/** Escreve um bloco, juntando os trechos com origem e os avisos. */
export function blockWriter(reading: Reading, book: RefBook) {
    const write = writer(reading, book)
    const trace: PrepTrace[] = []
    const alerts = new Set<PrepAlert>()
    const over = new Map<string, Pages>()
    const texts = (field: string, rows: readonly AiSegment[], max: number) => {
        const [first = [], ...rest] = textPages(gathered(write.segments(rows)), max)
        if (rest.length) over.set(field, rest)
        trace.push(...first.map((segment) => ({ ...segment, field })))
        return first.map((segment) => segment.text).join("\n\n")
    }
    const warnings = () => [...(write.alerts().length ? (["reference"] as const) : []), ...alerts]
    return {
        write,
        trace,
        warnings,
        /** Cada linha é um item; a longa demais vira mais de um. */
        list: (field: string, rows: readonly AiSegment[], max: number) =>
            rows.flatMap((row) =>
                textPages(write.segments([row]), max).map((page) => {
                    trace.push(...page.map((segment) => ({ ...segment, field })))
                    return page.map((segment) => segment.text).join("\n\n")
                }),
            ),
        text: (rows: readonly AiSegment[]) => texts("text", rows, L.text),
        field: (key: string, rows: readonly AiSegment[]) => texts(key, rows, L.field),
        /** O campo inteiro, para quem ainda vai juntar outros textos a ele antes de dividir. */
        whole: (key: string, rows: readonly AiSegment[]) => texts(key, rows, Infinity),
        found: (found: Found) => {
            for (const alert of found.alerts) alerts.add(alert)
            return found
        },
        done: (content: PrepContent, sceneId: string | null, is: string | null = null): BlockDraft[] => blockPages(content, over, trace).map((page, i) => ({ ...page, is: i ? null : is, sceneId, alerts: warnings() })),
    }
}
export type BlockWriter = ReturnType<typeof blockWriter>

type Way = PrepContentOf<"clue">["ways"][number]
export function wayOf(out: BlockWriter, book: RefBook, row: AiSegment & { via: string | null }, sceneId: string | null): Way[] {
    const id = row.via ? out.write.refs([codeIn(row.via)], LEADS, 1)[0] : undefined
    const source = id && book.rows.find(({ target }) => target.id === id)?.target.href ? ({ type: "entry", id } as const) : null
    return out.list("ways", [row], L.row).map((text) => ({ id: randomUUID(), text, source, sceneId }))
}

export interface Place {
    reading: Reading
    book: RefBook
    names: Names
    sceneId: string | null
}
const ownBlock = (book: RefBook, code: string | null) => {
    const target = code ? book.get(codeIn(code)) : undefined
    return target?.kind === "block" ? target.id : null
}

export function npcDraft({ reading, book, names, sceneId }: Place, row: AiNpc): BlockDraft[] {
    const out = blockWriter(reading, book)
    const { title, ref } = out.found(identify(row.name, book, names, PEOPLE, "monster"))
    const { field } = out
    return out.done({ kind: "npc", title, ref, objective: field("objective", row.objective), knows: field("knows", row.knows), hides: field("hides", row.hides), attitude: field("attitude", row.attitude), play: field("play", row.play) }, sceneId, ownBlock(book, row.is))
}
/** Os textos vêm inteiros: a pista ainda pode ganhar os de outra resposta, e `splitClue` divide no fim. */
export function clueDraft({ reading, book, names, sceneId }: Place, row: AiClue): BlockDraft[] {
    const out = blockWriter(reading, book)
    const { title, ref } = out.found(identify(row.name, book, names, ["clue", "secret"], null))
    return out.done({ kind: "clue", title, ref, important: row.important, truth: out.whole("truth", row.truth), reveals: out.whole("reveals", row.reveals), ways: row.ways.flatMap((way) => wayOf(out, book, way, sceneId)) }, sceneId, ownBlock(book, row.is))
}
export function encounterDraft({ reading, book, names, sceneId }: Place, row: AiEncounter): BlockDraft[] {
    const out = blockWriter(reading, book)
    const { title, ref } = identify(row.name, book, names, ["encounter"], null)
    const participants = row.participants.flatMap((person) => {
        const found = identify(person.who, book, names, PEOPLE, "monster")
        if (!found.title || (found.ref?.type !== "entry" && !names.allowed(found.title))) return []
        out.found(found)
        return [{ id: randomUUID() as string, name: found.title, ref: found.ref, count: person.count, role: plainRefs(person.role, book).slice(0, L.row) }]
    })
    const { field } = out
    return out.done(
        {
            ...emptyBlock("encounter", title),
            ref,
            type: row.type,
            participants,
            objective: field("objective", row.objective),
            terrain: field("terrain", row.terrain),
            checks: out.list("checks", row.checks, L.row).map((text) => ({ id: randomUUID(), text })),
            strategies: field("strategies", row.strategies),
            escape: field("escape", row.escape),
            surrender: field("surrender", row.surrender),
            effects: field("effects", row.effects),
        },
        sceneId,
        ownBlock(book, row.is),
    )
}
export function rewardDraft({ reading, book, names, sceneId }: Place, row: AiReward): BlockDraft[] {
    const out = blockWriter(reading, book)
    const items = row.items.flatMap((item) => {
        // Documento e prêmio narrativo não são itens do catálogo de regras.
        const found = identify(item.who, book, names, ["item"], item.type === "document" || item.type === "narrative" ? null : "item")
        if (!found.title || (found.ref?.type !== "entry" && !names.allowed(found.title))) return []
        out.found(found)
        // Só o mestre liga um documento: pelo nome, duas cartas diferentes cairiam no mesmo registro.
        return [{ id: randomUUID() as string, name: found.title, ref: item.type === "document" ? null : found.ref, count: item.count, type: item.type }]
    })
    return out.done({ kind: "reward", title: identify(row.name, book, names, ["item"], null).title, text: out.text(row.text), items, ...(hasCoins(row.coins) ? { coins: row.coins } : {}) }, sceneId, ownBlock(book, row.is))
}

/** Os nomes que o catálogo de regras pode conhecer. */
export const namesIn = (rows: { npcs?: readonly AiNpc[]; encounters?: readonly AiEncounter[]; rewards?: readonly AiReward[] }) => [...(rows.npcs ?? []).map((row) => row.name), ...(rows.encounters ?? []).flatMap((row) => row.participants.map((person) => person.who)), ...(rows.rewards ?? []).flatMap((row) => row.items.map((item) => item.who))]

const CLUE_TEXTS = ["truth", "reveals"] as const
const textOf = (rows: readonly PrepTrace[]) => rows.map((row) => row.text).join("\n\n")
/**
 * Os trechos de um campo da pista, com o que a outra versão acrescenta. Na mesma cena, uma continua a outra e tudo entra. Cada cena reconta
 * a pista com as palavras dela: de outra cena, só entra o que vem de uma origem que ainda não estava ali.
 */
function clueText(first: BlockDraft, draft: BlockDraft, field: string): PrepTrace[] {
    const [own, others] = [first, draft].map((row) => row.trace.filter((segment) => segment.field === field)) as [PrepTrace[], PrepTrace[]]
    const known = new Set(own.flatMap((row) => row.sources.map(sourceKey)))
    const fresh = (row: PrepTrace) => (row.sources.length ? row.sources.some((ref) => !known.has(sourceKey(ref))) : row.origin !== "ai" && !own.some((old) => old.text.includes(row.text)))
    const next = (row: PrepTrace) => fresh(row) || (first.sceneId === draft.sceneId && !own.some((old) => old.text.includes(row.text)))
    return gathered(own.length ? [...own, ...others.filter(next)] : others)
}
/** A mesma pista em duas cenas é uma só, com um caminho em cada. */
export function joinClues(drafts: readonly BlockDraft[]): BlockDraft[] {
    const out: BlockDraft[] = []
    for (const draft of drafts) {
        const { content } = draft
        const at = content.kind === "clue" ? out.findIndex((row) => row.content.kind === "clue" && ((row.content.ref && sameRef(row.content.ref, content.ref)) || nameKey(row.content.title) === nameKey(content.title))) : -1
        const first = out[at]
        if (!first || content.kind !== "clue" || first.content.kind !== "clue") {
            out.push(draft)
            continue
        }
        const ways = [...first.content.ways, ...content.ways.filter((way) => !(first.content as PrepContentOf<"clue">).ways.some((other) => nameKey(other.text) === nameKey(way.text)))]
        const [truth, reveals] = CLUE_TEXTS.map((field) => clueText(first, draft, field)) as [PrepTrace[], PrepTrace[]]
        out[at] = {
            ...first,
            is: first.is ?? draft.is,
            content: { ...first.content, ref: first.content.ref ?? content.ref, important: first.content.important || content.important, truth: textOf(truth), reveals: textOf(reveals), ways },
            trace: [...truth, ...reveals, ...[...first.trace, ...draft.trace].filter((row) => row.field === "ways")],
            alerts: [...new Set([...first.alerts, ...draft.alerts])],
        }
    }
    return out
}

/** Uma pista com mais texto ou mais caminhos do que um bloco aceita continua em outro. */
export function splitClue(draft: BlockDraft): BlockDraft[] {
    const { content } = draft
    if (content.kind !== "clue") return [draft]
    const ways = chunks(content.ways, L.ways)
    const texts = CLUE_TEXTS.map((field) => textPages(draft.trace.filter((row) => row.field === field), L.field).map((rows) => rows.map((row) => ({ ...row, field }))))
    const caught = draft.trace.filter((row) => row.field === "ways")
    return Array.from({ length: Math.max(1, ways.length, ...texts.map((pages) => pages.length)) }, (_, i): BlockDraft => {
        const [truth, reveals] = texts.map((pages) => pages[i] ?? []) as [PrepTrace[], PrepTrace[]]
        const page = { truth: textOf(truth), reveals: textOf(reveals), ways: ways[i] ?? [] }
        if (!i) return { ...draft, content: { ...content, ...page }, trace: [...truth, ...reveals, ...caught] }
        return { is: null, sceneId: draft.sceneId, content: { ...emptyBlock("clue", continued(content.title, L.title, i)), ...page }, trace: [...truth, ...reveals, ...caught.filter((row) => page.ways.some((way) => way.text === row.text))], alerts: [] }
    })
}
