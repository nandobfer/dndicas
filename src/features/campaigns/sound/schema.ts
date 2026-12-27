import { z } from "zod"
import library from "./library.json"

export const channels = ["musica", "ambiente"] as const
export type Channel = (typeof channels)[number]
export const kinds = [...channels, "efeito"] as const
export type Kind = (typeof kinds)[number]
export const kindLabels: Record<Kind, string> = { musica: "Música", ambiente: "Ambiente", efeito: "Efeito" }
/** Categorias dos envios do mestre, independentes das coleções de fábrica. */
export const categories = ["Natureza e exploração", "Civilização", "Perigo e mistério", "Batalhas"] as const

const MB = 1024 * 1024
/** Limites de envio por tipo e o total por campanha. */
export const limits: Record<Kind, { bytes: number; ms: number }> = {
    musica: { bytes: 30 * MB, ms: 15 * 60_000 },
    ambiente: { bytes: 30 * MB, ms: 15 * 60_000 },
    efeito: { bytes: 10 * MB, ms: 30_000 },
}
export const MAX_UPLOAD = 30 * MB
export const CAMPAIGN_QUOTA = 500 * MB
export const CAMPAIGN_TRACKS = 500
/** Um efeito que não começou neste prazo é descartado: atrasado, ele não combina mais com a cena. */
export const EFFECT_WINDOW = 3000

/** Faixa do acervo de fábrica: índice versionado no repositório, arquivo no storage privado. */
export type LibraryTrack = {
    id: string
    titulo: string
    categoria: string
    cenario: string
    canal: Channel
    situacao?: string
    emocao?: string
    intensidade?: string
    tags: string[]
    duracaoMs: number
    arquivo: string
    bytes: number
    sha256: string
}
export const soundLibrary = library as LibraryTrack[]
const byId = new Map(soundLibrary.map((track) => [track.id, track]))
export const libraryTrack = (id: string) => byId.get(id)
export const libraryKey = (track: Pick<LibraryTrack, "sha256">) => `sound-library/v1/${track.sha256}.mp3`

/** Faixa como as listas e a busca a enxergam, venha do acervo ou da campanha. */
export type Track = {
    id: string
    title: string
    kind: Kind
    category?: string
    scene?: string
    situation?: string
    emotion?: string
    intensity?: string
    tags: string[]
    durationMs: number
}
export type CampaignTrack = Track & { revision: number; size: number }
export const factoryTracks: Track[] = soundLibrary.map((t) => ({
    id: t.id,
    title: t.titulo,
    kind: t.canal,
    category: t.categoria,
    scene: t.cenario,
    situation: t.situacao,
    emotion: t.emocao,
    intensity: t.intensidade,
    tags: t.tags,
    durationMs: t.duracaoMs,
}))

export type Status = "tocando" | "pausado" | "parado"
export type ChannelState = {
    trackId: string | null
    durationMs: number
    status: Status
    /** Posição no instante `startedAt` (tocando) ou a posição parada. */
    positionMs: number
    startedAt: number | null
    loop: boolean
    volume: number
    revision: number
}
export type SoundChannels = Record<Channel, ChannelState>
/** O que cada participante recebe de um canal. Sem `title`: a faixa é da campanha e quem lê não é o mestre. */
export type ChannelView = ChannelState & { title?: string; scene?: string; version?: string }
export type SoundView = { now: number; channels: Record<Channel, ChannelView> }
export type SoundEffect = { id: string; trackId: string; at: number; title?: string }

const trackId = z.string().regex(/^(?:[a-f\d]{24}|dnd-[a-z\d-]{1,80})$/)
const channel = z.enum(channels)
export const soundCommand = z.discriminatedUnion("action", [
    z.strictObject({ action: z.literal("play"), channel, trackId }),
    z.strictObject({ action: z.literal("pause"), channel }),
    z.strictObject({ action: z.literal("resume"), channel }),
    z.strictObject({ action: z.literal("stop"), channel }),
    z.strictObject({ action: z.literal("loop"), channel, loop: z.boolean() }),
    z.strictObject({ action: z.literal("volume"), channel, volume: z.int().min(0).max(100) }),
    z.strictObject({ action: z.literal("effect"), trackId }),
])
export type SoundCommand = z.infer<typeof soundCommand>
export type ChannelCommand = Exclude<SoundCommand, { action: "effect" }>
/** `revision` é a do canal que o mestre está vendo; efeitos não têm canal nem revisão. */
export const soundRequest = z.strictObject({
    operation: z.uuid(),
    revision: z.int().nonnegative().optional(),
    cmd: soundCommand,
})
export type SoundRequest = z.infer<typeof soundRequest>
export type SoundReply = { state: SoundView; effect?: SoundEffect; repeated?: boolean }
export type SoundEvent =
    | { type: "sound-state"; state: SoundView }
    | { type: "sound-effect"; effect: SoundEffect }
    | ({ type: "sound-ack"; operation: string } & SoundReply)
    /** Sem `error`, a sala não sabe se gravou: o cliente repete o mesmo pedido por HTTP. */
    | { type: "sound-refused"; operation: string; error?: string; code?: string; state?: SoundView }

const text = (max: number) => z.string().trim().max(max)
export const trackFields = z.strictObject({
    title: text(120).min(1),
    kind: z.enum(kinds),
    category: z.enum(categories).nullish(),
    scene: text(80).nullish(),
    tags: z.array(text(40).min(1)).max(20).default([]),
})
export type TrackFields = z.infer<typeof trackFields>
