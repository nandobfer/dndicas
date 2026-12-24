import type { PrepContentOf, PrepRef } from "../session-prep/schema"
import { COINS, COINS_LINE, COIN_LABELS, REWARD_LIMITS, type Coins, type RewardType } from "./constants"

/** Contas do prêmio (DND-138): saldo, divisão e posse. Módulo puro. */

export const noCoins = (): Coins => ({ pp: 0, gp: 0, ep: 0, sp: 0, cp: 0 })
export const hasCoins = (coins: Coins | null | undefined): coins is Coins => !!coins && COINS.some((coin) => coins[coin] > 0)
const each = (fn: (coin: (typeof COINS)[number]) => number) => Object.fromEntries(COINS.map((coin) => [coin, fn(coin)])) as Coins
export const addCoins = (a: Coins, b: Coins) => each((coin) => a[coin] + b[coin])
/** `null`: faltou moeda de algum tipo. Nunca troca uma pela outra. */
export const takeCoins = (from: Coins, coins: Coins): Coins | null => (COINS.some((coin) => from[coin] < coins[coin]) ? null : each((coin) => from[coin] - coins[coin]))
export const coinsText = (coins: Coins) => COINS.flatMap((coin) => (coins[coin] ? [`${coins[coin].toLocaleString("pt-BR")} ${COIN_LABELS[coin]}`] : [])).join(", ")

/** Divisão igual. A sobra não vai para ninguém: o mestre decide. */
export function splitCoins(total: Coins, people: number): { share: Coins; rest: Coins } {
    if (people < 1) return { share: noCoins(), rest: total }
    const share = each((coin) => Math.floor(total[coin] / people))
    return { share, rest: each((coin) => total[coin] - share[coin] * people) }
}

/** Quanto de uma linha: unidades de um item ou moedas. */
export interface Amount {
    count: number
    coins: Coins | null
}
export interface Holding extends Amount {
    characterId: string
    /** Nome do personagem na última mudança: o histórico continua legível sem a ficha. */
    name: string
    /** A linha criada na ficha; `null` quando não há (moedas, prêmio narrativo ou só o registro). */
    rowId: string | null
}
export interface PlannedLine extends Amount {
    id: string
    name: string
    type: RewardType
    ref: PrepRef | null
}

/** O que o trecho promete, com as moedas como última linha. O documento é revelado, e não entregue. */
export function linesOf(content: PrepContentOf<"reward">): PlannedLine[] {
    const items = content.items.flatMap(({ id, name, type = "treasure", ref, count }): PlannedLine[] => (type === "document" ? [] : [{ id, name, type, ref, count, coins: null }]))
    return hasCoins(content.coins) ? [...items, { id: COINS_LINE, name: "Moedas", type: "treasure", ref: null, count: 0, coins: content.coins }] : items
}

const nature = (type: RewardType) => (type === "narrative" ? "narrative" : "item")
/**
 * Onde a posse de uma linha fica guardada. O que já foi entregue como item de ficha continua assim: se o mestre a muda para prêmio
 * narrativo (ou o contrário), o que ela promete agora é outra linha, e a antiga ainda pode ser transferida ou desfeita.
 */
export function lineKey(moved: Readonly<Record<string, { type: RewardType }>>, { id, type }: Pick<PlannedLine, "id" | "type">): string {
    const known = moved[id]
    return known && nature(known.type) !== nature(type) ? `${id}:${nature(type)}` : id
}

const sum = (rows: readonly Amount[]): Amount => rows.reduce<Amount>((total, row) => ({ count: total.count + row.count, coins: row.coins ? addCoins(total.coins ?? noCoins(), row.coins) : total.coins }), { count: 0, coins: null })
export const given = (holdings: readonly Holding[]) => sum(holdings)
/** O que falta entregar. Se o roteiro diminuiu depois da entrega, não falta nada (e nada é tomado de volta). */
export function remainingOf(line: Pick<PlannedLine, keyof Amount>, holdings: readonly Holding[]): Amount {
    const out = given(holdings)
    return { count: Math.max(0, line.count - out.count), coins: line.coins ? each((coin) => Math.max(0, line.coins![coin] - (out.coins?.[coin] ?? 0))) : null }
}
export const isEmpty = ({ count, coins }: Amount) => count <= 0 && !hasCoins(coins)
/** `amount` cabe em `available`. */
export const fits = (amount: Amount, available: Amount) => amount.count <= available.count && (!amount.coins || !!takeCoins(available.coins ?? noCoins(), amount.coins))

export function give(holdings: readonly Holding[], to: Pick<Holding, "characterId" | "name" | "rowId">, amount: Amount): Holding[] {
    const had = holdings.find((row) => row.characterId === to.characterId)
    if (!had) return [...holdings, { ...to, ...amount }]
    return holdings.map((row) => (row === had ? { ...row, ...sum([row, amount]), name: to.name, rowId: to.rowId ?? row.rowId } : row))
}
/** `null`: ele não tem tudo isso. Quem fica sem nada sai da lista. */
export function take(holdings: readonly Holding[], characterId: string, amount: Amount): Holding[] | null {
    const had = holdings.find((row) => row.characterId === characterId)
    if (!had || !fits(amount, had)) return null
    const left: Holding = { ...had, count: had.count - amount.count, coins: amount.coins ? takeCoins(had.coins!, amount.coins) : had.coins }
    return holdings.flatMap((row) => (row !== had ? [row] : isEmpty(left) ? [] : [left]))
}

export const listNames = (names: readonly string[]) => new Intl.ListFormat("pt-BR", { type: "conjunction" }).format(names)
export const amountText = (name: string, { count, coins }: Amount, type: RewardType = "treasure") => (coins ? coinsText(coins) : type === "narrative" ? name : `${count}× ${name}`)
export const clampCoins = (value: number) => Math.min(REWARD_LIMITS.coins, Math.max(0, Math.floor(value) || 0))
