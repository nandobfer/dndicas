import mongoose, { type ClientSession } from "mongoose"
import { DomainError } from "@/lib/api/route"
import { requireCampaignOwner } from "../access"
import { SoundStates, SoundTracks } from "../../models/sound"
import {
    channels,
    libraryTrack,
    soundRequest,
    type Channel,
    type ChannelView,
    type Kind,
    type SoundChannels,
    type SoundCommand,
    type SoundEffect,
    type SoundReply,
    type SoundView,
} from "../../sound/schema"
import { applyCommand, initialChannels, settle } from "../../sound/playback"
import { announceSound } from "./realtime"
import { requirePlayable } from "../adventures/playable"

const OPERATIONS = 100
/** Prazo em que os jogadores podem baixar o arquivo de um efeito disparado. */
export const EFFECT_ACCESS = 30_000
const unavailable = () => new DomainError(404, "Faixa indisponível para este canal.", "SOUND_TRACK")

const channelsOf = (row: { channels?: unknown } | null): SoundChannels => {
    const saved = row?.channels as SoundChannels | undefined
    if (!saved) return initialChannels()
    const state = { musica: { ...saved.musica }, ambiente: { ...saved.ambiente } }
    // Uma nova gravação pode ter outra duração. Não reative uma execução sem loop que já terminou.
    for (const name of channels) {
        const current = state[name]
        const track = current.trackId ? libraryTrack(current.trackId) : undefined
        if (!track || track.duracaoMs === current.durationMs) continue
        const previous = settle(current, Date.now())
        state[name] = { ...previous, durationMs: track.duracaoMs, positionMs: Math.min(previous.positionMs, track.duracaoMs - 1) }
    }
    return state
}

/** Estado por papel: o título de uma faixa da campanha só vai ao mestre, para não adiantar a trama. */
async function viewer(state: SoundChannels) {
    const own = channels.map((name) => state[name].trackId).filter((id): id is string => !!id && !libraryTrack(id))
    const rows = own.length ? await SoundTracks.find({ _id: { $in: own } }, { title: 1, scene: 1 }).lean() : []
    const names = new Map(rows.map((row) => [String(row._id), row]))
    return (owner: boolean): SoundView => {
        const now = Date.now()
        const describe = (name: Channel): ChannelView => {
            const { trackId, durationMs, status, positionMs, startedAt, loop, volume, revision } = settle(state[name], now)
            const view = { trackId, durationMs, status, positionMs, startedAt, loop, volume, revision }
            const factory = trackId ? libraryTrack(trackId) : undefined
            if (factory) return { ...view, title: factory.titulo, scene: factory.cenario, version: factory.sha256.slice(0, 12) }
            const saved = owner && trackId ? names.get(trackId) : undefined
            return saved ? { ...view, title: saved.title, ...(saved.scene ? { scene: saved.scene } : {}) } : view
        }
        return { now, channels: { musica: describe("musica"), ambiente: describe("ambiente") } }
    }
}
/** Só leitura: campanha que nunca tocou nada recebe os dois canais em silêncio, sem gravar. */
export async function readSound(campaignId: string) {
    return viewer(channelsOf(await SoundStates.findOne({ campaignId }).lean()))
}
/** O documento nasce fora da transação: duas criações simultâneas ali seriam um erro sem nova tentativa. */
export async function ensureSound(campaignId: string) {
    try {
        await SoundStates.updateOne(
            { campaignId },
            { $setOnInsert: { channels: initialChannels(), operations: [], effects: [] } },
            { upsert: true },
        )
    } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error
    }
}
async function trackFor(campaignId: string, id: string, kind: Kind, session: ClientSession) {
    const factory = libraryTrack(id)
    if (factory) {
        if (factory.canal !== kind) throw unavailable()
        return { durationMs: factory.duracaoMs, title: factory.titulo }
    }
    if (!mongoose.isObjectIdOrHexString(id)) throw unavailable()
    const row = await SoundTracks.findOneAndUpdate(
        { _id: id, campaignId, kind, status: "ready" },
        { usedAt: new Date() },
        { session, returnDocument: "after", timestamps: false },
    )
    if (!row) throw unavailable()
    return { durationMs: row.durationMs, title: row.title }
}

export type SoundActor = { userId: string; realUserId?: string }
/** Simulação de usuário escuta e lê, mas não grava. */
export function requireRealUser({ userId, realUserId }: SoundActor) {
    if (realUserId && realUserId !== userId) throw new DomainError(403, "Volte à sua conta para alterar o som da mesa.", "OWNER_ONLY")
}
/**
 * Confirma um comando do mestre. Grava só o canal afetado e nunca toca em `campaign.revision`, que invalidaria a
 * projeção da mesa. O mesmo UUID devolve o estado atual sem aplicar de novo; revisão antiga do canal é recusada.
 */
export async function commitSound(id: string, actor: SoundActor, input: unknown): Promise<SoundReply> {
    requireRealUser(actor)
    const { operation, revision, cmd } = soundRequest.parse(input)
    const campaignId = String((await requireCampaignOwner(id, actor.userId))._id)
    await ensureSound(campaignId)
    const request = JSON.stringify(cmd)
    const result = await mongoose.connection.transaction((session) => apply(campaignId, actor.userId, { operation, revision, cmd, request }, session))
    const view = await viewer(result.state)
    if (result.stale)
        throw new DomainError(409, "O som mudou em outra janela. Confira e tente novamente.", "SOUND_STALE", { state: view(true) })
    const { effect, repeated } = result
    if (!repeated) void announceSound({ campaignId, view, effect })
    return { state: view(true), ...(effect ? { effect } : {}), ...(repeated ? { repeated } : {}) }
}
type Applied = { state: SoundChannels; effect?: SoundEffect; repeated?: boolean; stale?: boolean }
async function apply(
    campaignId: string,
    userId: string,
    { operation, revision, cmd, request }: { operation: string; revision?: number; cmd: SoundCommand; request: string },
    session: ClientSession,
): Promise<Applied> {
    requirePlayable(await requireCampaignOwner(campaignId, userId, session))
    const row = await SoundStates.findOne({ campaignId }).session(session).lean(),
        state = channelsOf(row)
    const known = row?.operations.find((o) => o.id === operation)
    if (known) {
        if (known.cmd !== request) throw new DomainError(409, "Este pedido já foi usado por outro comando.", "SOUND_OPERATION")
        const effect = row?.effects.find((e) => e.id === operation)
        return { state, repeated: true, ...(effect ? { effect: { id: effect.id, trackId: effect.trackId, at: effect.at } } : {}) }
    }
    const now = Date.now()
    const operations = { $each: [{ id: operation, cmd: request }], $slice: -OPERATIONS }
    if (cmd.action === "effect") {
        const { title } = await trackFor(campaignId, cmd.trackId, "efeito", session)
        const effect = { id: operation, trackId: cmd.trackId, at: now }
        const effects = [...(row?.effects ?? []).filter((e) => now - e.at < EFFECT_ACCESS), effect]
        await SoundStates.updateOne({ campaignId }, { $set: { effects }, $push: { operations } }, { session })
        return { state, effect: { ...effect, title } }
    }
    const current = state[cmd.channel]
    if (revision !== current.revision) return { state, stale: true }
    const durationMs = cmd.action === "play" ? (await trackFor(campaignId, cmd.trackId, cmd.channel, session)).durationMs : 0
    state[cmd.channel] = applyCommand(current, cmd, now, durationMs)
    await SoundStates.updateOne(
        { campaignId },
        { $set: { [`channels.${cmd.channel}`]: state[cmd.channel] }, $push: { operations } },
        { session },
    )
    return { state }
}

/**
 * Libera uma faixa da campanha para exclusão ou troca de tipo. Tocando ou pausada, recusa; apenas selecionada num
 * canal parado, tira a seleção. Devolve se algum canal mudou.
 */
export async function releaseTrack(campaignId: string, trackId: string, session: ClientSession) {
    const row = await SoundStates.findOne({ campaignId }).session(session).lean(),
        state = channelsOf(row),
        now = Date.now()
    let released = false
    for (const name of channels) {
        const current = settle(state[name], now)
        if (current.trackId !== trackId) continue
        if (current.status !== "parado") throw new DomainError(409, "Faixa em uso na mesa. Pare o canal antes de continuar.", "SOUND_IN_USE")
        const next = { ...current, trackId: null, durationMs: 0, revision: current.revision + 1 }
        await SoundStates.updateOne({ campaignId }, { $set: { [`channels.${name}`]: next } }, { session })
        released = true
    }
    return released
}
/** A faixa está num canal ou num efeito recém-disparado: só assim um jogador pode baixá-la. */
export async function audible(campaignId: string, trackId: string) {
    return !!(await SoundStates.exists({
        campaignId,
        $or: [
            { "channels.musica.trackId": trackId },
            { "channels.ambiente.trackId": trackId },
            { effects: { $elemMatch: { trackId, at: { $gte: Date.now() - EFFECT_ACCESS } } } },
        ],
    }))
}
