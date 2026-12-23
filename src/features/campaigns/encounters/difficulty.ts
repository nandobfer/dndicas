import { DIFFICULTIES, RATINGS, type Difficulty, type Rating, type Terrain } from "./constants"
import { formation } from "./lineup"
import type { Hero, Unit } from "./types"

/**
 * Dificuldade pelas regras de 2024 (SRD 5.2.1, "Combat Encounters"): cada personagem soma o valor do próprio nível e cada inimigo gasta o
 * XP dele, sem multiplicador. É estimativa, não garantia. Módulo puro.
 */
const BUDGET: Record<Difficulty, readonly number[]> = {
    low: [50, 100, 150, 250, 500, 600, 750, 1000, 1300, 1600, 1900, 2200, 2600, 2900, 3300, 3800, 4500, 5000, 5500, 6400],
    moderate: [75, 150, 225, 375, 750, 1000, 1300, 1700, 2000, 2300, 2900, 3700, 4200, 4900, 5400, 6100, 7200, 8700, 10700, 13200],
    high: [100, 200, 400, 500, 1100, 1400, 1700, 2100, 2600, 3100, 4100, 4700, 5400, 6200, 7800, 9800, 11700, 14200, 17200, 22000],
}
export type Budget = Record<Difficulty, number>
export function partyBudget(levels: readonly number[]): Budget {
    const sum = (difficulty: Difficulty) => levels.reduce((total, level) => total + (BUDGET[difficulty][Math.min(20, Math.max(1, Math.trunc(level))) - 1] ?? 0), 0)
    return { low: sum("low"), moderate: sum("moderate"), high: sum("high") }
}
/** O orçamento é um teto: gastar exatamente o de Moderada ainda é Moderada. A regra não nomeia o que gasta menos da metade de Baixa. */
export function rate(xp: number, budget: Budget): Rating {
    if (xp * 2 < budget.low) return "below"
    return DIFFICULTIES.find((difficulty) => xp <= budget[difficulty]) ?? "above"
}
/** A faixa que a tela mostra: a da conta com o ajuste do terreno declarado pelo mestre. */
const adjust = (rating: Rating, terrain: Terrain): Rating => RATINGS[Math.min(RATINGS.length - 1, Math.max(0, RATINGS.indexOf(rating) + (terrain === "party" ? -1 : terrain === "enemies" ? 1 : 0)))]!

export type Gap = { kind: "party" } | { kind: "level" | "sheet" | "cr"; names: string[] }
export type Warning =
    | { kind: "crowd"; enemies: number; heroes: number }
    | { kind: "strong"; names: string[] }
    | { kind: "variety"; count: number }
    | { kind: "weak"; count: number }
    | { kind: "hurt" | "down" | "tired" | "afflicted"; names: string[] }
export interface Stage {
    /** Nulo: só o início; com reforço, tudo que entrou até ele. */
    waveId: string | null
    xp: number
    enemies: number
    /** Nulo: falta gente ou nível para dizer. */
    rating: Rating | null
    /** Com o ajuste do terreno declarado pelo mestre. */
    adjusted: Rating | null
    /** Faltam dados: o valor real é este ou mais. */
    partial: boolean
}
export interface Assessment {
    budget: Budget | null
    terrain: Terrain
    stages: Stage[]
    counted: { heroes: Hero[]; enemies: Unit[]; outside: Unit[]; /** A mesma ficha em mais de uma linha: conta uma vez. */ repeated: string[] }
    gaps: Gap[]
    warnings: Warning[]
}
const crValue = (cr: string) => (cr.includes("/") ? Number(cr.split("/")[0]) / Number(cr.split("/")[1]) : Number(cr))
const unique = (names: string[]) => [...new Set(names)]

export function assess(units: readonly Unit[], heroes: readonly Hero[], waves: readonly { id: string }[], terrain: Terrain): Assessment {
    const playing = formation(units, waves)
    const enemies = playing.filter((unit) => unit.side === "enemy")
    const party = heroes.filter((hero) => !hero.out)
    const known = party.flatMap((hero) => (hero.level === null ? [] : [hero.level]))
    const complete = party.length > 0 && known.length === party.length
    const budget = known.length ? partyBudget(known) : null
    const gaps: Gap[] = []
    if (!party.length) gaps.push({ kind: "party" })
    const missing = (kind: "level" | "sheet" | "cr", names: string[]) => names.length && gaps.push({ kind, names: unique(names) })
    missing("level", party.filter((hero) => hero.level === null).map((hero) => hero.name))
    missing("sheet", enemies.filter((unit) => !unit.npcId).map((unit) => unit.name))
    missing("cr", enemies.filter((unit) => unit.npcId && unit.xp === null).map((unit) => unit.name))

    const order = [null, ...waves.map((wave) => wave.id)]
    const stages = order.map((waveId, at): Stage => {
        const entered = new Set(order.slice(0, at + 1))
        const rows = enemies.filter((unit) => entered.has(unit.waveId))
        const xp = rows.reduce((sum, unit) => sum + (unit.xp ?? 0), 0)
        const rating = budget && complete ? rate(xp, budget) : null
        return { waveId, xp, enemies: rows.length, rating, adjusted: rating && adjust(rating, terrain), partial: rows.some((unit) => unit.xp === null) }
    })

    const warnings: Warning[] = []
    const crowd = enemies.length
    if (party.length && crowd > party.length * 2) warnings.push({ kind: "crowd", enemies: crowd, heroes: party.length })
    const level = known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null
    const strong = level === null ? [] : enemies.filter((unit) => unit.cr !== null && crValue(unit.cr) > level)
    if (strong.length) warnings.push({ kind: "strong", names: unique(strong.map((unit) => unit.name)) })
    const kinds = new Set(enemies.map((unit) => unit.kin)).size
    if (kinds > 3) warnings.push({ kind: "variety", count: kinds })
    const weak = enemies.filter((unit) => unit.cr === "0").length
    if (weak && (weak > party.length || weak * 2 > crowd)) warnings.push({ kind: "weak", count: weak })
    const about = (kind: "hurt" | "down" | "tired" | "afflicted", rows: Hero[]) => rows.length && warnings.push({ kind, names: rows.map((hero) => hero.name) })
    about("down", party.filter((hero) => hero.hp && hero.hp.current <= 0))
    about("hurt", party.filter((hero) => hero.hp && hero.hp.current > 0 && hero.hp.current * 2 <= hero.hp.max))
    about("tired", party.filter((hero) => hero.exhaustion > 0))
    about("afflicted", party.filter((hero) => hero.conditions.length > 0))
    const repeated = unique(units.filter((unit) => unit.listed && !unit.out && !playing.includes(unit)).map((unit) => unit.name))
    return { budget, terrain, stages, counted: { heroes: party, enemies, outside: playing.filter((unit) => unit.side !== "enemy"), repeated }, gaps, warnings }
}

export interface Suggestion {
    /** `out`: deixar fora; `in`: trazer de volta. */
    kind: "out" | "in"
    keys: string[]
    names: { name: string; count: number }[]
    xp: number
    rating: Rating
}
/**
 * O menor ajuste que deixa o encontro inteiro na dificuldade desejada. Só fala de quem o mestre pode mexer: reduzir deixa a ficha fora e
 * aumentar traz de volta quem já foi deixado de fora. Nada muda sem o mestre aceitar.
 */
export function suggest(units: readonly Unit[], assessment: Assessment, target: Difficulty): Suggestion | null {
    const { budget, counted, gaps, terrain } = assessment
    if (!budget || gaps.length) return null
    const total = counted.enemies.reduce((sum, unit) => sum + unit.xp!, 0)
    // A mesma leitura que a tela mostra: o terreno já pode ter posto o encontro na meta.
    const read = (xp: number) => adjust(rate(xp, budget), terrain)
    const goal = RATINGS.indexOf(target)
    const now = read(total)
    if (now === target || !counted.enemies.length) return null
    const over = RATINGS.indexOf(now) > goal
    const present = units.filter((unit) => unit.listed && !unit.out)
    const spare = units.filter((unit, i) => unit.listed && unit.out && unit.side === "enemy" && unit.xp !== null && !present.some((row) => row.npcId === unit.npcId) && !units.slice(0, i).some((row) => row.listed && row.out && row.side === "enemy" && row.npcId === unit.npcId))
    const pool = (over ? counted.enemies : spare)
        .filter((unit) => unit.xp! > 0)
        // Reforço primeiro: o começo do encontro muda o menos possível.
        .sort((a, b) => Number(!!b.waveId) - Number(!!a.waveId) || b.xp! - a.xp! || b.key.localeCompare(a.key))
    let xp = total
    const picked: Unit[] = []
    for (const unit of pool) {
        if (read(xp) === target) break
        const next = xp + (over ? -unit.xp! : unit.xp!)
        if (over ? read(next) === "below" || counted.enemies.length - picked.length === 1 : RATINGS.indexOf(read(next)) > goal) continue
        xp = next
        picked.push(unit)
    }
    if (!picked.length) return null
    const names = unique(picked.map((unit) => unit.name)).map((name) => ({ name, count: picked.filter((unit) => unit.name === name).length }))
    // Para sair, a ficha sai de todas as linhas em que está.
    const keys = over ? picked.flatMap((unit) => present.filter((row) => row === unit || (unit.npcId && row.npcId === unit.npcId)).map((row) => row.key)) : picked.map((unit) => unit.key)
    return { kind: over ? "out" : "in", keys, names, xp, rating: read(xp) }
}
