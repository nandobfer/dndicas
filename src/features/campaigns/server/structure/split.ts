import { nameKey } from "../../journal/aliases"
import type { StageRequest } from "./ai"
import type { Budget } from "./capacity"
import { StageError } from "./job"
import type { FactRow, Portion } from "./prompts"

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

/** O pedido passou do limite, na ida ou na volta: um menor ocupa menos nas duas. */
const oversized = (error: unknown) => error instanceof StageError && ["length", "size"].includes(error.code)
/** Faz o pedido; se a resposta não couber, refaz com cada metade. Com um item só, não há mais o que dividir. */
export async function divide<T, R>(items: readonly T[], ask: (items: readonly T[], divisible: boolean) => Promise<R>): Promise<R[]> {
    try {
        return [await ask(items, items.length > 1)]
    } catch (error) {
        if (!oversized(error) || items.length < 2) throw error
        const half = Math.ceil(items.length / 2)
        return [...(await divide(items.slice(0, half), ask)), ...(await divide(items.slice(half), ask))]
    }
}

export interface Slice {
    /** Campos que este pedido traz; vazio: todos. */
    only: readonly string[]
    /** O que os pedidos anteriores já escreveram. */
    done: readonly string[]
    divisible: boolean
    /** Um campo só que vem aos poucos. */
    portion: Portion | null
}
/** Para dizer o que já foi escrito basta o começo do texto. */
const BRIEF = 160
type Row = Record<string, unknown>
const isText = (value: unknown): value is { text: string } => typeof (value as Row | null)?.text === "string"
/** Como o item é reconhecido no pedido seguinte. */
function briefOf(value: unknown): string {
    if (typeof value === "string") return value.slice(0, BRIEF)
    const row = (value ?? {}) as Row
    const name = [row.name, row.title, row.who, row.character].find((one): one is string => typeof one === "string" && one !== "")
    if (name) return row.character && row.scene ? `${name} (${String(row.scene)})` : name
    return isText(row) ? row.text.slice(0, BRIEF) : Array.isArray(row.text) && row.text.length ? briefOf(row.text[0]) : ""
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const isEmpty = (value: unknown): boolean => value === null || value === undefined || value === "" || (typeof value === "object" && (Array.isArray(value) ? !value.length : !isText(value) && Object.values(value).every((one) => !one)))
/** O texto já está noutro, com as mesmas origens. Com outra origem, ele conta: é de onde mais aquilo saiu. */
const echoes = (old: unknown, row: unknown) => {
    if (!isText(old) || !isText(row) || !old.text.includes(row.text)) return false
    const [had, has] = [old, row].map((one) => (one as Row).cites as string[] | undefined)
    return same({ ...old, text: "", cites: [] }, { ...row, text: "", cites: [] }) && (has ?? []).every((code) => had?.includes(code))
}
/** Junta ao item o pedaço que veio depois. Nulo: é outro item, ou o pedaço contradiz o que já veio. */
function joined(item: Row, piece: Row): Row | null {
    if (!briefOf(item) || nameKey(briefOf(item)) !== nameKey(briefOf(piece)) || item.kind !== piece.kind || (item.is && piece.is && item.is !== piece.is)) return null
    const out = { ...item }
    for (const [key, value] of Object.entries(piece)) {
        const old = item[key]
        if (isEmpty(value) || same(old, value)) continue
        if (isEmpty(old)) out[key] = value
        else if (Array.isArray(old) && Array.isArray(value)) out[key] = [...old, ...value.filter((row) => !old.some((one) => same(one, row) || echoes(one, row)))]
        else if (typeof value === "object" || key === "text") return null
    }
    return out
}
/** O item que este repete por inteiro. */
const repeated = (row: Row, earlier: readonly Row[]) => earlier.find((item) => same(joined(item, row), item) || same(item, row))
/** Um texto pode continuar no pedido seguinte: vai também onde ele parou. */
const partOf = (value: unknown) => (isText(value) ? (value.text.length > BRIEF * 2 ? `${value.text.slice(0, BRIEF)} […] ${value.text.slice(-BRIEF)}` : value.text) : briefOf(value))
/** Tamanhos do começo de cada entrada antiga, quando o histórico não cabe inteiro. */
const SHORTER = [60, 30]
/** `pinned`: entradas que a IA repetiu por não as ver, e que por isso vão inteiras. `hidden`: as que ficaram fora deste pedido ou pela metade. */
interface Memory {
    pinned: ReadonlySet<string>
    hidden: Set<string>
}
/** O que já foi escrito, no espaço dado: das entradas antigas basta o começo ou, no limite, quantas são. A última fica como está, porque diz de onde continuar. */
function recent(rows: readonly string[], room: number, gap: number, { pinned, hidden }: Memory, idOf = (row: string) => row): string[] {
    const size = (list: readonly string[]) => list.reduce((sum, row) => sum + row.length + gap, 0)
    if (size(rows) <= room) return [...rows]
    const end = rows.length - 1
    const last = rows[end]!
    const isPinned = (row: string) => pinned.has(idOf(row))
    const shown = (list: string[]) => {
        const whole = new Set(list)
        for (const row of rows) if (!whole.has(row)) hidden.add(idOf(row))
        return list
    }
    let old: string[] = []
    for (const width of SHORTER) {
        old = rows.slice(0, end).map((row) => (row.length > width && !isPinned(row) ? `${row.slice(0, width)}…` : row))
        if (size([...old, last]) <= room) return shown([...old, last])
    }
    const note = (count: number) => `(${count} anteriores já escritos e fora desta lista; siga na ordem, a partir do último)`
    let left = room - size([note(rows.length), last])
    const kept = new Set<number>()
    const keep = (i: number) => {
        if (old[i]!.length + gap > left) return false
        left -= old[i]!.length + gap
        kept.add(i)
        return true
    }
    // Primeiro as que a IA já repetiu, da última vez para trás; depois as mais novas.
    const again = [...pinned]
    const indexes = old.map((_, i) => i).reverse()
    indexes.filter((i) => isPinned(rows[i]!)).sort((a, b) => again.indexOf(idOf(rows[b]!)) - again.indexOf(idOf(rows[a]!))).forEach(keep)
    for (const i of indexes) if (!kept.has(i) && !isPinned(rows[i]!) && !keep(i)) break
    const out = old.length - kept.size
    return shown([...(out ? [note(out)] : []), ...old.filter((_, i) => kept.has(i)), left < 0 ? last.slice(Math.min(-1, -(last.length + left))) : last])
}
/** Uma entrada de uma lista do item incompleto. */
const entryId = (key: string, entry: string) => `${key}\0${entry}`
/** As entradas do item que o pedaço repete. */
const repeatedIn = (item: Row, piece: Row) =>
    Object.entries(piece).flatMap(([key, value]) => {
        const old = item[key]
        return Array.isArray(old) && Array.isArray(value) ? old.filter((one) => value.some((row) => same(one, row) || echoes(one, row))).map((one) => entryId(key, partOf(one))) : []
    })
function writtenOf(item: Row, memory: Memory, room = Infinity): string {
    const name = briefOf(item)
    const fields = Object.entries(item).filter(([, value]) => typeof value === "object" && !isEmpty(value))
    const lists = fields.flatMap(([key, value]) => (Array.isArray(value) ? [{ key, rows: value.map(partOf) }] : []))
    let left = room - name.length - fields.reduce((sum, [key]) => sum + key.length + 13, 0)
    const shown = new Map<string, string>()
    // As listas curtas ficam inteiras e as longas dividem o que sobra.
    for (const [i, { key, rows }] of [...lists].sort((a, b) => a.rows.join().length - b.rows.join().length).entries()) {
        const text = recent(rows, Math.floor(left / (lists.length - i)), 2, memory, (row) => entryId(key, row)).join("; ")
        left -= text.length
        shown.set(key, text)
    }
    return [name, ...fields.map(([key]) => `${key}: ${shown.get(key) ?? "já escrito"}`)].join("\n")
}

type Size = Omit<Portion, "open">
const PORTIONS: readonly Size[] = [
    { items: 6, piece: null },
    { items: 2, piece: null },
    { items: 1, piece: null },
    { items: 1, piece: { rows: 4, chars: 600 } },
    { items: 1, piece: { rows: 1, chars: 300 } },
]
interface Portions {
    ask: (size: Size, open: Row | null, divisible: boolean) => Promise<{ rows: Row[]; hidden: ReadonlySet<string> }>
    /** Já tem o que veio antes. */
    out: Row[]
    wrote: (row: Row) => void
    /** Como o item aparece em <ja_escritos>. */
    label: (row: Row) => string
    /** Mostra estas entradas nos próximos pedidos. Falso: já tinham voltado desde a última novidade, e não cabem todas. */
    recall: (entries: readonly string[]) => boolean
    /** Veio algo novo. */
    moved: () => void
}
/**
 * Uma lista que não cabe nem sozinha, com um fato só: vem aos poucos, cada vez menos por pedido, até acabar.
 * Não há teto de pedidos: cada um diminui o tamanho, traz algo novo ou encerra o item, e o segundo seguido sem novidade encerra a lista.
 * Repetir o que estava fora do pedido não encerra nada: a IA não tinha como saber. Ela passa a ver a entrada e responde de novo.
 */
async function inPortions({ ask, out, wrote, label, recall, moved }: Portions): Promise<void> {
    let level = 0
    /** O item que ainda pode ter mais; sempre o último de `out`. */
    let open: Row | null = null
    for (;;) {
        const size = PORTIONS[level]!
        const smaller = level < PORTIONS.length - 1
        let answer: Awaited<ReturnType<Portions["ask"]>>
        try {
            answer = await ask(size, open, smaller)
        } catch (error) {
            if (!oversized(error) || !smaller) throw error
            level++
            continue
        }
        let news = false
        const again: string[] = []
        for (const row of answer.rows) {
            const whole: Row | null = open && joined(open, row)
            if (whole) {
                again.push(...repeatedIn(open!, row))
                news ||= !same(whole, open)
                out[out.length - 1] = open = whole
                continue
            }
            const old = repeated(row, out)
            if (old) again.push(label(old))
            else {
                out.push(row)
                wrote(row)
                if (size.piece) open = row
                news = true
            }
        }
        const unseen = again.filter((entry) => answer.hidden.has(entry))
        if (news) moved()
        const recalled = recall(unseen)
        // Só para quando um pedido não traz nada novo: vir menos do que cabia não quer dizer que acabou.
        if (news || recalled) continue
        // Não dá para saber se a lista acabou: melhor parar com o motivo do que seguir sem o resto.
        if (unseen.length) throw new StageError("size", true)
        if (!open) return
        // Este item acabou; ainda pode haver outros.
        open = null
    }
}
/** A linha de <ja_escritos> do item de um pedido de antes que este repete. */
export type Known = (key: string, row: unknown) => string | undefined
export interface SliceSpec<T, F> {
    facts: readonly F[]
    /** Caracteres de um pedido inteiro. */
    total: number
    /** O que pedidos de antes já escreveram. */
    earlier?: readonly string[]
    known?: Known
    request: (facts: F[], slice: Slice) => Pick<StageRequest, "instructions" | "prompt">
    send: (request: StageRequest, slice: Slice) => Promise<T>
}
/**
 * Uma resposta de várias listas. Se ela não couber, cada pedido traz parte dos campos; num campo só, parte dos fatos; e, com um fato só,
 * parte da lista. O seguinte sabe o que já veio, no espaço que o resto do pedido deixar.
 */
export async function inSlices<T extends object, F>(keys: readonly (keyof T & string)[], { facts, total, earlier = [], known, request, send }: SliceSpec<T, F>): Promise<T> {
    const done = [...earlier]
    const pinned = new Set<string>()
    /** O que voltou desde a última novidade. */
    const tried = new Set<string>()
    const recall = (entries: readonly string[]) => {
        const fresh = entries.filter((entry) => !tried.has(entry))
        for (const entry of fresh) {
            tried.add(entry)
            pinned.delete(entry)
            pinned.add(entry)
        }
        return fresh.length > 0
    }
    const ask = async (rows: readonly F[], only: readonly string[], divisible: boolean, size: Size | null = null, open: Row | null = null) => {
        const sliceOf = (done: readonly string[], text: string | null): Slice => ({ only, done, divisible, portion: size && { ...size, open: text } })
        const roomIn = (slice: Slice) => {
            const { instructions, prompt } = request([...rows], slice)
            return total - instructions.length - prompt.length
        }
        const memory: Memory = { pinned, hidden: new Set() }
        let slice = sliceOf([...done], open && writtenOf(open, memory))
        if (roomIn(slice) < 0 && (done.length || open)) {
            const room = roomIn(sliceOf(done.length ? ["-"] : [], open && "-"))
            const listed = done.reduce((sum, row) => sum + row.length + 1, 0)
            const text = open && writtenOf(open, memory, Math.max(Math.floor(room / 2), room - listed))
            slice = sliceOf(done.length ? recent(done, room - (text?.length ?? 0), 1, memory) : [], text)
        }
        return { answer: await send({ ...request([...rows], slice), divisible }, slice), hidden: memory.hidden }
    }
    const out = Object.fromEntries(keys.map((key) => [key, [] as Row[]]))
    const label = (key: string) => (row: Row) => `${key}: ${briefOf(row)}`
    const wrote = (key: string) => (row: Row) => {
        if (briefOf(row)) done.push(label(key)(row))
    }
    /** O que este item repete. O mesmo nome não basta: um homônimo, ou outra parte do mesmo item, é novidade. */
    const written = (key: string, row: Row) => {
        const own = repeated(row, out[key]!)
        return own ? label(key)(own) : known?.(key, row)
    }
    const write = async (only: readonly (keyof T & string)[], rows: readonly F[], divisible: boolean): Promise<void> => {
        const { answer, hidden } = await ask(rows, only.length === keys.length ? [] : only, divisible)
        const old = only.flatMap((key) => (answer[key] as Row[]).map((row) => written(key, row)))
        const unseen = old.flatMap((entry) => (entry && hidden.has(entry) ? [entry] : []))
        if (unseen.length && old.every(Boolean)) {
            // Só trouxe o que não via: responde de novo, agora vendo.
            if (recall(unseen)) return write(only, rows, divisible)
            // Quem continua a lista tomaria a repetição pelo fim dela.
            if (earlier.length) throw new StageError("size", true)
        }
        tried.clear()
        for (const key of only) {
            const news = answer[key] as Row[]
            out[key]!.push(...news)
            news.forEach(wrote(key))
        }
    }
    await divide(keys, async (only) => {
        if (only.length > 1) await write(only, facts, true)
        else
            await divide(facts, async (rows, more) => {
                try {
                    await write(only, rows, true)
                } catch (error) {
                    if (more || !oversized(error)) throw error
                    const key = only[0]!
                    await inPortions({
                        ask: async (size, open, divisible) => {
                            const { answer, hidden } = await ask(rows, only, divisible, size, open)
                            return { rows: answer[key] as Row[], hidden }
                        },
                        out: out[key]!,
                        wrote: wrote(key),
                        label: label(key),
                        recall,
                        moved: () => tried.clear(),
                    })
                }
            })
    })
    return out as T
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
    /** O item da continuação é um que já veio? Sem isto, quem decide é o nome. */
    repeats?: (row: never, earlier: readonly never[]) => boolean
}
const originsOf = (row: { facts: readonly string[] }) => new Set(row.facts.map((code) => code.trim().toUpperCase()))
/** Mesmo nome não basta: um homônimo traz fatos que o primeiro não tem, e segue para a união do elenco. */
export const sameMember = <T extends { kind: string; name: string; facts: readonly string[] }>(row: T, earlier: readonly T[]) =>
    earlier.some((other) => {
        const known = originsOf(other)
        return other.kind === row.kind && nameKey(other.name) === nameKey(row.name) && [...originsOf(row)].every((code) => known.has(code))
    })
export const memberLabel = (row: { name: string; facts: readonly string[] }) => `${row.name}${row.facts.length ? ` (${row.facts.join(" ")})` : ""}`
export const samePair = <T extends { topic: string; keep: string; drop: string }>(row: T, earlier: readonly T[]) => earlier.some((other) => nameKey(other.topic) === nameKey(row.topic) && [row.keep, row.drop].every((code) => [other.keep, other.drop].includes(code)))
/**
 * Lista que veio com o máximo pedido pode ter mais: outro pedido traz só o que falta. `done` são os itens que já vieram; `full`: continuava
 * cheia no fim, e quem pede deve dividir. `turns`: o que cada pedido trouxe de novo.
 */
export async function complete<T extends object>(ask: (done: readonly string[], known: Known) => Promise<T>, lists: readonly ListSpec<T>[]): Promise<{ value: T; full: boolean; turns: T[] }> {
    const labelOf = (spec: ListSpec<T>, row: unknown) => (spec.label ? spec.label(row as never) : ((row as Named).name ?? (row as Named).title ?? (row as Named).topic ?? (row as Named).text ?? ""))
    const rowsOf = (answer: T, spec: ListSpec<T>) => answer[spec.key] as unknown[]
    const isFull = (answer: T) => lists.some((spec) => (spec.full ? spec.full(rowsOf(answer, spec) as never[]) : rowsOf(answer, spec).length >= spec.max))
    const repeats = (spec: ListSpec<T>, row: unknown, earlier: unknown[]) => (spec.repeats ? spec.repeats(row as never, earlier as never[]) : earlier.some((old) => nameKey(labelOf(spec, old)) === nameKey(labelOf(spec, row))))
    const entryOf = (spec: ListSpec<T>, row: unknown) => `${String(spec.key)}: ${labelOf(spec, row)}`
    let last = await ask([], () => undefined)
    const value = { ...last }
    const known: Known = (key, row) => {
        const spec = lists.find((one) => one.key === key)
        const old = spec && rowsOf(value, spec).find((one) => repeats(spec, row, [one]))
        return spec && old ? entryOf(spec, old) : undefined
    }
    const turns = [last]
    for (let turn = 0; turn < TURNS && isFull(last); turn++) {
        // Quem diz se ainda há mais é a resposta como veio, com os repetidos.
        last = await ask(lists.flatMap((spec) => rowsOf(value, spec).map((row) => entryOf(spec, row))), known)
        const news = { ...last }
        for (const spec of lists) {
            const earlier = rowsOf(value, spec)
            const fresh = rowsOf(last, spec).filter((row) => !repeats(spec, row, earlier))
            Object.assign(news, { [spec.key]: fresh })
            Object.assign(value, { [spec.key]: [...earlier, ...fresh] })
        }
        turns.push(news)
        // Só repetiu: outro pedido igual não traria mais nada.
        if (lists.every((spec) => !rowsOf(news, spec).length)) break
    }
    return { value, full: isFull(last), turns }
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
