import type { Channel, ChannelCommand, ChannelState, SoundChannels, SoundView } from "./schema"

/** Desvio tolerado entre a posição local e a da mesa: abaixo dele, corrigir incomodaria mais que a diferença. */
export const DRIFT = 1500

const silence: ChannelState = {
    trackId: null,
    durationMs: 0,
    status: "parado",
    positionMs: 0,
    startedAt: null,
    loop: true,
    volume: 60,
    revision: 0,
}
export const initialChannels = (): SoundChannels => ({ musica: { ...silence }, ambiente: { ...silence } })

/** Posição no instante `now` do relógio do servidor. Em repetição, volta ao início a cada volta completa. */
export function positionAt(state: ChannelState, now: number) {
    if (state.status !== "tocando" || state.startedAt === null) return state.positionMs
    const raw = state.positionMs + Math.max(0, now - state.startedAt)
    if (!state.durationMs) return 0
    return state.loop ? raw % state.durationMs : Math.min(raw, state.durationMs)
}
/** Sem repetição, o fim é inferido pela duração: ninguém precisa avisar o servidor. */
export function settle<T extends ChannelState>(state: T, now: number): T {
    if (state.status !== "tocando" || state.loop || positionAt(state, now) < state.durationMs) return state
    return { ...state, status: "parado", positionMs: 0, startedAt: null }
}
/** Diferença entre duas posições; em repetição, o fim e o início são vizinhos. */
export function drift(a: number, b: number, durationMs: number, loop: boolean) {
    const gap = Math.abs(a - b)
    return loop && durationMs ? Math.min(gap, Math.abs(durationMs - gap)) : gap
}

/** Estado seguinte de um canal. O outro canal nunca entra aqui. */
export function applyCommand(current: ChannelState, cmd: ChannelCommand, now: number, durationMs = 0): ChannelState {
    const state = settle(current, now),
        next = { ...state, revision: state.revision + 1 }
    switch (cmd.action) {
        case "play":
            return { ...next, trackId: cmd.trackId, durationMs, status: "tocando", positionMs: 0, startedAt: now }
        case "pause":
            return state.status === "tocando" ? { ...next, status: "pausado", positionMs: positionAt(state, now), startedAt: null } : next
        case "resume":
            return state.trackId && state.status !== "tocando" ? { ...next, status: "tocando", startedAt: now } : next
        case "stop":
            return { ...next, status: "parado", positionMs: 0, startedAt: null }
        case "loop":
            // A posição é refeita no instante da troca: sem isso, as voltas já dadas contariam como fim da faixa.
            return {
                ...next,
                loop: cmd.loop,
                ...(state.status === "tocando" ? { positionMs: positionAt(state, now), startedAt: now } : {}),
            }
        case "volume":
            return { ...next, volume: cmd.volume }
    }
}

export type SyncedSound = SoundView & { offset: number }
/** Cada canal fica com a maior revisão conhecida: uma resposta atrasada não desfaz um comando mais novo. */
export function latestSound(previous: SyncedSound | undefined, next: SyncedSound): SyncedSound {
    if (!previous) return next
    const pick = (name: Channel) =>
        previous.channels[name].revision > next.channels[name].revision ? previous.channels[name] : next.channels[name]
    return { ...next, channels: { musica: pick("musica"), ambiente: pick("ambiente") } }
}

export function clock(ms: number) {
    const seconds = Math.floor(Math.max(0, ms) / 1000)
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
}
