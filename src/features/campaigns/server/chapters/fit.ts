import { roomFor, type Budget } from "../structure/capacity"
import type { Context } from "../structure/prompts"
import { lanes, shorten, type Reading } from "../structure/reading"
import { condense, once, type AskCondensed } from "../structure/split"

/** O contexto da campanha dentro de cada pedido (DND-161), comum a capítulos e sessões: resumido quando não cabe, nunca cortado. */

/** Marca do que o grupo não conhece: continua na linha mesmo depois de resumida. */
export const SECRET = " (os jogadores não sabem)"

/** Partes de um pedido que o contexto da campanha e o que esta rodada já escreveu podem ocupar. */
export const contextRoom = (budget: Budget) => Math.floor(budget.total * 0.25)
export const outlineRoom = (budget: Budget) => Math.floor(budget.total * 0.1)
/** Para os nomes do que já veio, quando uma lista cheia é continuada. */
const SPARE = " ".repeat(5000)

/** Quando os fatos não cabem num pedido, um resumo só, pago uma vez, serve a todas as etapas da rodada. */
export function digested(reading: Reading, ask: AskCondensed): Reading {
    const { facts, budget, width, apart } = reading
    return { ...reading, digest: [once(() => condense({ rows: facts, room: Math.floor(budget.facts * 0.4), budget, width, ask, apart }))] }
}

/** Os textos juntos no espaço dado: os curtos ficam inteiros e os longos dividem o que sobra. Cada um é resumido sozinho, sem se misturar com outro. */
export async function fitTexts<T extends object>(reading: Pick<Reading, "budget" | "width">, ask: AskCondensed, texts: T, keys: readonly (keyof T)[], room: number): Promise<T> {
    const textOf = (key: keyof T) => (texts[key] as string | undefined) ?? ""
    if (keys.reduce((sum, key) => sum + textOf(key).length, 0) <= room) return texts
    let left = room
    const spaces = [...keys]
        .sort((a, b) => textOf(a).length - textOf(b).length)
        .map((key, i) => {
            const space = Math.min(textOf(key).length, Math.floor(left / (keys.length - i)))
            left -= space
            return { key, space }
        })
        .filter(({ key }) => textOf(key))
    const short = await lanes(spaces, reading.width, async ({ key, space }) => [key, await shorten(reading, ask, textOf(key), space, SECRET)] as const)
    return { ...texts, ...Object.fromEntries(short) }
}

/** Os fatos de um pedido, no espaço que o resto dele deixar. */
export const factsFor = ({ budget, context }: Pick<Reading, "budget" | "context">, instructions: string, promptOf: (facts: Context) => string, pick: (room: number) => Promise<Context>, cap = budget.facts) => pick(roomFor(budget, cap, instructions, promptOf({ ...context, facts: [] }), SPARE))
