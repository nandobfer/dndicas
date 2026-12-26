import { timeOf } from "../play/pacing"
import type { PlayPace, PlayState } from "../play/types"
import type { PrepContent } from "../session-prep/schema"
import { paceOf, routeScenes } from "../session-routes/effective"
import type { Route, RouteSceneView, ScriptBlock, ScriptScene } from "../session-routes/types"
import type { TimingState, TimingVersion } from "./constants"
import type { TimingNight, TimingSample } from "./types"

/** Quanto cada cena durou de verdade numa execução (DND-180), a partir do que o Escudo já guardou. Módulo puro. */

const MINUTE = 60_000

export interface NightScript {
    /** Quando a partida passou a usar este roteiro. */
    at: number
    scenes: readonly ScriptScene[]
    blocks: readonly ScriptBlock[]
    route?: Route
}
export interface Night {
    startedAt: number
    endedAt: number
    /** O mestre encerrou a sessão como terminada. Nulo: não disse. */
    finished: boolean | null
    /** Ausente: importada, registrada depois ou encerrada antes da DND-172. */
    pace?: Pick<PlayPace, "track" | "legacy">
    marks: PlayState["scenes"]
    scripts: readonly NightScript[]
}

/** Quanto durou a primeira vez da cena em jogo. Pausar e retomar nela continua a mesma vez. */
export function firstVisit({ track, legacy }: Pick<PlayPace, "track" | "legacy">, sceneId: string, until: number): number {
    let played = 0
    let entered = false
    for (const [index, { at, sceneId: current, paused }] of track.entries()) {
        const span = Math.max(0, Math.min(track[index + 1]?.at ?? until, until) - at)
        if (!span || (legacy && index === 0)) continue
        if (current === sceneId) {
            entered = true
            if (!paused) played += span
        } else if (entered) break
    }
    return played
}

/** Os roteiros com que a cena (ou, sem ela, qualquer uma) foi de fato jogada, do primeiro ao último: os de cada trecho sem pausa. A partida começa no primeiro, mesmo que a hora dele venha depois. */
function scriptsIn(scripts: readonly NightScript[], { track, legacy }: Pick<PlayPace, "track" | "legacy">, until: number, sceneId?: string): NightScript[] {
    const spans = track.flatMap(({ at, sceneId: current, paused }, index) => {
        const to = Math.min(track[index + 1]?.at ?? until, until)
        return current && (!sceneId || current === sceneId) && !paused && to > at && !(legacy && index === 0) ? [{ from: at, to }] : []
    })
    return scripts.filter((script, index) => spans.some(({ from, to }) => (index === 0 || script.at < to) && (scripts[index + 1]?.at ?? Infinity) > from))
}

const viewIn = ({ scenes, blocks, route }: NightScript, id: string): Pick<RouteSceneView, "minutes" | "mode" | "out"> | null => {
    if (!scenes.some((scene) => scene.id === id)) return null
    return (route && routeScenes({ scenes, blocks }, route).find((scene) => scene.id === id)) || { minutes: paceOf(blocks, id)?.minutes ?? null, mode: "keep", out: false }
}
const isResized = (mode: RouteSceneView["mode"]) => mode === "condense" || mode === "expand"

export interface SceneRun extends Omit<TimingSample, "run" | "version"> {
    /** Os roteiros com que ela foi jogada, em todas as visitas; nulo, um trecho sem o roteiro usado. Não jogada, o último que a tinha. */
    scripts: (NightScript | null)[]
    resized: boolean
}
/** A cena em todas as noites de uma execução, na ordem. Nulo: nenhuma delas a tinha. */
export function sceneRun(nights: readonly Night[], id: string): SceneRun | null {
    const run: SceneRun = { state: "unplayed", planned: null, played: 0, first: 0, visits: 0, scripts: [], resized: false }
    let known = false
    let seen: NightScript | null = null
    let done = false
    let finished = false
    let blind = false
    let mark: TimingState | null = null
    for (const { endedAt, finished: ended, pace, marks, scripts } of nights) {
        const last = scripts.findLast((script) => viewIn(script, id))
        const marked = marks[id]?.mark ?? null
        const measured = pace && timeOf(pace, endedAt)
        const time = measured?.scenes.get(id)
        if (!last && !marked && !time) continue
        known = true
        seen ??= last ?? null
        if (time?.played) {
            const used = scriptsIn(scripts, pace!, endedAt, id).map((script) => ({ script, view: viewIn(script, id) }))
            if (!run.scripts.length) {
                run.first = firstVisit(pace!, id, endedAt)
                run.planned = used[0]?.view?.minutes ?? null
            }
            run.resized ||= used.some(({ view }) => view && isResized(view.mode))
            run.scripts.push(...(used.length ? used.map(({ script, view }) => view && script) : [null]))
            run.played += time.played
            run.visits += time.visits
            finished = ended === true
        } else {
            if (!run.planned && last) run.planned = viewIn(last, id)!.minutes
            // Concluída sem ter sido posta em jogo, ou numa noite que não diz em que cena o grupo estava: não se sabe quanto durou.
            blind ||= marked === "done" || (!marked && (!measured || measured.unknown > 0))
        }
        if (marked === "done") done = true
        else if (marked) mark = marked
        else if (time?.played) mark = null
        else if (last && viewIn(last, id)!.out) mark ??= "skipped"
    }
    if (!known) return null
    if (!run.scripts.length) run.scripts.push(seen)
    return { ...run, state: stateOf({ done, mark, finished, played: run.played > 0, blind }) }
}
function stateOf({ done, mark, finished, played, blind }: { done: boolean; mark: TimingState | null; finished: boolean; played: boolean; blind: boolean }): TimingState {
    // Uma das noites não foi medida: a soma ficaria menor do que a cena de fato durou.
    if (blind && (done || !mark)) return "unmeasured"
    if (done) return played ? "done" : "unmeasured"
    if (mark) return mark
    if (!played) return "unplayed"
    return finished ? "done" : "open"
}

/** O que muda o jogo, sem ids, que são outros em cada campanha, e sem a duração, que é o que se compara. */
const plain = (text: string) => text.replace(/[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}|\b[a-f0-9]{24}\b/gi, "#").trim()
const DROPPED = new Set(["id", "ref", "source", "sceneId"])
function bare(value: unknown): unknown {
    if (typeof value === "string") return plain(value)
    if (Array.isArray(value)) return value.map(bare)
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => (DROPPED.has(key) || item === undefined ? [] : [[key, bare(item)]])))
    return value
}
type SceneText = { scene: Pick<ScriptScene, "id" | "title" | "summary">; blocks: readonly ScriptBlock[] }
function partsOf({ scene, blocks }: SceneText) {
    const own = blocks.filter((block) => block.sceneId === scene.id && !block.removed).sort((a, b) => a.order - b.order).map((block): PrepContent => block.content)
    const pace = paceOf(blocks, scene.id)
    const fights = own.flatMap((content) => (content.kind === "encounter" ? [JSON.stringify([content.type, content.participants.map((row) => `${row.count}×${row.name.trim().toLowerCase()}`).sort()])] : [])).sort()
    return { type: pace?.type ?? null, fights: JSON.stringify(fights), text: JSON.stringify([plain(scene.title), plain(scene.summary), pace && [plain(pace.title), plain(pace.text)].filter(Boolean).join("\n"), ...own.filter((content) => content.kind !== "pace").map(bare)].map((part) => part || "")) }
}
/** A cena jogada perto da de agora. Sem trecho de duração, a cena não diz o tipo, e isso não é uma diferença. */
export function versionOf(before: SceneText, now: SceneText): Exclude<TimingVersion, "mixed" | "resized"> {
    const [a, b] = [partsOf(before), partsOf(now)]
    if (a.fights !== b.fights || (a.type && b.type && a.type !== b.type)) return "changed"
    return a.text === b.text ? "same" : "revised"
}
/**
 * A cena de uma execução perto da de agora, por todos os roteiros com que foi jogada: um pedaço incompatível deixa a duração inteira fora
 * da conta, porque não se sabe quanto a outra parte levaria sem ele. Nulo: falta o roteiro de algum trecho.
 */
export function runVersion({ scripts, resized }: Pick<SceneRun, "scripts" | "resized">, id: string, now: SceneText): TimingVersion | null {
    const versions = new Set(
        scripts.map((script) => {
            const scene = script?.scenes.find((row) => row.id === id)
            return scene ? versionOf({ scene, blocks: script!.blocks }, now) : null
        }),
    )
    if (!versions.size || versions.has(null)) return null
    if (versions.has("changed")) return versions.size > 1 ? "mixed" : "changed"
    return resized ? "resized" : versions.has("revised") ? "revised" : "same"
}
/** A cena foi a mesma em todas as visitas: a duração inteira responde à primeira estimativa. */
export function isSteady({ scripts }: Pick<SceneRun, "scripts">, id: string): boolean {
    const [first] = scripts
    const scene = first?.scenes.find((row) => row.id === id)
    const version = scene && runVersion({ scripts, resized: false }, id, { scene, blocks: first!.blocks })
    return version === "same" || version === "revised"
}

/** O que o roteiro previa para a noite: as cenas dele ainda por jogar. */
const waitingIn = (script: NightScript, settled: ReadonlySet<string>) =>
    script.scenes.flatMap((scene) => {
        const view = settled.has(scene.id) ? null : viewIn(script, scene.id)
        return view && !view.out ? [{ id: scene.id, scene, minutes: view.minutes, mode: view.mode }] : []
    })
/** Dois roteiros preveem a mesma noite: as mesmas cenas, com as mesmas durações, sem uma que tenha virado outra. */
function foreseesSame(a: NightScript, b: NightScript, settled: ReadonlySet<string>): boolean {
    const [before, after] = [waitingIn(a, settled), new Map(waitingIn(b, settled).map((row) => [row.id, row]))]
    return (
        before.length === after.size &&
        before.every(({ id, scene, minutes, mode }) => {
            const next = after.get(id)
            return next && next.minutes === minutes && next.mode === mode && versionOf({ scene, blocks: a.blocks }, { scene: next.scene, blocks: b.blocks }) !== "changed"
        })
    )
}
/**
 * Cada noite de uma execução, na ordem. O previsto é o do roteiro com que se jogou, e não o de quando ela abriu; se ele mudou no meio, não
 * há um previsto só. Conta o que faltava: a sessão que continua em outra noite não repete o que já tinha sido jogado.
 */
export function nightTotals(nights: readonly Night[]): Omit<TimingNight, "run" | "at" | "when">[] {
    const before = new Map<string, number>()
    const settled = new Set<string>()
    return nights.map(({ endedAt, finished, pace, marks, scripts }) => {
        const time = pace && timeOf(pace, endedAt)
        const used = pace ? scriptsIn(scripts, pace, endedAt) : scripts
        const script = used.at(-1) ?? scripts.at(-1)
        const changed = used.some((row) => row !== script && !foreseesSame(row, script!, settled))
        const waiting = script ? waitingIn(script, settled) : []
        const timed = waiting.filter((scene) => scene.minutes !== null)
        const isReached = (id: string) => !!time?.scenes.get(id)?.played || marks[id]?.mark === "done"
        const total = {
            measured: !!time,
            finished,
            scenes: changed ? null : waiting.length,
            reached: (changed ? [...new Set([...(time?.scenes.keys() ?? []), ...Object.keys(marks)])] : waiting.map(({ id }) => id)).filter(isReached).length,
            changed,
            planned: timed.length && !changed ? timed.reduce((sum, { id, minutes }) => sum + Math.max(0, minutes! * MINUTE - (before.get(id) ?? 0)), 0) : null,
            missing: waiting.length - timed.length,
            played: [...(time?.scenes.values() ?? [])].reduce((sum, scene) => sum + scene.played, 0),
            idle: time ? time.idle + time.unknown : 0,
        }
        for (const [id, { played }] of time?.scenes ?? []) {
            before.set(id, (before.get(id) ?? 0) + played)
            if (finished && played) settled.add(id)
        }
        for (const [id, row] of Object.entries(marks)) if (row?.mark === "done" || row?.mark === "skipped") settled.add(id)
        return total
    })
}
