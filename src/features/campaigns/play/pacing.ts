import { CHAPTER_LIMITS } from "../chapters/constants"
import type { CampaignFormat } from "../format/constants"
import type { PrepBlock } from "../session-prep/types"
import { timeText } from "../session-prep/timing"
import type { RouteSceneView } from "../session-routes/types"
import type { PaceMoment, PaceSettings, PlayPace, PlayState } from "./types"

/** Ritmo da partida (DND-172): tempo jogado, projeção do término e a hora de guardar tempo para o clímax. Módulo puro. */

const MINUTE = 60_000
export const PACE_LIMITS = {
    /** Os mesmos da duração de uma sessão. */
    minutes: CHAPTER_LIMITS.minutes,
    reserve: { min: 1, max: 240 },
    epilogue: { min: 0, max: 240 },
    /** Uma hora de término fica no máximo a este tempo de agora. */
    ahead: 24 * 60,
    /** Passo dos horários e dos atalhos. */
    step: 15,
    /** Espera, em ms, a partir da qual o comando conta como recuperado de uma queda. */
    waited: 5_000,
} as const

export const openingPace = (at: number, settings: PaceSettings | null = null): PlayPace => ({ track: [{ at, sceneId: null, paused: false }], clockRevision: 0, settings, settingsRevision: 0, dismissed: [] })
/** Partida aberta antes da DND-172: o total vem do começo dela, e o tempo por cena, da primeira mudança em diante. */
export const legacyPace = (startedAt: number): PlayPace => ({ ...openingPace(startedAt), legacy: true })

/** A mudança acrescentada à linha do tempo. O que não muda nada não vira item, e nenhum item entra antes do último. Numa partida antiga, a primeira mudança sempre entra: é dela em diante que se sabe a cena. */
export function tracked(pace: PlayPace, change: Partial<Omit<PaceMoment, "at">>, at: number): PlayPace {
    const last = pace.track.at(-1)!
    const next = { ...last, ...change, at: Math.max(at, last.at) }
    const known = !pace.legacy || pace.track.length > 1
    return known && next.sceneId === last.sceneId && next.paused === last.paused ? pace : { ...pace, track: [...pace.track, next] }
}
/** Quando um comando valeu: a hora de agora menos o tempo que ele esperou para ser enviado, sem passar por cima do que já está na linha. */
export const commandTime = (pace: PlayPace | undefined, now: number, age: number) => Math.max(pace?.track.at(-1)?.at ?? 0, now - Math.max(0, age))
export const isPaused = (pace: PlayPace) => pace.track.at(-1)!.paused

export type AlertKind = "climax" | "end"
/** Um aviso é um só enquanto o ajuste for o mesmo: reconectar não o repete, e mudar o ajuste o rearma. */
export const alertKey = (kind: AlertKind, { settingsRevision }: Pick<PlayPace, "settingsRevision">) => `${kind}:${settingsRevision}`
export const isAlertKey = (key: string, pace: Pick<PlayPace, "settingsRevision">) => key === alertKey("climax", pace) || key === alertKey("end", pace)
/** Ignorar a sugestão de adaptar o restante (DND-178) vale enquanto a mesma cena estiver em jogo. */
export type PaceAdvice = "late" | "spare"
export const ignoredKey = ({ current }: Pick<PlayState, "current">, advice: PaceAdvice) => `adapt-${advice}:${current.revision}`
export const adviceIn = (key: string): PaceAdvice | null => (["late", "spare"] as const).find((advice) => key.startsWith(`adapt-${advice}:`)) ?? null
/** A chave ignora a sugestão de agora, e não a de uma cena que já passou. */
export const isIgnoredKey = (key: string, state: Pick<PlayState, "current">) => {
    const advice = adviceIn(key)
    return advice !== null && key === ignoredKey(state, advice)
}

export interface PaceScene {
    id: string
    title: string
    minutes: number | null
    required: boolean
}
/** As cenas do roteiro com a estimativa de cada uma. Sem ela, a cena conta como obrigatória e sem tempo previsto. `route`: as do caminho da partida (DND-175); as que ficam de fora não contam. */
export function paceScenes(scenes: readonly { id: string; title: string }[], blocks: readonly (Pick<PrepBlock, "sceneId" | "content"> & { removed?: boolean })[], route?: readonly Pick<RouteSceneView, "id" | "out" | "minutes">[]): PaceScene[] {
    const pace = new Map(blocks.flatMap(({ sceneId, content, removed }) => (sceneId && !removed && content.kind === "pace" ? [[sceneId, content] as const] : [])))
    const planned = new Map(route?.map((scene) => [scene.id, scene]))
    return scenes.flatMap(({ id, title }) => {
        const scene = planned.get(id)
        return scene?.out ? [] : [{ id, title, minutes: (scene ? scene.minutes : pace.get(id)?.minutes) || null, required: pace.get(id)?.required ?? true }]
    })
}

/** O ajuste oferecido ao mestre. O clímax só é sugerido no fim de uma one-shot. */
export const suggestedPace = ({ format, minutes, last, scenes }: { format: CampaignFormat; minutes: number | null; /** É a última sessão do plano. */ last: boolean; scenes: readonly PaceScene[] }): PaceSettings => ({
    on: true,
    end: minutes === null ? null : { type: "played", minutes },
    climax: format === "one_shot" && last ? (scenes.filter((scene) => scene.required).at(-1)?.id ?? null) : null,
    reserves: {},
    epilogue: 0,
})

/** O que o mestre mudou de `base` para `next`, sobre o ajuste de agora: o que outra janela mudou no resto fica. */
export function rebased(next: PaceSettings, base: PaceSettings, now: PaceSettings): PaceSettings {
    const pick = <K extends keyof PaceSettings>(key: K) => (sameValue(next[key], base[key]) ? now[key] : next[key])
    const reserves = { ...now.reserves }
    for (const id of new Set([...Object.keys(base.reserves), ...Object.keys(next.reserves)])) {
        const minutes = next.reserves[id]
        if (minutes === base.reserves[id]) continue
        if (minutes === undefined) delete reserves[id]
        else reserves[id] = minutes
    }
    return { on: pick("on"), end: pick("end"), climax: pick("climax"), reserves, epilogue: pick("epilogue") }
}
/** Os campos são sempre montados na mesma ordem. */
export const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export interface SceneTime {
    played: number
    /** Vezes em que a cena entrou em jogo. */
    visits: number
}
export interface PaceTime {
    total: number
    scenes: Map<string, SceneTime>
    /** Jogado sem nenhuma cena em jogo. */
    idle: number
    /** O trecho de uma partida antiga que não diz a cena. */
    unknown: number
}
/** Soma os trechos sem pausa até `until`. Pausar e retomar na mesma cena não é outra visita. */
export function timeOf({ track, legacy }: Pick<PlayPace, "track" | "legacy">, until: number): PaceTime {
    const time: PaceTime = { total: 0, scenes: new Map(), idle: 0, unknown: 0 }
    let before: string | null = null
    track.forEach(({ at, sceneId, paused }, index) => {
        const next = track[index + 1]
        const span = Math.max(0, Math.min(next?.at ?? until, until) - at)
        // Um trecho que não durou nada não foi uma visita.
        if (next && !span) return
        const played = paused ? 0 : span
        time.total += played
        if (legacy && index === 0) time.unknown += played
        else if (sceneId === null) time.idle += played
        else {
            const scene = time.scenes.get(sceneId) ?? { played: 0, visits: 0 }
            time.scenes.set(sceneId, { played: scene.played + played, visits: scene.visits + (before === sceneId ? 0 : 1) })
        }
        before = sceneId
    })
    return time
}

export interface PaceInput {
    pace: PlayPace
    marks: PlayState["scenes"]
    scenes: readonly PaceScene[]
    endedAt: number | null
}
export interface PaceRow extends PaceScene, SceneTime {
    /** Minutos guardados no lugar da estimativa. */
    reserve: number | null
    /** O que ainda falta dela, em ms; `null`: sem estimativa. Resolvida, zero. */
    left: number | null
    resolved: boolean
}
export interface Projection {
    at: number
    /** Cenas por jogar sem estimativa: o término é no mínimo este. */
    missing: number
}
export interface PaceReading {
    now: number
    paused: boolean
    closed: boolean
    time: PaceTime
    rows: PaceRow[]
    /** Quando o tempo combinado acaba; `null`: não foi combinado. */
    end: number | null
    remaining: number | null
    /** `null`: não há estimativa que permita projetar. */
    projected: Projection | null
    /** Com as cenas opcionais; `null` quando daria na mesma. */
    withOptional: Projection | null
    /** Cenas guardadas que ainda não foram jogadas, e quanto elas e o epílogo pedem. */
    reserved: { rows: PaceRow[]; ms: number; /** A parte do epílogo em `ms`. */ epilogue: number }
    alert: { kind: AlertKind; key: string } | null
    /** Daqui a quanto tempo o aviso muda, se nada mais acontecer. */
    alertIn: number | null
}

const endOf = ({ end }: PaceSettings, now: number, played: number) => (end === null ? null : end.type === "clock" ? end.at : now + end.minutes * MINUTE - played)

function project(rows: readonly PaceRow[], now: number, epilogue: number): Projection | null {
    const waiting = rows.filter((row) => !row.resolved)
    const missing = waiting.filter((row) => row.left === null).length
    if (!rows.length || (missing && missing === waiting.length)) return null
    return { at: now + waiting.reduce((sum, row) => sum + (row.left ?? 0), 0) + epilogue, missing }
}

export function readPacing({ pace, marks, scenes, endedAt }: PaceInput, clock: number): PaceReading {
    const now = endedAt ?? Math.max(clock, pace.track.at(-1)!.at)
    const closed = endedAt !== null
    const time = timeOf(pace, now)
    const settings = pace.settings
    const paused = isPaused(pace)
    const rows = scenes.map((scene): PaceRow => {
        const { played, visits } = time.scenes.get(scene.id) ?? { played: 0, visits: 0 }
        const reserve = settings?.reserves[scene.id] ?? null
        const planned = reserve ?? scene.minutes
        const resolved = !!marks[scene.id]?.mark
        return { ...scene, played, visits, reserve, resolved, left: resolved ? 0 : planned === null ? null : Math.max(0, planned * MINUTE - played) }
    })
    const epilogue = (settings?.epilogue ?? 0) * MINUTE
    const end = settings && endOf(settings, now, time.total)
    const remaining = end === null ? null : end - now
    const optional = rows.some((row) => !row.required && !row.resolved && row.left !== 0)
    const guarded = settings ? rows.filter((row) => !row.resolved && (row.id === settings.climax || row.reserve !== null)) : []
    const reserved = { rows: guarded, ms: guarded.reduce((sum, row) => sum + (row.left ?? 0), 0) + epilogue, epilogue }
    const reading = { now, paused, closed, time, rows, end, remaining, projected: closed ? null : project(rows.filter((row) => row.required), now, epilogue), withOptional: closed || !optional ? null : project(rows, now, epilogue), reserved }
    if (closed || !settings?.on || remaining === null) return { ...reading, alert: null, alertIn: null }

    const current = pace.track.at(-1)!.sceneId
    const guarding = guarded.length > 0 && reserved.ms > 0 && !guarded.some((row) => row.id === current)
    const shown = (kind: AlertKind) => !pace.dismissed.includes(alertKey(kind, pace))
    const kind: AlertKind | null = remaining <= 0 ? "end" : guarding && remaining <= reserved.ms ? "climax" : null
    // Em tempo de jogo, a pausa também segura os avisos.
    const frozen = paused && settings.end?.type === "played"
    const ahead = frozen ? [] : [remaining, ...(guarding ? [remaining - reserved.ms] : [])].filter((ms) => ms > 0)
    return { ...reading, alert: kind && shown(kind) ? { kind, key: alertKey(kind, pace) } : null, alertIn: ahead.length ? Math.min(...ahead) : null }
}

/** Daqui a quanto tempo algum número da tela muda: a hora do relógio, os minutos jogados, os que faltam ou o aviso. */
export function nextTick({ now, paused, closed, time, remaining, alertIn }: PaceReading): number | null {
    if (closed) return null
    const waits = [MINUTE - (now % MINUTE), ...(paused ? [] : [MINUTE - (time.total % MINUTE)]), ...(remaining !== null && remaining > 0 && remaining % MINUTE ? [remaining % MINUTE] : []), ...(alertIn === null ? [] : [alertIn])]
    return Math.max(1, Math.min(...waits))
}

/** "1 h 20 min" jogados: só os minutos completos. */
export const playedText = (ms: number) => timeText(Math.floor(ms / MINUTE))
/** O que falta, arredondado para cima: somado ao jogado, dá o combinado. */
export const leftText = (ms: number) => timeText(Math.ceil(ms / MINUTE))
/** "22h05", com o dia quando não é hoje. */
export function clockText(at: number, now: number): string {
    const [date, today] = [new Date(Math.round(at / MINUTE) * MINUTE), new Date(now)]
    const text = `${String(date.getHours()).padStart(2, "0")}h${String(date.getMinutes()).padStart(2, "0")}`
    if (date.toDateString() === today.toDateString()) return text
    const tomorrow = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1)
    return date.toDateString() === tomorrow.toDateString() ? `${text} de amanhã` : `${text} de ${date.toLocaleDateString("pt-BR", { day: "2-digit", month: "2-digit" })}`
}
/** A próxima vez que o relógio marca `HH:MM`: um horário que já passou hoje é o de amanhã. */
export function nextClock(time: string, now: number): number {
    const [hours, minutes] = time.split(":").map(Number)
    const date = new Date(now)
    date.setHours(hours!, minutes!, 0, 0)
    if (date.getTime() <= now) date.setDate(date.getDate() + 1)
    return date.getTime()
}
const unestimated = (count: number) => `${count} ${count === 1 ? "cena" : "cenas"} sem estimativa`
/** "Termina por volta de 22h05" ou, faltando estimativa, "Pelo menos até 22h05 · 2 cenas sem estimativa". */
export const projectionText = ({ at, missing }: Projection, now: number) => (missing ? `Pelo menos até ${clockText(at, now)} · ${unestimated(missing)}` : `Termina por volta de ${clockText(at, now)}`)
/** Ainda há cena obrigatória por jogar, e nenhuma delas tem estimativa: não dá para prever o término. */
export const unpredictable = ({ closed, projected, rows }: PaceReading) => !closed && !projected && rows.some((row) => row.required && !row.resolved)
/** "35 de 45 min · 2ª vez"; `null`: a cena não tem estimativa nem foi jogada. */
export function rowText({ played, visits, minutes, reserve }: PaceRow): string | null {
    const planned = reserve ?? minutes
    if (!visits && planned === null) return null
    const time = planned === null ? playedText(played) : visits ? `${playedText(played)} de ${timeText(planned)}` : `${timeText(planned)} ${reserve === null ? "previstos" : "reservados"}`
    return visits > 1 ? `${time} · ${visits}ª vez` : time
}
export function alertText(kind: AlertKind, { reserved }: PaceReading, climax: string | null, epilogue: number): string {
    const target = reserved.rows.find((row) => row.id === climax) ?? reserved.rows[0]
    if (kind === "end") return target ? `O tempo combinado acabou, e “${target.title}” ainda não foi concluída.` : "O tempo combinado acabou."
    return `Hora de começar “${target?.title}”: ${leftText(reserved.ms)} reservados${epilogue ? ", com o epílogo" : ""}.`
}
