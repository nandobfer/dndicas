import { PLAN_LIMITS } from "../plan/constants"
import { timingOf, type PrepTiming } from "../session-prep/timing"
import { emptyBlock } from "../session-prep/types"
import { TIMING } from "./constants"
import type { TimingDto, TimingEncounter, TimingFight, TimingSample, TimingScene, TimingSession, TimingSummaryDto } from "./types"

/** Previsto e real de cada cena, e a estimativa que o tempo de mesa sugere (DND-180). A tela e o servidor fazem a mesma conta aqui. Módulo puro. */

const MINUTE = 60_000
export type Without = ReadonlySet<string>
const NONE: Without = new Set()

export function median(values: readonly number[]): number | null {
    if (!values.length) return null
    const sorted = values.toSorted((a, b) => a - b)
    const half = Math.floor(sorted.length / 2)
    return sorted.length % 2 ? sorted[half]! : (sorted[half - 1]! + sorted[half]!) / 2
}

const isAlike = ({ version }: Pick<TimingSample | TimingFight, "version">) => version === "same" || version === "revised"
export const isComparable = (sample: TimingSample) => sample.state === "done" && isAlike(sample)
/** Quanto passou do previsto, em ms; negativo, sobrou. Nulo: não havia previsão. */
export const excessOf = ({ played, planned }: Pick<TimingSample, "played" | "planned">) => (planned === null ? null : played - planned * MINUTE)
export function isLong(sample: Pick<TimingSample, "played" | "planned">): boolean {
    const excess = excessOf(sample)
    return excess !== null && excess >= TIMING.long.minutes * MINUTE && excess > sample.planned! * MINUTE * TIMING.long.ratio
}

export const roundedMinutes = (ms: number) => Math.min(PLAN_LIMITS.minutes, Math.max(TIMING.step, Math.round(ms / MINUTE / TIMING.step) * TIMING.step))
/** Uma diferença que nem a mesa percebe não vira sugestão. */
const isWorth = (now: number | null, next: number) => now === null || (Math.abs(next - now) >= TIMING.change.minutes && Math.abs(next - now) >= now * TIMING.change.ratio)

export interface SceneStats {
    /** As que entram na conta. */
    counted: TimingSample[]
    /** As que ficam de fora mesmo tendo acontecido, com o motivo na própria amostra. */
    apart: TimingSample[]
    /** Em ms. */
    median: number | null
    range: { min: number; max: number } | null
    skipped: number
    /** Execuções em que se sabe se a cena foi jogada ou pulada: a base da frequência. */
    decided: number
    long: number
    /** As de `counted` que tinham previsão. */
    planned: number
    /** O meio de quanto passou do previsto, em ms. */
    excess: number | null
    revisited: number
    /** Só o tempo das revisitas, somado, em ms. */
    again: number
    revised: number
    /** Minutos sugeridos; nulo, faltam execuções ou a estimativa de agora já serve. */
    suggestion: number | null
}
export function sceneStats(scene: Pick<TimingScene, "samples" | "minutes">, without: Without = NONE): SceneStats {
    const samples = scene.samples.filter((sample) => !without.has(sample.run))
    const counted = samples.filter(isComparable)
    const times = counted.map((sample) => sample.played)
    const middle = median(times)
    const next = middle === null ? null : roundedMinutes(middle)
    const skipped = samples.filter((sample) => sample.state === "skipped" && sample.version !== "changed").length
    const excesses = counted.flatMap((sample) => excessOf(sample) ?? [])
    return {
        counted,
        apart: samples.filter((sample) => !isComparable(sample) && sample.state !== "unplayed"),
        median: middle,
        range: times.length ? { min: Math.min(...times), max: Math.max(...times) } : null,
        skipped,
        decided: skipped + counted.length,
        long: counted.filter(isLong).length,
        planned: excesses.length,
        excess: median(excesses),
        revisited: counted.filter((sample) => sample.visits > 1).length,
        again: counted.reduce((sum, sample) => sum + sample.played - sample.first, 0),
        revised: counted.filter((sample) => sample.version === "revised").length,
        suggestion: next !== null && counted.length >= TIMING.sample && isWorth(scene.minutes, next) ? next : null,
    }
}

/** Uma execução nestas cenas. `complete`: todas têm desfecho e medida, e só assim o total é o da aventura; nas outras, é a soma do que foi medido. */
export interface RunTotal {
    run: string
    complete: boolean
    scenes: number
    /** Em ms. */
    played: number
    /** Previsto e jogado só das cenas que tinham previsão. Nulo: nenhuma tinha. */
    against: { planned: number; played: number } | null
}
export function runTotal(scenes: readonly Pick<TimingScene, "samples">[], run: string): RunTotal {
    const samples = scenes.map((scene) => scene.samples.find((sample) => sample.run === run))
    const counted = samples.flatMap((sample) => (sample && isComparable(sample) ? [sample] : []))
    const planned = counted.filter((sample) => sample.planned !== null)
    return {
        run,
        complete: counted.length > 0 && samples.every((sample) => sample && (isComparable(sample) || (sample.state === "skipped" && sample.version !== "changed"))),
        scenes: counted.length,
        played: counted.reduce((sum, sample) => sum + sample.played, 0),
        against: planned.length ? { planned: planned.reduce((sum, sample) => sum + sample.planned! * MINUTE, 0), played: planned.reduce((sum, sample) => sum + sample.played, 0) } : null,
    }
}

export interface Comparison {
    runs: RunTotal[]
    /** O meio dos totais das execuções completas, em ms. */
    total: number | null
    complete: number
    /** Cenas com ao menos uma execução comparável. */
    covered: number
    scenes: number
    /** As que mais passam do previsto, da maior para a menor. */
    bottlenecks: { scene: TimingScene; stats: SceneStats }[]
}
export function compare({ sessions, runs }: Pick<TimingDto, "sessions" | "runs">, without: Without = NONE): Comparison {
    const scenes = sessions.flatMap((session) => session.scenes)
    const rows = scenes.map((scene) => ({ scene, stats: sceneStats(scene, without) }))
    const totals = runs.flatMap(({ key }) => (without.has(key) ? [] : [runTotal(scenes, key)]))
    const complete = totals.filter((row) => row.complete)
    return {
        runs: totals,
        total: median(complete.map((row) => row.played)),
        complete: complete.length,
        covered: rows.filter(({ stats }) => stats.counted.length).length,
        scenes: scenes.length,
        // Uma noite só não diz que a cena é um gargalo.
        bottlenecks: rows
            .filter(({ stats }) => stats.planned >= TIMING.sample && stats.excess! >= TIMING.long.minutes * MINUTE)
            .toSorted((a, b) => b.stats.excess! - a.stats.excess!)
            .slice(0, TIMING.bottlenecks),
    }
}

export interface Suggestion {
    session: Pick<TimingSession, "id" | "title">
    scene: TimingScene
    stats: SceneStats
    minutes: number
}
/** Só do que ainda vai ser jogado aqui: o que já aconteceu não muda. */
export const suggestionsIn = (sessions: readonly TimingSession[], without: Without = NONE): Suggestion[] =>
    sessions.flatMap(({ id, title, scenes }) =>
        scenes.flatMap((scene): Suggestion[] => {
            const stats = scene.played ? null : sceneStats(scene, without)
            return stats?.suggestion ? [{ session: { id, title }, scene, stats, minutes: stats.suggestion }] : []
        }),
    )

/** A soma da sessão com estas durações no lugar das de agora. */
export const sessionTiming = ({ scenes, target }: Pick<TimingSession, "scenes" | "target">, oneShot: boolean, minutes: ReadonlyMap<string, number> = new Map()): PrepTiming =>
    timingOf(
        scenes.map((scene) => scene.id),
        scenes.map((scene) => ({ sceneId: scene.id, removed: false, content: { ...emptyBlock("pace"), required: scene.required, minutes: minutes.get(scene.id) ?? scene.minutes } })),
        { minutes: target },
        oneShot,
    )

export const summaryOf = ({ sessions, runs }: Pick<TimingDto, "sessions" | "runs">): TimingSummaryDto => ({
    measured: compare({ sessions, runs }).runs.filter((run) => run.scenes > 0).length,
    runs: runs.length,
    suggestions: suggestionsIn(sessions).length,
})

export interface EncounterStats {
    fights: number
    /** Em minutos. */
    median: number
    /** O meio das faixas estimadas, em minutos. */
    estimate: number
}
export function encounterStats({ fights }: Pick<TimingEncounter, "fights">, without: Without = NONE): EncounterStats | null {
    const counted = fights.filter((fight) => isAlike(fight) && !without.has(fight.run))
    if (!counted.length) return null
    return { fights: counted.length, median: median(counted.map((fight) => fight.minutes))!, estimate: median(counted.map(({ estimate }) => (estimate.min + estimate.max) / 2))! }
}
