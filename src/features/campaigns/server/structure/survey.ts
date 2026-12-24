import { nameKey } from "../../journal/aliases"
import type { Doubt, Identity } from "../../models/structure"
import { pairsOf, unifyHalf } from "../../structure/calls"
import { STRUCTURE_LIMITS as L, type StructureStage } from "../../structure/constants"
import { REF_LABELS, type RefBook } from "../../structure/refs"
import { surveyOutput, unifyOutput, type AiContradiction, type AiMember, type AiMinor, type AiSegment } from "../../structure/schema"
import { STRUCTURE_KIND_LABELS } from "../../structure/constants"
import { roomFor } from "./capacity"
import { line, surveyInstructions, surveyPrompt, SURVEY_LIST, unifyInstructions, unifyPrompt, type FactRow } from "./prompts"
import { condenser, writeStage, type Fact, type Reading, type RunStage } from "./reading"
import { accounted, complete, divide, lanes, memberLabel, partition, rowSize, sameMember, samePair, sizeOf } from "./split"
import { TooLong } from "./job"

/** Levantamento por partes e união do elenco (DND-161), para os materiais que não cabem num pedido só. */

/** Alguém do elenco, com o papel que cada parte lhe deu. */
export type Found = AiMember & { roles: AiSegment[]; /** Voltou numa continuação com o nome de alguém já listado. */ again?: true }
export const roleOf = (row: { role: string; facts: string[] }): AiSegment => ({ text: row.role, cites: row.facts, invented: false })
export const found = (row: AiMember): Found => ({ ...row, roles: row.role ? [roleOf(row)] : [] })

export interface Survey {
    parts: Found[][]
    minor: AiMinor[]
    contradictions: AiContradiction[]
    notes: FactRow[]
}

/** Todo fato passa por aqui: vira parte de alguém, do resumo ou dos dois. `count` menor que o do orçamento quando um pedido só já não coube. */
export async function survey(
    run: RunStage<StructureStage>,
    reading: Reading,
    input: { own: string; book: RefBook; list: string; count: number; checked: (row: AiContradiction) => AiSegment[]; step: (done: number, total: number) => Promise<void> },
): Promise<Survey> {
    const { budget, width, context } = reading
    const { own, book, list, count, checked, step } = input
    const instructions = surveyInstructions(own, context.freedom)
    const master = reading.facts.filter((fact) => fact.code.startsWith("M"))
    const rest = reading.facts.filter((fact) => !fact.code.startsWith("M"))
    const room = roomFor(budget, budget.facts, instructions, surveyPrompt({ ...context, facts: master }, { list, max: 0, done: [] }))
    const parts = partition(rest, rowSize, room, count)
    // Os resumos de todas as partes têm de caber juntos no pedido da história.
    const share = Math.floor((budget.facts * 0.6) / Math.max(1, parts.length))
    let done = 0
    await step(0, parts.length)
    const answers = await lanes(parts, width, async (part) => {
        const total = sizeOf(part)
        const read = await divide<Fact, Omit<Survey, "parts"> & { cast: Found[][] }>(part, async (rows, divisible) => {
            const max = Math.max(400, Math.floor((share * sizeOf(rows)) / total))
            const { value, full, turns } = await complete(
                (already) => writeStage(run, reading, book, "survey", surveyOutput, { instructions, prompt: surveyPrompt({ ...context, facts: [...master, ...rows] }, { list, max, done: already }), divisible }, (output) => [...output.cast.map(roleOf), ...output.contradictions.flatMap(checked)]),
                [
                    { key: "cast", max: SURVEY_LIST, label: memberLabel, repeats: sameMember },
                    { key: "minor", max: SURVEY_LIST, label: memberLabel, repeats: sameMember },
                    { key: "contradictions", max: L.contradictions, repeats: samePair },
                ],
            )
            if (full && divisible) throw new TooLong()
            return { cast: castParts(turns.map((turn) => turn.cast)), minor: value.minor, contradictions: value.contradictions, notes: await accounted(rows, value.notes, max, condenser(run, "survey")) }
        })
        await step(++done, parts.length)
        return read
    })
    const all = answers.flat()
    return { parts: all.flatMap((row) => row.cast), minor: all.flatMap((row) => row.minor), contradictions: all.flatMap((row) => row.contradictions), notes: all.flatMap((row) => row.notes) }
}

const slot = (row: { kind: string; name: string }) => `${row.kind}:${nameKey(row.name)}`
export const identityOf = (a: { kind: string; name: string }, b: { kind: string; name: string }) => [slot(a), slot(b)].sort() as [string, string]
const rowOf = (row: Found, i: number) => {
    const label = row.kind in REF_LABELS ? REF_LABELS[row.kind as keyof typeof REF_LABELS] : STRUCTURE_KIND_LABELS[row.kind]
    return `U${i + 1} | ${label} | ${line(row.name)} | ${line(row.aliases.join(", ")) || "—"} | ${line(row.role).slice(0, 200) || "—"}`
}

/** O elenco de um pedido e das continuações dele. Quem volta com o nome de alguém já listado fica à parte, para a união dizer se é a mesma pessoa. */
export function castParts(turns: readonly (readonly AiMember[])[]): Found[][] {
    const seen = new Set<string>()
    const main: Found[] = []
    const again = turns.flatMap((turn) => {
        const rows = turn.map(found)
        const late = rows.filter((row) => seen.has(slot(row)))
        main.push(...rows.filter((row) => !seen.has(slot(row))))
        for (const row of rows) seen.add(slot(row))
        return late.length ? [late.map((row) => ({ ...row, again: true as const }))] : []
    })
    return [main, ...again]
}

type Pair = [number, number]
const pairKey = (pair: Pair) => [...pair].sort((x, y) => x - y).join()
/** Quem é a mesma pessoa entre as partes. O que o mestre já respondeu vale antes da IA; na dúvida, ninguém é unido. */
export async function unify(run: RunStage<StructureStage>, reading: Pick<Reading, "budget" | "width">, parts: readonly Found[][], identities: readonly Identity[], step: (done: number, total: number) => Promise<void>): Promise<{ cast: Found[]; doubts: (Omit<Doubt, "id" | "a" | "b"> & { a: number; b: number })[] }> {
    const all = parts.flat()
    const partOf = parts.flatMap((part, i) => part.map(() => i))
    const slots = all.map(slot)
    const [same, different, doubts]: [Pair[], Pair[], { pair: Pair; reason: string }[]] = [[], [], []]
    const bySlot = new Map<string, number[]>()
    slots.forEach((key, i) => bySlot.set(key, [...(bySlot.get(key) ?? []), i]))
    const [decided, together, separate]: [Set<string>, Pair[], Set<string>] = [new Set(), [], new Set()]
    for (const identity of identities)
        for (const a of bySlot.get(identity.a) ?? [])
            for (const b of bySlot.get(identity.b) ?? [])
                if (a !== b) {
                    if (identity.same) together.push([a, b])
                    else separate.add(pairKey([a, b]))
                    decided.add(pairKey([a, b]))
                }

    if (parts.length > 1 && all.length > 1) {
        const instructions = unifyInstructions()
        const rows = all.map((row, i) => ({ i, text: rowOf(row, i) }))
        const room = roomFor(reading.budget, reading.budget.facts, instructions)
        const size = (row: { text: string }) => row.text.length + 1
        const whole = rows.reduce((sum, row) => sum + size(row), 0) <= room && rows.length <= reading.budget.count
        // Lista grande demais: todo par de metades de pedido é comparado, para nenhum par de nomes ficar sem conferência.
        const half = unifyHalf(room, reading.budget.count)
        const halves = whole ? [rows] : partition(rows, size, half.room, half.count)
        const asks = halves.length === 1 ? [halves[0]!] : pairsOf(halves).map(([a, b]) => [...a, ...b])
        const at = (code: string) => Number(/\d+/.exec(code)?.[0] ?? 0) - 1
        let done = 0
        await step(0, asks.length)
        const answers = await lanes(asks, reading.width, async (group) => {
            const answer = await run("unify", unifyOutput, { instructions, prompt: unifyPrompt(group.map((row) => row.text).join("\n")) })
            await step(++done, asks.length)
            return answer
        })
        const valid = ({ a, b }: { a: string; b: string }): Pair[] => {
            const pair = [at(a), at(b)].sort((x, y) => x - y) as Pair
            return pair[0] !== pair[1] && all[pair[0]] && all[pair[1]] && !decided.has(pair.join()) ? [pair] : []
        }
        for (const answer of answers) {
            same.push(...answer.same.flatMap(valid))
            different.push(...answer.different.flatMap(valid))
            doubts.push(...answer.doubt.flatMap((row) => valid(row).map((pair) => ({ pair, reason: row.reason }))))
        }
    }
    const told = new Set([...decided, ...[...different, ...doubts.map((row) => row.pair)].map(pairKey)])
    const claimed = new Map<string, number>()
    all.forEach((row, i) => {
        if (!row.is) return
        const first = claimed.get(row.is)
        if (first === undefined) claimed.set(row.is, i)
        else same.push([first, i])
    })
    for (const list of bySlot.values()) {
        if (list.length < 2) continue
        const twins = new Set(list.map((i) => partOf[i])).size < list.length
        for (const [n, a] of list.entries())
            for (const b of list.slice(n + 1)) {
                if (partOf[a] === partOf[b] || told.has(`${a},${b}`)) continue
                // Uma parte, ou a continuação dela, já separou dois com este nome: não dá para saber de qual se fala.
                if ((twins || all[a]!.again || all[b]!.again) && !same.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) doubts.push({ pair: [a, b], reason: "Há mais de um com este nome nos materiais." })
                else same.push([a, b])
            }
    }

    const root = all.map((_, i) => i)
    const top = (i: number): number => (root[i] === i ? i : top(root[i]!))
    const members = (i: number) => all.flatMap((_, j) => (top(j) === i ? [j] : []))
    const join = (pairs: readonly Pair[], apart: ReadonlySet<string>) => {
        for (const [a, b] of pairs) {
            const [x, y] = [top(a), top(b)].sort((m, n) => m - n) as Pair
            if (x === y || (apart.size && members(x).some((m) => members(y).some((n) => apart.has(pairKey([m, n])))))) continue
            root[y] = x
        }
    }
    // O mestre primeiro: só outra decisão dele impede. Depois a IA, que não junta, nem por um terceiro, quem é diferente ou ainda está em dúvida.
    join(together, separate)
    const apart = new Set([...separate, ...different.map(pairKey)])
    join(same, new Set([...apart, ...doubts.map((row) => pairKey(row.pair))]))
    const roots = all.flatMap((_, i) => (top(i) === i ? [i] : []))
    const place = new Map(roots.map((i, at) => [i, at]))
    const cast = roots.map((i): Found => {
        const group = members(i).map((j) => all[j]!)
        const first = group[0]!
        const names = new Map([...group.slice(1).map((row) => row.name), ...group.flatMap((row) => row.aliases)].map((name) => [nameKey(name), name]))
        names.delete(nameKey(first.name))
        return { ...first, is: group.find((row) => row.is)?.is ?? null, aliases: [...names.values()], roles: group.flatMap((row) => row.roles), facts: [...new Set(group.flatMap((row) => row.facts))] }
    })
    const seen = new Set<string>()
    return {
        cast,
        doubts: doubts.flatMap(({ pair, reason }) => {
            const [a, b] = pair.map((i) => place.get(top(i))!).sort((x, y) => x - y) as Pair
            if (a === b || seen.has(`${a},${b}`) || apart.has(pairKey(pair))) return []
            seen.add(`${a},${b}`)
            return [{ a, b, reason }]
        }),
    }
}
