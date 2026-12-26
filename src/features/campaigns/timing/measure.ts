import { timeOf } from "../play/pacing"
import type { PlayPace, PlayState } from "../play/types"
import type { PrepContent } from "../session-prep/schema"
import { paceOf, routeScenes } from "../session-routes/effective"
import type { Route, RouteSceneView, ScriptBlock, ScriptScene } from "../session-routes/types"
import type { TimingState, TimingVersion } from "./constants"
import type { TimingSample } from "./types"

/** Quanto cada cena durou de verdade numa execução (DND-180), a partir do que o Escudo já guardou. Módulo puro. */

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
    /** O mestre encerrou a sessão como terminada. */
    finished: boolean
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

/** O trecho em que a cena esteve em jogo: da primeira entrada à última saída. */
function spanOf({ track }: Pick<PlayPace, "track">, sceneId: string, until: number): { from: number; to: number } | null {
    const at = track.flatMap((moment, index) => (moment.sceneId === sceneId ? [{ from: moment.at, to: track[index + 1]?.at ?? until }] : []))
    return at.length ? { from: at[0]!.from, to: at.at(-1)!.to } : null
}
/** Os roteiros que valeram nesse trecho, do primeiro ao último. A partida começa no primeiro, mesmo que a hora dele venha depois. */
const scriptsIn = (scripts: readonly NightScript[], { from, to }: { from: number; to: number }) => scripts.filter((script, index) => (index === 0 || script.at < to) && (scripts[index + 1]?.at ?? Infinity) > from)

const viewIn = ({ scenes, blocks, route }: NightScript, id: string): Pick<RouteSceneView, "minutes" | "mode" | "out"> | null => {
    if (!scenes.some((scene) => scene.id === id)) return null
    return (route && routeScenes({ scenes, blocks }, route).find((scene) => scene.id === id)) || { minutes: paceOf(blocks, id)?.minutes ?? null, mode: "keep", out: false }
}
const isResized = (mode: RouteSceneView["mode"]) => mode === "condense" || mode === "expand"

export interface SceneRun extends Omit<TimingSample, "run" | "version"> {
    /** O roteiro da cena quando ela entrou em jogo, para comparar com o de agora. */
    script: NightScript | null
    resized: boolean
}
/** A cena em todas as noites de uma execução, na ordem. Nulo: nenhuma delas a tinha. */
export function sceneRun(nights: readonly Night[], id: string): SceneRun | null {
    const run: SceneRun = { state: "unplayed", planned: null, played: 0, first: 0, visits: 0, script: null, resized: false }
    let known = false
    let entered = false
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
        run.script ??= last ?? null
        if (time?.played) {
            const used = scriptsIn(scripts, spanOf(pace!, id, endedAt)!).flatMap((script) => (viewIn(script, id) ? [{ script, view: viewIn(script, id)! }] : []))
            if (!entered) {
                entered = true
                run.first = firstVisit(pace!, id, endedAt)
                run.planned = used[0]?.view.minutes ?? null
                run.script = used[0]?.script ?? run.script
            }
            run.resized ||= used.some(({ view }) => isResized(view.mode))
            run.played += time.played
            run.visits += time.visits
            finished = ended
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
export function versionOf(before: SceneText, now: SceneText): Exclude<TimingVersion, "resized"> {
    const [a, b] = [partsOf(before), partsOf(now)]
    if (a.fights !== b.fights || (a.type && b.type && a.type !== b.type)) return "changed"
    return a.text === b.text ? "same" : "revised"
}
