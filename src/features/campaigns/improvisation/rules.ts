import { MENTION_HREF_PREFIX } from "@/features/opex-agent/mentions"
import { entryLink } from "../journal/links"
import { fitsPlace, PREP_LIMITS } from "../session-prep/constants"
import type { PrepContent, PrepRef } from "../session-prep/schema"
import { refsOf, textsOf } from "../session-prep/types"
import type { ImprovisationKind } from "./constants"
import { timeText } from "../session-prep/timing"
import type { ImprovisationContent, ImprovisationEdit, ImprovisedRecord, StockRow, TimePlan } from "./schema"
import { totalOf } from "./time"

/** Contas dos improvisos (DND-144). Módulo puro: a tela e o servidor fazem a mesma leitura. */

const cell = (text: string) => text.replace(/\s+/g, " ").replace(/[\\|[\]]/g, "\\$&").trim()
const stockName = ({ name, itemId }: StockRow) => (itemId ? `[${cell(name)}](${MENTION_HREF_PREFIX}Item:${itemId})` : cell(name))

/** O estoque como tabela do diário. Vender ou dar baixa é com o mestre: nada aqui muda sozinho. */
export const stockTable = (stock: readonly StockRow[]): string =>
    stock.length ? ["| Item | Preço | Quantidade |", "| --- | --- | --- |", ...stock.map((row) => `| ${stockName(row)} | ${cell(row.price) || "a combinar"} | ${row.quantity ?? "à vontade"} |`)].join("\n") : ""
const hidden = (text: string) => ["> [!segredo]", ...text.split("\n").map((line) => (line.trim() ? `> ${line}` : ">"))].join("\n")

/** Texto da entrada do diário: o que é dito, o estoque e, num bloco que nunca é compartilhado, o segredo. */
export function recordBody({ text, stock, secret }: Pick<ImprovisedRecord, "text" | "stock" | "secret">): string {
    const table = stockTable(stock)
    return [text, table && `**Estoque**\n\n${table}`, secret && hidden(secret)].filter(Boolean).join("\n\n")
}
/** Linhas de estoque por nota: mesmo com os maiores nomes e preços, a tabela cabe numa. */
const STOCK_ROWS = 10
/**
 * Notas da cena que levam ao registro. De quem já tinha entrada, levam também o que foi escrito aqui: o texto dele no diário não muda.
 * O que não cabe numa nota continua na seguinte.
 */
export function notesFor(record: ImprovisedRecord, entryId: string, created: boolean): PrepContent[] {
    const { text, stock, secret } = record
    const tables = Array.from({ length: Math.ceil(stock.length / STOCK_ROWS) }, (_, i) => stockTable(stock.slice(i * STOCK_ROWS, (i + 1) * STOCK_ROWS)))
    const body = created ? [] : [text, ...tables.map((table, i) => `**Estoque${i ? " (continuação)" : ""}**\n\n${table}`), secret && hidden(secret)].filter(Boolean)
    const notes = [`[${cell(record.title)}](${entryLink(record.kind, entryId)})`]
    for (const part of body) {
        const joined = `${notes.at(-1)}\n\n${part}`
        if (joined.length <= PREP_LIMITS.text) notes[notes.length - 1] = joined
        else notes.push(part)
    }
    return notes.map((note, i) => ({ kind: "notes", title: `${record.title}${i ? " (continuação)" : ""}`.slice(0, PREP_LIMITS.title), text: note }))
}

/**
 * O que foi escrito sobre quem já tem entrada só tem onde ficar numa cena. Fora dela, o motivo para não incorporar; nulo, nada se perde.
 */
export function lostInWorld(records: readonly ImprovisedRecord[], reused: (recordId: string) => boolean): string | null {
    const lost = records.filter((record) => reused(record.id) && recordBody(record)).map((record) => `“${record.title}”`)
    return lost.length ? `O que foi escrito aqui sobre ${lost.join(", ")} se perderia: a entrada que já existe não muda, e só no mundo não há onde guardar. Escolha uma cena ou crie um registro novo.` : null
}

/** O trecho com as referências nas entradas escolhidas. Os ids são únicos: trocá-los no conteúdo inteiro alcança também os links do texto. */
export const withEntries = <T extends object>(content: T, swap: ReadonlyMap<string, string>): T => (swap.size ? (JSON.parse([...swap].reduce((text, [from, to]) => text.replaceAll(from, to), JSON.stringify(content))) as T) : content)
/** Registros que ficaram numa entrada que já existia. */
export const movedEntries = (entries: readonly { recordId: string; entryId: string }[]): ReadonlyMap<string, string> => new Map(entries.flatMap((row) => (row.entryId === row.recordId ? [] : [[row.recordId, row.entryId] as const])))
/** O registro é citado por algum trecho do improviso. */
export const isCited = (recordId: string, { blocks }: Pick<ImprovisationContent, "blocks">) => blocks.some((block) => refsOf(block.content).some((ref) => ref.type === "entry" && ref.id === recordId))

/**
 * Ordem de criação: cada registro depois dos que ele cita, porque a relação só aponta para uma entrada que existe. Num círculo, o
 * primeiro sai na frente.
 */
export function creationOrder(records: readonly ImprovisedRecord[]): ImprovisedRecord[] {
    const left = [...records]
    const done: ImprovisedRecord[] = []
    while (left.length) {
        const waiting = new Set(left.map((record) => record.id))
        const at = left.findIndex((record) => !record.relations.some((relation) => relation.entryId !== record.id && waiting.has(relation.entryId)))
        done.push(...left.splice(Math.max(0, at), 1))
    }
    return done
}

/** Entradas do diário citadas fora do próprio improviso. */
export function citedEntries({ records, blocks }: Pick<ImprovisationContent, "records" | "blocks">): string[] {
    const own = new Set(records.map((record) => record.id))
    const refs = blocks.flatMap((block) => refsOf(block.content).flatMap((ref) => (ref.type === "entry" ? [ref.id] : [])))
    return [...new Set([...records.flatMap((record) => record.relations.map((relation) => relation.entryId)), ...refs])].filter((id) => !own.has(id))
}
/** Definições do catálogo citadas, na forma que `catalogNames` recebe. */
export function citedCatalog({ records, blocks }: Pick<ImprovisationContent, "records" | "blocks">): { kind: "monster" | "item"; id: string }[] {
    return [...records.flatMap((record) => record.stock.flatMap((row) => (row.itemId ? [{ kind: "item" as const, id: row.itemId }] : []))), ...blocks.flatMap((block) => refsOf(block.content).flatMap((ref) => (ref.type === "catalog" ? [{ kind: ref.kind, id: ref.id }] : [])))]
}

/** Tudo o que aparece no cartão: os textos e as referências, inclusive as do trecho que vai ser trocado. */
export function shownIn({ records, blocks }: Pick<ImprovisationContent, "records" | "blocks">): { texts: string[]; refs: PrepRef[] } {
    const contents = blocks.flatMap((block) => [block.content, ...(block.replaces ? [block.replaces.before] : [])])
    return {
        texts: [...records.flatMap((record) => [record.text, record.secret]), ...contents.flatMap(textsOf)].filter(Boolean),
        refs: [...contents.flatMap(refsOf), ...records.flatMap((record) => record.stock.flatMap((row): PrepRef[] => (row.itemId ? [{ type: "catalog", kind: "item", id: row.itemId }] : [])))],
    }
}

/** O plano de tempo como nota privada da cena (DND-176). Com muito tempo guardado, o que não cabe numa nota continua na seguinte. */
export function timeNotes({ title, time }: { title: string; time: TimePlan }): PrepContent[] {
    const parts = [
        { text: time.transition, gap: "" },
        ...time.steps.map((step, i) => ({ text: `- **${timeText(step.minutes)}** ${step.text.replace(/\s+/g, " ")}`, gap: i ? "\n" : "\n\n" })),
        { text: time.consequences && `**Consequências**\n\n${time.consequences}`, gap: "\n\n" },
    ]
    const notes: string[] = []
    for (const { text, gap } of parts) {
        if (!text) continue
        const joined = notes.length ? `${notes.at(-1)}${gap}${text}` : text
        if (notes.length && joined.length <= PREP_LIMITS.text) notes[notes.length - 1] = joined
        else notes.push(text)
    }
    return notes.map((text, i) => ({ kind: "notes", title: `${title} · ${i ? "continuação" : timeText(totalOf(time.steps))}`.slice(0, PREP_LIMITS.title), text }))
}

/** Onde o trecho fica: na cena quando o tipo cabe nela; senão, na sessão. */
export const inScene = (content: Pick<PrepContent, "kind">) => fitsPlace(content.kind, true)

/** Os textos do mestre sobre o que está guardado: só o que a tela deixa mudar, sem criar nem tirar nada que ela não conheça. */
export function edited(content: ImprovisationContent, input: ImprovisationEdit): ImprovisationContent {
    const records = new Map(input.records.map((row) => [row.id, row]))
    const blocks = new Map(input.blocks.map((row) => [row.id, row]))
    const kept = content.records.filter((row) => records.has(row.id))
    const gone = new Set(content.records.filter((row) => !records.has(row.id)).map((row) => row.id))
    const next = { ...content, title: input.title, records: kept.map((row) => ({ ...row, ...records.get(row.id)!, relations: row.relations.filter((relation) => !gone.has(relation.entryId)) })) }
    // O mestre muda textos e minutos e tira passos; a cena de cada um e as estimativas ficam como o servidor as montou.
    const steps = new Map(input.time?.steps.map((step) => [step.id, step]))
    const retouched = ({ reserved, ...step }: TimePlan["steps"][number]) => {
        const put = steps.get(step.id)
        // Com os minutos do mestre, o passo deixa de seguir o tempo guardado.
        return put ? [{ ...step, ...put, ...(reserved && put.minutes === step.minutes ? { reserved } : {}) }] : []
    }
    const time = content.time && input.time ? { ...content.time, transition: input.time.transition, consequences: input.time.consequences, steps: content.time.steps.flatMap(retouched) } : content.time
    return { ...next, ...(time ? { time } : {}), blocks: content.blocks.flatMap((row) => (blocks.has(row.id) ? [{ ...row, content: blocks.get(row.id)!.content }] : [])) }
}

/** O que falta para o improviso ser o que o mestre pediu; nulo, está completo. */
export function improvisationGap(kind: ImprovisationKind, { records, blocks, difficulty, time }: ImprovisationContent): string | null {
    const record = (value: ImprovisedRecord["kind"]) => records.some((row) => row.kind === value)
    const block = (value: PrepContent["kind"]) => blocks.some((row) => row.content.kind === value)
    switch (kind) {
        case "npc":
            return record("npc") ? null : "Falta o NPC em `registros` (tipo npc)."
        case "place":
            return record("location") ? null : "Falta o estabelecimento em `registros` (tipo location)."
        case "merchant":
            if (!record("npc")) return "Falta o comerciante em `registros` (tipo npc)."
            return records.some((row) => row.kind === "location" && row.stock.length > 0) ? null : "Falta a loja em `registros` (tipo location) com o `estoque`."
        case "rumor":
            return record("clue") ? null : "Falta o rumor em `registros` (tipo clue)."
        case "chase":
            return blocks.some(({ content }) => content.kind === "encounter" && content.checks.length > 0 && content.escape) ? null : "A perseguição vai em `encontros`, com `testes` e `fuga`."
        case "encounter":
            return block("encounter") ? null : "Falta o encontro em `encontros`."
        case "scene":
            return blocks.length ? null : "Falta o que muda na cena: use `substitui` num trecho dela ou escreva um novo."
        case "difficulty":
            return difficulty ? null : "Falta `dificuldade`, com o bloco do encontro e o alvo."
        case "clue":
            return blocks.some(({ content }) => content.kind === "clue" && content.ways.length > 0) ? null : "Falta a pista em `pistas`, com os `caminhos` para descobri-la."
        case "consequences":
            return blocks.length || records.length ? null : "Falta a consequência em `textos` (hook ou notes) ou em `registros`."
        case "time":
            return time ? null : "Falta `tempo`, com os `passos`."
    }
}
