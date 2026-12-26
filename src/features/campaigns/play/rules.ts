import type { PrepBlock } from "../session-prep/types"
import type { SceneMark } from "./constants"
import { isAlertKey, isIgnoredKey, rebased, tracked } from "./pacing"
import type { PlayCommand, PlayState } from "./types"

/** Regras da partida (DND-131), as mesmas no servidor e na tela: o que está na fila aparece como vai ficar. Módulo puro. */

export const emptyPlay = (): PlayState => ({ current: { sceneId: null, revision: 0 }, scenes: {}, clues: {}, notes: [] })

/** Revisão que o item tem agora; `null`: a anotação não existe mais. */
export function revisionOf(state: PlayState, command: PlayCommand): number | null {
    if (command.type === "current") return state.current.revision
    if (command.type === "scene") return state.scenes[command.sceneId]?.revision ?? 0
    if (command.type === "clue") return state.clues[command.blockId]?.revision ?? 0
    if (command.type === "pace-clock") return state.pace?.clockRevision ?? null
    if (command.type === "pace-set") return state.pace?.settingsRevision ?? null
    if (command.type === "pace-dismiss") return null
    return state.notes.find((note) => note.id === command.id)?.revision ?? null
}
/** Revisão da marca que pôr esta cena em jogo tira. */
const markOf = (state: PlayState, sceneId: string | null) => (sceneId && state.scenes[sceneId]?.mark ? state.scenes[sceneId].revision : null)
/** Revisão da cena em jogo que marcar esta cena encerra. */
const endedBy = (state: PlayState, sceneId: string, mark: SceneMark | null) => (mark && state.current.sceneId === sceneId ? state.current.revision : null)
/** Pôr em jogo e marcar, sobre o que está na tela. */
export const goTo = (state: PlayState, sceneId: string | null): Extract<PlayCommand, { type: "current" }> => ({ type: "current", sceneId, revision: state.current.revision, sceneRevision: markOf(state, sceneId) })
export const markScene = (state: PlayState, sceneId: string, mark: SceneMark | null): PlayCommand => ({ type: "scene", sceneId, mark, revision: state.scenes[sceneId]?.revision ?? 0, currentRevision: endedBy(state, sceneId, mark) })

/** O comando foi feito sobre o que está salvo agora, incluindo o outro item que ele muda junto. */
export function isFresh(state: PlayState, command: PlayCommand): boolean {
    if (command.type === "note-add" || command.type === "pace-dismiss") return true
    if (revisionOf(state, command) !== command.revision) return false
    const other = command.type === "current" ? [markOf(state, command.sceneId), command.sceneRevision] : command.type === "scene" ? [endedBy(state, command.sceneId, command.mark), command.currentRevision] : [null, null]
    // `null` agora: não há nada para perder no outro item.
    return other[0] === null || other[0] === other[1]
}
/** O mesmo comando, agora sobre o que está salvo; `null`: não há mais onde aplicar. */
export function renew(state: PlayState, command: PlayCommand): PlayCommand | null {
    if (command.type === "note-add" || command.type === "pace-dismiss") return command
    if (command.type === "current") return goTo(state, command.sceneId)
    if (command.type === "scene") return markScene(state, command.sceneId, command.mark)
    const revision = revisionOf(state, command)
    if (revision === null) return null
    const settings = state.pace?.settings
    if (command.type === "pace-set" && command.base && settings) return { ...command, settings: rebased(command.settings, command.base, settings), base: settings, revision }
    return { ...command, revision }
}

const marked = (state: PlayState, sceneId: string, mark: PlayState["scenes"][string]["mark"], at: number): PlayState["scenes"] => ({ ...state.scenes, [sceneId]: { mark, at, revision: (state.scenes[sceneId]?.revision ?? 0) + 1 } })
const inPlay = (state: PlayState, sceneId: string | null): PlayState["current"] => ({ sceneId, revision: state.current.revision + 1 })

export function applyPlay(state: PlayState, command: PlayCommand, at: number): PlayState {
    const next = applied(state, command, at)
    // Toda troca de cena passa por aqui e entra na linha do tempo.
    return next.pace && next.current.sceneId !== state.current.sceneId ? { ...next, pace: tracked(next.pace, { sceneId: next.current.sceneId }, at) } : next
}
function applied(state: PlayState, command: PlayCommand, at: number): PlayState {
    switch (command.type) {
        case "current": {
            // Pôr em jogo uma cena já marcada é retomá-la.
            const resumed = command.sceneId && state.scenes[command.sceneId]?.mark
            return { ...state, current: inPlay(state, command.sceneId), scenes: resumed ? marked(state, command.sceneId!, null, at) : state.scenes }
        }
        case "scene":
            return { ...state, scenes: marked(state, command.sceneId, command.mark, at), current: command.mark && state.current.sceneId === command.sceneId ? inPlay(state, null) : state.current }
        case "clue":
            return { ...state, clues: { ...state.clues, [command.blockId]: { found: command.found, sceneId: command.sceneId, at, revision: (state.clues[command.blockId]?.revision ?? 0) + 1 } } }
        case "note-add":
            return state.notes.some((note) => note.id === command.id) ? state : { ...state, notes: [...state.notes, { id: command.id, kind: command.kind, text: command.text, sceneId: command.sceneId, at, revision: 1 }] }
        case "note-edit":
            return { ...state, notes: state.notes.map((note) => (note.id === command.id ? { ...note, kind: command.kind, text: command.text, revision: note.revision + 1 } : note)) }
        case "note-remove":
            return { ...state, notes: state.notes.filter((note) => note.id !== command.id) }
        case "pace-clock":
            return state.pace ? { ...state, pace: { ...tracked(state.pace, { sceneId: state.current.sceneId, paused: command.paused }, at), clockRevision: state.pace.clockRevision + 1 } } : state
        case "pace-set":
            return state.pace ? { ...state, pace: { ...state.pace, settings: command.settings, settingsRevision: state.pace.settingsRevision + 1, dismissed: [] } } : state
        case "pace-dismiss":
            return state.pace && (isAlertKey(command.key, state.pace) || isIgnoredKey(command.key, state)) && !state.pace.dismissed.includes(command.key) ? { ...state, pace: { ...state.pace, dismissed: [...state.pace.dismissed, command.key] } } : state
    }
}

/** A próxima cena que ainda não foi marcada, depois da que está em jogo ou da última marcada; senão, a primeira que falta. `out`: as que o caminho da noite deixou de fora (DND-175). */
export function nextScene(state: PlayState, order: readonly string[], out?: ReadonlySet<string>): string | null {
    const last = state.current.sceneId ?? order.filter((id) => state.scenes[id]?.mark).sort((a, b) => state.scenes[a]!.at - state.scenes[b]!.at).at(-1)
    const at = last ? order.indexOf(last) : -1
    return [...order.slice(at + 1), ...order.slice(0, at + 1)].find((id) => id !== state.current.sceneId && !out?.has(id) && !state.scenes[id]?.mark) ?? null
}

interface Script {
    /** Resumo da sessão no plano, que a retomada mostra. */
    summary: string
    scenes: readonly { id: string; title: string; summary: string; involved: readonly string[] }[]
    blocks: readonly Pick<PrepBlock, "id" | "sceneId" | "order" | "content" | "removed">[]
}
/** O que o mestre lê no roteiro. Trava, sugestão pendente e recurso ligado não o mudam. */
function readable({ summary, scenes, blocks }: Script) {
    const shown = blocks.filter((block) => !block.removed).sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1))
    return JSON.stringify([summary, ...[null, ...scenes.map((scene) => scene.id)].map((place) => {
        const scene = scenes.find((row) => row.id === place)
        return [place, scene?.title, scene?.summary, scene?.involved, shown.filter((block) => block.sceneId === place).map((block) => [block.id, block.content])]
    })])
}
export const sameScript = (a: Script, b: Script) => readable(a) === readable(b)
