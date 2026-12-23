import { z } from "zod"

/** Reprodução do mapa em vídeo de um andar. O áudio não existe: ele é removido na importação. */
export type MapPlayback = {
    status: "tocando" | "pausado"
    /** Posição no instante `startedAt` (tocando) ou a posição parada. */
    positionMs: number
    startedAt: number | null
    loop: boolean
    durationMs: number
    revision: number
}
/** `now` é o relógio do servidor: a mesa inteira calcula o mesmo quadro. */
export type MapPlaybackView = MapPlayback & { now: number; sceneId: string; mapVersionId: string }

export const playbackCommand = z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("play") }),
    z.strictObject({ action: z.literal("pause") }),
    z.strictObject({ action: z.literal("restart") }),
    z.strictObject({ action: z.literal("loop"), loop: z.boolean() }),
])
export type PlaybackCommand = z.infer<typeof playbackCommand>
export const playbackRequest = z.strictObject({
    operation: z.uuid(),
    sceneId: z.string().regex(/^[a-f\d]{24}$/),
    revision: z.int().nonnegative(),
    cmd: playbackCommand,
})
export type PlaybackRequest = z.infer<typeof playbackRequest>
export type PlaybackEvent =
    | { type: "playback-state"; state: MapPlaybackView }
    | { type: "playback-ack"; operation: string; state: MapPlaybackView }
    /** Sem `error`, a sala não sabe se gravou: o cliente repete o mesmo pedido por HTTP. */
    | { type: "playback-refused"; operation: string; error?: string; state?: MapPlaybackView }

/** Desvio entre o vídeo local e o da mesa que vale um salto: abaixo dele, o salto apareceria mais que a diferença. */
export const PLAYBACK_DRIFT = 400
/** Abaixo do salto, o vídeo anda até 10% mais rápido ou mais devagar até alcançar a mesa. `behind` é o atraso em ms. */
export const catchUpRate = (behind: number) => (Math.abs(behind) < 30 ? 1 : 1 + Math.max(-0.1, Math.min(0.1, behind / 3000)))

/** Mapa recém-publicado: toca em repetição a partir da publicação, sem ninguém gravar nada. */
export const initialPlayback = (durationMs: number, startedAt: number, revision = 0): MapPlayback => ({
    status: "tocando",
    positionMs: 0,
    startedAt,
    loop: true,
    durationMs,
    revision,
})
export function playbackPosition({ status, positionMs, startedAt, loop, durationMs }: MapPlayback, now: number) {
    if (!durationMs) return 0
    if (status !== "tocando" || startedAt === null) return Math.min(positionMs, durationMs)
    const raw = positionMs + Math.max(0, now - startedAt)
    return loop ? raw % durationMs : Math.min(raw, durationMs)
}
/** Sem repetição, o vídeo termina parado no último quadro. O fim é inferido pela duração: ninguém avisa o servidor. */
export function settlePlayback<T extends MapPlayback>(state: T, now: number): T {
    if (state.status !== "tocando" || state.loop || playbackPosition(state, now) < state.durationMs) return state
    return { ...state, status: "pausado", positionMs: state.durationMs, startedAt: null }
}
export function applyPlayback(current: MapPlayback, cmd: PlaybackCommand, now: number): MapPlayback {
    const state = settlePlayback(current, now),
        next = { ...state, revision: state.revision + 1 },
        positionMs = playbackPosition(state, now)
    switch (cmd.action) {
        case "play":
            if (state.status === "tocando") return next
            // Reproduzir no fim recomeça.
            return { ...next, status: "tocando", positionMs: positionMs >= state.durationMs ? 0 : positionMs, startedAt: now }
        case "pause":
            return { ...next, status: "pausado", positionMs, startedAt: null }
        case "restart":
            return { ...next, positionMs: 0, startedAt: state.status === "tocando" ? now : null }
        case "loop":
            // A posição é refeita no instante da troca: sem isso, as voltas já dadas contariam como fim do vídeo.
            return { ...next, loop: cmd.loop, ...(state.status === "tocando" ? { positionMs, startedAt: now } : {}) }
    }
}
export type SyncedPlayback = MapPlaybackView & { offset: number }
/** Uma resposta atrasada não desfaz um comando mais novo, nem traz de volta o vídeo de outro andar. */
export function latestPlayback(previous: SyncedPlayback | undefined, next: SyncedPlayback) {
    const same = previous?.sceneId === next.sceneId && previous.mapVersionId === next.mapVersionId
    return same && previous.revision > next.revision ? previous : next
}

/** Diferença para o relógio do servidor. `error` é o maior engano possível, em ms. */
export type ServerClock = { offset: number; error: number }
/**
 * Num pedido com resposta, o engano é no máximo metade da ida e volta. Um aviso da sala não diz quanto demorou a chegar:
 * vale só até a primeira medida, e uma medida pior nunca troca a melhor.
 */
export function betterClock(previous: ServerClock | undefined, now: number, readAt: number, sentAt?: number): ServerClock {
    const next = sentAt === undefined ? { offset: now - readAt, error: Infinity } : { offset: now - (sentAt + readAt) / 2, error: (readAt - sentAt) / 2 }
    return previous && previous.error < next.error ? previous : next
}
