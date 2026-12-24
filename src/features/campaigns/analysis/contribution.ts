import { mergeAliases, nameKey, type JournalAlias } from "../journal/aliases"
import { parseMarkdown } from "../journal/blocks"
import { JOURNAL_LIMITS as L, type JournalEntryKind, type JournalEntryStatus } from "../journal/constants"
import { detailsOf, emptyDetails, type JournalDetails } from "../journal/details"
import { coversRelation, isPlainRelation, relationKey, relationOf, sameRelation, type JournalRelation } from "../journal/relations"
import { capSources, sourceKey } from "../journal/sources"
import type { JournalSource } from "../models/journal"
import { appendText, mergeSteps, type WikiDetails } from "./wiki"

/**
 * O que uma proposta aprovada acrescentou à entrada (DND-132). Guardar a contribuição permite corrigir ou retirar exatamente aquele
 * trecho, sem acrescentar o texto de novo e sem desfazer o que o mestre ou outra sessão mudou depois. Módulo puro.
 */
export interface EntryFields {
    kind: JournalEntryKind
    title: string
    body: string
    status: JournalEntryStatus | null
    aliases: JournalAlias[]
    relations: JournalRelation[]
    attachments: string[]
    sources: JournalSource[]
    timeline: { order: number; label: string } | null
    details: JournalDetails | null
    happened: boolean
}

/** A proposta com os nomes já resolvidos para entradas. */
export interface Addition {
    /** `null`: a entrada mantém o título. */
    title: string | null
    mode: "append" | "replace"
    text: string
    status: JournalEntryStatus | null
    aliases: JournalAlias[]
    relations: JournalRelation[]
    attachments: string[]
    sources: JournalSource[]
    timeline: { order: number; label: string } | null
    details: WikiDetails | null
    happened: boolean
}

/** Campos de um valor só: uma sessão antiga não troca o que uma posterior já mudou. */
export const SINGLE_FIELDS = ["status", "holder", "location", "bond"] as const
export type SingleField = (typeof SINGLE_FIELDS)[number]
type Swap<T> = { before: T; after: T }
export interface Contribution {
    /** Trecho exato no corpo; vazio quando o texto já estava lá. */
    text: string
    /** O corpo que a substituição tirou. */
    replaced?: string
    title?: Swap<string>
    status?: Swap<JournalEntryStatus | null>
    holder?: Swap<string | null>
    location?: Swap<string | null>
    bond?: Swap<string>
    steps?: { added: string[]; done: string[] }
    aliases: string[]
    /** Pela identidade da relação; nas de antes da DND-139, o destino. */
    relations: string[]
    /** As mesmas relações como entraram. Ausente nas contribuições de antes da DND-139. */
    ties?: JournalRelation[]
    attachments: string[]
    sources: string[]
    timeline?: { order: number; label: string }
    /** A marca "Já aconteceu" veio desta proposta. */
    happened?: true
}

/**
 * Onde está o trecho aprovado, ou -1. A aprovação o grava uma vez e num parágrafo próprio: repetido, não dá para saber qual é o dela; no
 * meio de outra frase, já é texto do mestre.
 */
function placeOf(body: string, text: string): number {
    const at = text ? body.indexOf(text) : -1
    if (at < 0 || at !== body.lastIndexOf(text)) return -1
    return /(^|\n[ \t]*\n)\s*$/.test(body.slice(0, at)) && /^\s*($|\n[ \t]*\n)/.test(body.slice(at + text.length)) ? at : -1
}

const blocksOf = (text: string) => text.split(/\n[ \t]*\n/).map((block) => block.trim()).filter(Boolean)

type Title = { start: number; depth: number; title: string }
/** Títulos dos últimos textos lidos: a revisão relê as mesmas versões a cada consulta, e ler a árvore de todas custa caro. */
const READ_LIMIT = 200
const read = new Map<string, Title[]>()

/** Os títulos que abrem seção no texto. Um `#` dentro de código ou citação não abre. */
function titlesIn(body: string): Title[] {
    const known = read.get(body)
    if (known) return known
    // Sem uma linha que comece por `#`, `=` ou `-`, não há título.
    const nodes = /^ {0,3}[#=-]/m.test(body) ? (parseMarkdown(body).children ?? []) : []
    const titles = nodes.flatMap(({ type, depth = 0, position }) => {
        const [start = 0, end = 0] = [position?.start.offset, position?.end.offset]
        return type === "heading" ? [{ start, depth, title: body.slice(start, end) }] : []
    })
    if (read.size >= READ_LIMIT) read.delete(read.keys().next().value!)
    read.set(body, titles)
    return titles
}

/** Os títulos em volta do trecho que está em `at`, e os que o contêm, do mais alto ao da própria seção. */
function titlesAround(body: string, at: number) {
    const titles = titlesIn(body)
    const above = titles.filter(({ start }) => start < at)
    // Do trecho para cima, só contém o texto o título mais alto que o último encontrado.
    const sections: Title[] = []
    for (const title of above.toReversed()) if (title.depth < (sections[0]?.depth ?? Infinity)) sections.unshift(title)
    const namesOf = (list: Title[]) => list.map(({ title }) => title)
    return { before: namesOf(above), after: namesOf(titles.slice(above.length)), sections: namesOf(sections) }
}

/** Quantas vezes cada bloco aparece: uma entrada longa tem milhares, e procurar um a um a cada versão pesa na leitura. */
function tally(blocks: string[]) {
    const times = new Map<string, number>()
    for (const block of blocks) times.set(block, (times.get(block) ?? 0) + 1)
    return times
}

/** Um texto salvo. `own`: quem o gravou foi a própria revisão, que só mexe no que os itens dela acrescentaram. */
export type Saved = { body: string; own?: boolean }

/**
 * O trecho é o mesmo do primeiro ao último texto salvo: sempre um só e, a cada salvamento do mestre, sob os mesmos títulos, logo abaixo do mesmo
 * parágrafo e sem um bloco que trocou de lado. Fora disso, o que restou pode ser uma cópia que ele escreveu.
 */
export function keptPlace(saved: Saved[], text: string): boolean {
    let last: { before: string[]; after: string[]; all: string; body: string; at: number } | undefined
    for (const { body, own } of saved) {
        const at = placeOf(body, text)
        if (at < 0) return false
        const [before, after] = [blocksOf(body.slice(0, at)), blocksOf(body.slice(at + text.length))]
        const all = blocksOf(body).join("\n\n")
        if (last && !own && all !== last.all) {
            const { before: over, after: under } = last
            const above = before.at(-1)
            const count = (blocks: string[], wanted?: string) => blocks.filter((block) => block === wanted).length
            const single = (blocks: string[]) => count(blocks, above) === 1
            // Repetir abaixo um bloco que continua acima não é troca: só pesa se o mestre pôs, tirou ou mudou de ordem o que está acima do trecho.
            const [inBefore, inOver] = [tally(before), tally(over)]
            const kept = (blocks: string[], other: Map<string, number>) => blocks.filter((block) => other.has(block)).join("\n\n")
            const reordered = kept(before, inOver) !== kept(over, inBefore)
            const crossed = (now: string[], other: Map<string, number>) => now.some((block) => other.has(block) && (reordered || inBefore.get(block) !== inOver.get(block)))
            if (above !== over.at(-1)) return false
            // Sem nada acima, o trecho abre o texto antes e depois.
            if (above !== undefined && (!single([...before, ...after]) || !single([...over, ...under]))) return false
            if (crossed(before, tally(under)) || crossed(after, inOver)) return false
            // Outra seção em volta dele, mesmo com o parágrafo de cima levado junto, pode ser um relato novo do mestre.
            // Um título dela que apareceu ou sumiu abaixo também: pode ser o que sobrou da seção original.
            const [now, then] = [titlesAround(body, at), titlesAround(last.body, last.at)]
            const same = (side: "before" | "after") => now.sections.every((title) => count(now[side], title) === count(then[side], title))
            if (now.sections.join("\n") !== then.sections.join("\n") || !same("before") || !same("after")) return false
        }
        last = { before, after, all, body, at }
    }
    return true
}

/**
 * O trecho aprovado num texto que não guardou a contribuição (aprovação de antes da DND-132, ou época em que o item não consta). Só o
 * texto: o que havia antes dele é de outro momento.
 */
export const textIn = (body: string, { text, replaced }: Pick<Contribution, "text" | "replaced">): Contribution | undefined =>
    placeOf(body, text) >= 0 ? { text, ...(replaced === undefined ? {} : { replaced: "" }), aliases: [], relations: [], attachments: [], sources: [] } : undefined

/** As relações que faltam na entrada. Só quando o destino já tem uma, a nova ganha identidade própria, sempre a mesma para o mesmo conteúdo. */
function newRelations(known: JournalRelation[], added: JournalRelation[]): JournalRelation[] {
    const all = [...known]
    for (const row of added) {
        if (all.length >= L.relations || all.some((other) => coversRelation(other, row))) continue
        const taken = new Set(all.map(relationKey))
        const base = `${row.entryId}-${row.type ?? "ligacao"}`
        let key = relationKey(row)
        for (let i = 1; taken.has(key); i++) key = i === 1 ? base : `${base}-${i}`
        all.push(key === relationKey(row) ? relationOf(row) : relationOf({ ...row, id: key }))
    }
    return all.slice(known.length)
}
/** O mestre mudou, completou ou encerrou esta relação depois da aprovação: ela já não é a da proposta. */
function retouched(relation: JournalRelation, { ties }: Contribution): boolean {
    const tie = ties?.find((row) => relationKey(row) === relationKey(relation))
    // Sem o registro de como entrou, só tinha destino e descrição.
    if (!tie) return !isPlainRelation(relation)
    return !sameRelation({ ...tie, label: tie.label.trim() }, { ...relation, label: relation.label.trim() })
}

export function contribute(entry: EntryFields, add: Addition, locked: ReadonlySet<SingleField> = new Set()): { entry: EntryFields; contribution: Contribution } {
    const next = { ...entry }
    const made: Contribution = { text: "", aliases: [], relations: [], attachments: [], sources: [] }
    if (add.title && add.title !== entry.title) {
        next.title = add.title
        made.title = { before: entry.title, after: add.title }
    }
    if (add.mode === "replace") {
        next.body = add.text
        made.text = add.text
        made.replaced = entry.body
    } else if (add.text && !nameKey(entry.body).includes(nameKey(add.text))) {
        next.body = appendText(entry.body, add.text)
        made.text = add.text
    }
    if (add.status && add.status !== entry.status && !locked.has("status")) {
        next.status = add.status
        made.status = { before: entry.status, after: add.status }
    }
    next.aliases = mergeAliases(entry.aliases, add.aliases, next.title).slice(0, L.aliases)
    made.aliases = next.aliases.slice(entry.aliases.length).map((alias) => alias.name)
    const relations = newRelations(entry.relations, add.relations)
    next.relations = [...entry.relations, ...relations]
    made.relations = relations.map(relationKey)
    if (relations.length) made.ties = relations
    next.attachments = [...new Set([...entry.attachments, ...add.attachments])].slice(0, L.attachments)
    made.attachments = next.attachments.filter((id) => !entry.attachments.includes(id))
    const cited = new Set(entry.sources.map(sourceKey))
    next.sources = capSources([...entry.sources, ...add.sources])
    made.sources = next.sources.map(sourceKey).filter((key) => !cited.has(key))
    if (add.timeline && !entry.timeline) next.timeline = made.timeline = { ...add.timeline }
    if (add.details) {
        const details = { ...(entry.details ?? emptyDetails()) }
        const before = { ...details }
        const { holder, location, bond, steps } = add.details
        if (holder && holder !== before.holder && !locked.has("holder")) made.holder = { before: before.holder, after: (details.holder = holder) }
        if (location && location !== before.location && !locked.has("location")) made.location = { before: before.location, after: (details.location = location) }
        if (bond && bond !== before.bond && !locked.has("bond")) made.bond = { before: before.bond, after: (details.bond = bond) }
        if (steps.length) {
            details.steps = mergeSteps(before.steps, steps)
            const known = new Map(before.steps.map((step) => [nameKey(step.text), step.done]))
            const keys = details.steps.map((step) => ({ key: nameKey(step.text), done: step.done }))
            const changed = { added: keys.flatMap(({ key }) => (known.has(key) ? [] : [key])), done: keys.flatMap(({ key, done }) => (known.get(key) === false && done ? [key] : [])) }
            if (changed.added.length || changed.done.length) made.steps = changed
        }
        next.details = detailsOf(entry.kind, details)
    }
    if (add.happened && !entry.happened) {
        next.happened = true
        made.happened = true
    }
    return { entry: next, contribution: made }
}

/** Junta o que foi completado depois da aprovação. */
export function joinContributions(first: Contribution, added: Contribution): Contribution {
    const all = (field: "aliases" | "relations" | "attachments" | "sources") => [...new Set([...first[field], ...added[field]])]
    const ties = [...(first.ties ?? []), ...(added.ties ?? [])]
    return { ...added, ...first, holder: first.holder ?? added.holder, location: first.location ?? added.location, aliases: all("aliases"), relations: all("relations"), ...(ties.length ? { ties } : {}), attachments: all("attachments"), sources: all("sources") }
}

/** O trecho continua na entrada como a aprovação o deixou, e não há dúvida de qual é. */
export const isIntact = (body: string, made: Pick<Contribution, "text">) => !made.text || placeOf(body, made.text) >= 0

function cut(body: string, { text, replaced }: Contribution) {
    const at = placeOf(body, text)
    if (at < 0) return body
    const [head, tail] = [body.slice(0, at), body.slice(at + text.length)]
    return replaced ? head + replaced + tail : [head.trimEnd(), tail.trimStart()].filter(Boolean).join("\n\n")
}

/** Retira só o que a proposta acrescentou. O que foi mudado depois fica como está. */
export function withdraw(entry: EntryFields, made: Contribution): EntryFields {
    const back = <T>(now: T, swap: Swap<T> | undefined) => (swap && now === swap.after ? swap.before : now)
    const steps = made.steps
    const details = entry.details && {
        ...entry.details,
        holder: back(entry.details.holder, made.holder),
        location: back(entry.details.location, made.location),
        bond: back(entry.details.bond, made.bond),
        steps: steps ? entry.details.steps.filter((step) => !steps.added.includes(nameKey(step.text))).map((step) => (steps.done.includes(nameKey(step.text)) ? { ...step, done: false } : step)) : entry.details.steps,
    }
    const names = new Set(made.aliases.map(nameKey))
    return {
        ...entry,
        title: back(entry.title, made.title),
        body: cut(entry.body, made),
        status: back(entry.status, made.status),
        aliases: entry.aliases.filter((alias) => !names.has(nameKey(alias.name))),
        relations: entry.relations.filter((relation) => !made.relations.includes(relationKey(relation)) || retouched(relation, made)),
        attachments: entry.attachments.filter((id) => !made.attachments.includes(id)),
        sources: entry.sources.filter((source) => !made.sources.includes(sourceKey(source))),
        timeline: made.timeline && entry.timeline && made.timeline.order === entry.timeline.order && made.timeline.label === entry.timeline.label ? null : entry.timeline,
        details: details && detailsOf(entry.kind, details),
        happened: entry.happened && !made.happened,
    }
}

/** Troca uma contribuição pela corrigida, com o texto no mesmo lugar: o que foi escrito em volta dele fica, mesmo que ele tenha substituído o corpo. */
export function revise(entry: EntryFields, made: Contribution, proposed: Addition, locked: ReadonlySet<SingleField> = new Set()): { entry: EntryFields; contribution: Contribution } {
    const bare = withdraw(entry, made)
    // O vínculo que o mestre mudou fica como está: a correção não acrescenta outra vez o que ele era.
    const kept = bare.relations.flatMap((row) => (made.relations.includes(relationKey(row)) ? [made.ties?.find((tie) => relationKey(tie) === relationKey(row)) ?? { entryId: row.entryId, label: "" }] : []))
    const add = kept.length ? { ...proposed, relations: proposed.relations.filter((row) => !kept.some((tie) => coversRelation(tie, row))) } : proposed
    // Um valor que já não é o da proposta foi mudado depois: a correção não passa por cima dele.
    const moved = SINGLE_FIELDS.filter((field) => made[field] && (field === "status" ? entry.status : entry.details?.[field]) !== made[field]!.after)
    const held = new Set([...locked, ...moved])
    const same = (made.replaced === undefined) === (add.mode === "append")
    const at = add.text && same ? placeOf(entry.body, made.text) : -1
    if (at < 0) return contribute(bare, add, held)
    const { entry: next, contribution } = contribute(bare, { ...add, mode: "append", text: "" }, held)
    return { entry: { ...next, body: entry.body.slice(0, at) + add.text + entry.body.slice(at + made.text.length) }, contribution: { ...contribution, text: add.text, ...(made.replaced === undefined ? {} : { replaced: made.replaced }) } }
}

/** O texto da entrada depois de trocar a contribuição pela proposta corrigida, para o mestre comparar antes. */
export const correctedBody = (body: string, made: Contribution, { mode, text }: Pick<Addition, "mode" | "text">) =>
    revise(
        { kind: "event", title: "", body, status: null, aliases: [], relations: [], attachments: [], sources: [], timeline: null, details: null, happened: false },
        made,
        { title: null, mode, text, status: null, aliases: [], relations: [], attachments: [], sources: [], timeline: null, details: null, happened: false },
    ).entry.body
