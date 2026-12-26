import { castOf, blocksIn, type CastMember } from "../session-prep/view"
import type { PrepBlockDto } from "../session-prep/dto"
import { NOTE_KIND_LABELS, SCENE_MARK_LABELS } from "./constants"
import type { PlayScriptDto, PlaysDto } from "./dto"
import type { PlayCommand } from "./types"

/** Como o escudo escolhe e agrupa o que mostra (DND-131). Módulo puro. */

export type ShieldTarget = { type: "play" | "session"; id: string }

/** A partida ou a sessão pedida; sem pedido, a partida em andamento ou a próxima sessão que ainda não foi jogada. */
export function shieldTarget({ open, past, sessions }: PlaysDto, wanted: { playId: string | null; sessionId: string | null }): ShieldTarget | null {
    if (wanted.playId && [open, ...past].some((play) => play?.id === wanted.playId)) return { type: "play", id: wanted.playId }
    if (wanted.sessionId && wanted.sessionId !== open?.sessionId && sessions.some((session) => session.id === wanted.sessionId)) return { type: "session", id: wanted.sessionId }
    if (open) return { type: "play", id: open.id }
    const played = new Set(past.map((play) => play.sessionId))
    const waiting = sessions.filter((session) => !session.lived && !played.has(session.id))
    const next = waiting.find((session) => session.written) ?? waiting[0] ?? sessions.at(-1)
    return next ? { type: "session", id: next.id } : null
}

export const cluesOf = (blocks: readonly PrepBlockDto[], sceneId?: string) => blocks.filter((block) => block.content.kind === "clue" && (sceneId === undefined || block.sceneId === sceneId))

/** O elenco do roteiro, com quem é da cena primeiro. */
export function castFor(script: Pick<PlayScriptDto, "blocks" | "entries" | "catalog">, sceneId: string | null): { here: CastMember[]; others: CastMember[] } {
    const cast = castOf(script.blocks, script)
    return { here: cast.filter((member) => sceneId && member.scenes.includes(sceneId)), others: cast.filter((member) => !sceneId || !member.scenes.includes(sceneId)) }
}

export const hasEncounter = (blocks: readonly PrepBlockDto[], sceneId: string) => blocksIn(blocks, sceneId).some((block) => block.content.kind === "encounter")

/** O que o comando fazia, para o mestre escolher o que fazer com um que foi recusado. */
export function commandText(command: PlayCommand, { scenes, blocks }: Pick<PlayScriptDto, "scenes" | "blocks">): string {
    const scene = (id: string | null) => scenes.find((row) => row.id === id)?.title ?? "cena fora do roteiro"
    switch (command.type) {
        case "current":
            return command.sceneId ? `Pôr em jogo “${scene(command.sceneId)}”` : "Deixar a partida sem cena em jogo"
        case "scene":
            return command.mark ? `Marcar “${scene(command.sceneId)}” como ${SCENE_MARK_LABELS[command.mark].toLowerCase()}` : `Tirar a marca de “${scene(command.sceneId)}”`
        case "clue": {
            const title = blocks.find((row) => row.id === command.blockId)?.content.title || "pista"
            return command.found ? `Marcar “${title}” como descoberta` : `Tirar a marca de descoberta de “${title}”`
        }
        case "note-remove":
            return "Excluir um registro"
        case "pace-clock":
            return command.paused ? "Pausar o ritmo" : "Retomar o ritmo"
        case "pace-set":
            return command.settings.on ? "Ajustar o ritmo da partida" : "Parar de acompanhar o ritmo"
        case "pace-dismiss":
            return "Dispensar um aviso do ritmo"
        default:
            return `${NOTE_KIND_LABELS[command.kind]}: ${command.text}`
    }
}

/** "2 h 05 min" */
export function elapsed(ms: number): string {
    const minutes = Math.max(0, Math.floor(ms / 60_000))
    const hours = Math.floor(minutes / 60)
    return hours ? `${hours} h ${String(minutes % 60).padStart(2, "0")} min` : `${minutes} min`
}
