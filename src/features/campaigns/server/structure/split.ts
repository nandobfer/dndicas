import { nameKey } from "../../journal/aliases"
import type { Budget } from "./capacity"
import { StageError, TooLong } from "./job"
import type { FactRow } from "./prompts"

/** Dividir, condensar e continuar pedidos (DND-161): o que não cabe num pedido vai em outros, e nenhum fato sai sem deixar o código. */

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

export const rowSize = (row: FactRow) => row.text.length + row.name.length + row.label.length + row.code.length + row.kind.length + 14
export const sizeOf = (rows: readonly FactRow[]) => rows.reduce((sum, row) => sum + rowSize(row), 0)
export const fits = (rows: readonly FactRow[], room: number, count: number) => rows.length <= count && sizeOf(rows) <= room
/** Uma linha condensada leva os códigos de todos os fatos que resume. */
export const codesOf = (row: Pick<FactRow, "code">) => row.code.split(" ")

/** Grupos na ordem recebida, cada um dentro do espaço. */
export function partition<T>(items: readonly T[], size: (item: T) => number, room: number, count: number): T[][] {
    const out: T[][] = []
    let left = 0
    for (const item of items) {
        const group = out.at(-1)
        if (!group || group.length >= count || size(item) > left) {
            out.push([item])
            left = room - size(item)
        } else {
            group.push(item)
            left -= size(item)
        }
    }
    return out
}

/** Faz o pedido; se a resposta não couber, refaz com cada metade. Com um item só, não há mais o que dividir. */
export async function divide<T, R>(items: readonly T[], ask: (items: readonly T[], divisible: boolean) => Promise<R>): Promise<R[]> {
    try {
        return [await ask(items, items.length > 1)]
    } catch (error) {
        if (!(error instanceof TooLong) || items.length < 2) throw error
        const half = Math.ceil(items.length / 2)
        return [...(await divide(items.slice(0, half), ask)), ...(await divide(items.slice(half), ask))]
    }
}

/** Só faz quando alguém precisar, e uma vez só. */
export const once = <T,>(make: () => Promise<T>) => {
    let made: Promise<T> | undefined
    return () => (made ??= make())
}

/** Vezes que uma lista cheia é continuada. */
const TURNS = 3
interface Named {
    name?: string
    title?: string
    topic?: string
    text?: string
}
export interface ListSpec<T> {
    key: keyof T
    /** Quantos o pedido permite; `full` troca a conta. */
    max: number
    full?: (rows: readonly never[]) => boolean
    label?: (row: never) => string
}
/**
 * Lista que veio com o máximo pedido pode ter mais: outro pedido traz só o que falta. `done` são os itens que já vieram; `full`: continuava
 * cheia no fim, e quem pede deve dividir.
 */
export async function complete<T extends object>(ask: (done: readonly string[]) => Promise<T>, lists: readonly ListSpec<T>[]): Promise<{ value: T; full: boolean }> {
    const labelOf = (spec: ListSpec<T>, row: unknown) => (spec.label ? spec.label(row as never) : ((row as Named).name ?? (row as Named).title ?? (row as Named).topic ?? (row as Named).text ?? ""))
    const rowsOf = (answer: T, spec: ListSpec<T>) => answer[spec.key] as unknown[]
    const isFull = (answer: T) => lists.some((spec) => (spec.full ? spec.full(rowsOf(answer, spec) as never[]) : rowsOf(answer, spec).length >= spec.max))
    let last = await ask([])
    const value = { ...last }
    for (let turn = 0; turn < TURNS && isFull(last); turn++) {
        const next = await ask(lists.flatMap((spec) => rowsOf(value, spec).map((row) => `${String(spec.key)}: ${labelOf(spec, row)}`)))
        last = { ...next }
        for (const spec of lists) {
            const seen = new Set(rowsOf(value, spec).map((row) => nameKey(labelOf(spec, row))))
            const fresh = rowsOf(next, spec).filter((row) => !seen.has(nameKey(labelOf(spec, row))))
            Object.assign(last, { [spec.key]: fresh })
            Object.assign(value, { [spec.key]: [...rowsOf(value, spec), ...fresh] })
        }
    }
    return { value, full: isFull(last) }
}

export interface Condensed {
    text: string
    codes: string[]
}
/** Pede as linhas que resumem estes fatos, em até `max` caracteres. */
export type AskCondensed = (rows: readonly FactRow[], max: number, divisible: boolean) => Promise<Condensed[]>

const clean = (code: string) => code.trim().toUpperCase()
const merged = (text: string, codes: readonly string[], from: readonly FactRow[]): FactRow => {
    const labels = new Set(from.map((row) => row.label))
    return { code: codes.join(" "), kind: "resumo", name: "", text, label: labels.size === 1 ? [...labels][0]! : "vários trechos" }
}

/** Confere se todo código do grupo sobreviveu: o que faltar é pedido de novo e, se ainda faltar, segue como estava. */
export async function accounted(rows: readonly FactRow[], first: readonly Condensed[], max: number, ask: AskCondensed): Promise<FactRow[]> {
    const out: FactRow[] = []
    const left = new Map(rows.flatMap((row) => codesOf(row).map((code) => [code, row] as const)))
    const take = (answer: readonly Condensed[]) => {
        for (const row of answer) {
            const codes = [...new Set(row.codes.flatMap((code) => clean(code).split(/[\s,]+/)))].filter((code) => left.has(code))
            if (!codes.length || !row.text) continue
            out.push(merged(row.text, codes, codes.map((code) => left.get(code)!)))
        }
        for (const row of out) for (const code of codesOf(row)) left.delete(code)
    }
    take(first)
    if (left.size) {
        const again = [...new Set(left.values())]
        take((await divide(again, (part, divisible) => ask(part, max, divisible))).flat())
    }
    return [...out, ...new Set(left.values())]
}

/** Níveis de condensação antes de desistir. */
const LEVELS = 3
/**
 * Os mesmos fatos num espaço menor. O que já cabe volta intacto; senão, cada grupo vira linhas com os códigos de origem, até caber.
 * `apart`: o que nunca pode ser resumido junto (o que o grupo sabe e o que só o mestre sabe).
 */
export async function condense(input: { rows: readonly FactRow[]; room: number; budget: Budget; width: number; ask: AskCondensed; apart?: (row: FactRow) => string }): Promise<FactRow[]> {
    const { budget, room, width, ask, apart = () => "" } = input
    let rows = [...input.rows]
    for (let level = 0; !fits(rows, room, Infinity); level++) {
        if (level === LEVELS) throw new StageError("size", true)
        const kinds = [...new Set(rows.map(apart))]
        const groups = kinds.flatMap((kind) => partition(rows.filter((row) => apart(row) === kind), rowSize, budget.share, budget.count))
        const total = sizeOf(rows)
        rows = (
            await lanes(groups, width, async (group) => {
                // Os códigos e a moldura de cada linha também ocupam espaço.
                const max = Math.max(200, Math.floor((room * 0.7 * sizeOf(group)) / total))
                return (await divide(group, async (part, divisible) => accounted(part, await ask(part, max, divisible), max, ask))).flat()
            })
        ).flat()
    }
    return rows
}
