import { isExpected } from "../adventures/party"
import type { GroupExperience } from "../format/constants"
import { timeOf } from "../play/pacing"
import type { PlayPace } from "../play/types"
import type { Rating, Terrain } from "./constants"
import { assess, type Gap } from "./difficulty"
import { downed, entered, fights, formation } from "./lineup"
import type { Hero, Unit, Wave } from "./types"

/**
 * Quanto a luta deve durar (DND-177), sempre em faixa e com o que falta à vista. Os números são premissas nossas, não regra de D&D, e
 * ficam todos aqui. Módulo puro: estimar nunca muda o encontro.
 */
export interface Range {
    min: number
    max: number
}
/** Rodadas pela dificuldade já ajustada ao terreno. */
export const DURATION_ROUNDS: Record<Rating, Range> = { below: { min: 1, max: 3 }, low: { min: 2, max: 3 }, moderate: { min: 3, max: 4 }, high: { min: 3, max: 5 }, above: { min: 4, max: 6 } }
/** Minutos do turno de cada um. */
export const DURATION_TURNS: Record<"hero" | "creature", Range> = { hero: { min: 1.5, max: 3 }, creature: { min: 0.5, max: 1 } }
/** Montar a cena e rolar a iniciativa. */
export const DURATION_SETUP = 5
export const DURATION_EXPERIENCE: Record<GroupExperience, number> = { beginner: 1.25, mixed: 1, experienced: 0.8 }
/** Passo do arredondamento: um número exato pareceria uma promessa. */
const STEP = 5
/** Rodadas completas a partir das quais vale o ritmo real da mesa. */
const MEASURED = 2
const MINUTE = 60_000

const rounded = ({ min, max }: Range): Range => ({ min: Math.floor(min / STEP + 1e-9) * STEP, max: Math.ceil(max / STEP - 1e-9) * STEP })
const times = (a: Range, b: Range): Range => ({ min: a.min * b.min, max: a.max * b.max })

export interface DurationInput {
    units: readonly Unit[]
    heroes: readonly Hero[]
    waves: readonly (Pick<Wave, "id"> & { appliedAt: unknown })[]
    terrain: Terrain
    experience: GroupExperience | null
}
export interface Duration {
    /** Em minutos, já arredondada. Nula: não há como dizer, e `missing` diz por quê. */
    range: Range | null
    /** Falta a ficha ou o nível de desafio de alguém: a luta dura isto ou mais. */
    atLeast: boolean
    missing: "party" | "level" | "enemies" | null
    gaps: Gap[]
    rounds: Range | null
    /** O que cada reforço ainda não chamado acrescenta. */
    waves: { waveId: string; range: Range }[]
}

type Part = Pick<Duration, "atLeast" | "missing" | "gaps" | "rounds"> & { /** Minutos de uma rodada. */ round: Range | null }
/** A conta de quem entrou no começo e nestes reforços. */
function partOf({ units, heroes, waves, terrain, experience }: DurationInput, called: ReadonlySet<string>, standing: (unit: Unit) => boolean = () => true): Part {
    const rows = formation(units, waves).flatMap((unit) => (unit.waveId === null || called.has(unit.waveId) ? [{ ...unit, waveId: null }] : []))
    const { stages, gaps, counted } = assess(rows, heroes, [], terrain)
    const rating = stages[0]!.adjusted
    const missing = gaps.some((gap) => gap.kind === "party") ? "party" : gaps.some((gap) => gap.kind === "level") ? "level" : counted.enemies.length ? null : "enemies"
    const base = { atLeast: stages[0]!.partial, missing, gaps } as const
    if (missing || !rating) return { ...base, rounds: null, round: null }
    const creatures = rows.filter((unit) => fights(unit) && standing(unit)).length
    const factor = experience ? DURATION_EXPERIENCE[experience] : 1
    const { hero, creature } = DURATION_TURNS
    return { ...base, rounds: DURATION_ROUNDS[rating], round: { min: (counted.heroes.length * hero.min + creatures * creature.min) * factor, max: (counted.heroes.length * hero.max + creatures * creature.max) * factor } }
}
const calledOf = (waves: DurationInput["waves"]) => new Set(waves.filter((wave) => wave.appliedAt).map((wave) => wave.id))

export function estimateDuration(input: DurationInput): Duration {
    const called = calledOf(input.waves)
    const { rounds, round, ...base } = partOf(input, called)
    if (!rounds || !round) return { ...base, range: null, rounds: null, waves: [] }
    const minutes = times(rounds, round)
    const waves = input.waves.flatMap(({ id, appliedAt }) => {
        const next = appliedAt ? null : partOf(input, new Set([...called, id]))
        if (!next?.rounds || !next.round) return []
        const whole = times(next.rounds, next.round)
        return whole.max > minutes.max ? [{ waveId: id, range: rounded({ min: whole.min - minutes.min, max: whole.max - minutes.max }) }] : []
    })
    return { ...base, rounds, range: rounded({ min: minutes.min + DURATION_SETUP, max: minutes.max + DURATION_SETUP }), waves }
}

/** Horas gravadas pelo servidor: o começo da luta e o da rodada de agora. */
export interface FightClock {
    startedAt: number
    roundAt: number
}
/** Minutos de cada rodada desta mesa, sem as pausas da partida. Nulo: ainda não há rodadas suficientes. */
export function measuredRound(clock: FightClock | null, round: number, pace: Pick<PlayPace, "track" | "legacy"> | null): number | null {
    const done = round - 1
    if (!clock || done < MEASURED) return null
    const played = pace ? timeOf(pace, clock.roundAt).total - timeOf(pace, clock.startedAt).total : clock.roundAt - clock.startedAt
    return played > 0 ? played / MINUTE / done : null
}

export interface Remaining extends Pick<Duration, "range" | "atLeast" | "missing" | "gaps"> {
    /** O tempo por rodada é o desta mesa, e não o previsto. */
    measured: boolean
    /** Nenhum inimigo de pé na iniciativa. */
    over: boolean
}
/**
 * A linha do roteiro que vale para cada ficha da iniciativa, pela chave. A mesma ficha pode ter outra linha, de um reforço por chamar e até
 * de outro lado: vale a que entrou na mesa. Quem o mestre pôs na ordem por fora do plano usa a do momento que já chegou ou, sem ela, a primeira.
 */
function linesOf(units: readonly Unit[], waves: DurationInput["waves"], here: (unit: Unit) => boolean): ReadonlySet<string> {
    const loose = units.map((unit) => ({ ...unit, listed: true, out: false }))
    const lines = new Map<string | null, string>()
    for (const { npcId, key } of [...entered(units, waves), ...formation(loose.filter(here), waves), ...formation(loose, waves)]) if (!lines.has(npcId)) lines.set(npcId, key)
    return new Set(lines.values())
}
/**
 * O que ainda falta da luta em andamento: a parte das rodadas previstas que os PV dos inimigos em jogo dizem que resta. `fighters`: quem
 * está na iniciativa. Ela manda, e não o plano: quem foi para a cena mas ficou fora dela não luta.
 */
export function remainingDuration(input: DurationInput, { measured, fighters }: { measured: number | null; fighters: readonly string[] }): Remaining {
    const inside = new Set(fighters)
    const called = calledOf(input.waves)
    const here = (unit: Unit) => unit.waveId === null || called.has(unit.waveId)
    const fighting = (unit: Unit) => !!unit.npcId && inside.has(`npc:${unit.npcId}`)
    const lines = linesOf(input.units.filter(fighting), input.waves, here)
    const units = input.units.flatMap((unit) => {
        if (fighting(unit)) return lines.has(unit.key) ? [{ ...unit, listed: true, out: false, waveId: null }] : []
        // Quem caiu e saiu da ordem conta como a parte da luta que já passou.
        return unit.npcId && downed(unit) && here(unit) ? [unit] : []
    })
    const heroes = input.heroes.flatMap((hero) => (isExpected(hero) ? [hero] : inside.has(`character:${hero.characterId}`) ? [{ ...hero, out: false }] : []))
    const { rounds, round, ...base } = partOf({ ...input, units, heroes }, called, (unit) => !downed(unit))
    const foes = formation(units, input.waves).filter((unit) => unit.side === "enemy")
    const total = foes.reduce((sum, unit) => sum + (unit.hp?.max ?? 0), 0)
    const left = foes.reduce((sum, unit) => sum + Math.min(unit.hp?.max ?? 0, Math.max(0, unit.hp?.current ?? 0)), 0)
    if (foes.every(downed) && input.units.some((unit) => unit.npcId && unit.side === "enemy")) return { ...base, range: null, measured: false, over: true }
    if (!rounds || !round) return { ...base, range: null, measured: false, over: false }
    const share = total ? left / total : 1
    // Com alguém de pé, falta pelo menos uma rodada.
    const still = { min: Math.max(1, rounds.min * share), max: Math.max(1, rounds.max * share) }
    return { ...base, range: rounded(times(still, measured === null ? round : { min: measured, max: measured })), measured: measured !== null, over: false }
}
