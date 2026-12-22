import { Schema, model, models, type InferSchemaType, type Model } from "mongoose"

const text = { type: String, required: true }
const number = { type: Number, required: true }
const channel = {
    trackId: { type: String, default: null },
    durationMs: number,
    status: text,
    positionMs: number,
    startedAt: { type: Number, default: null },
    loop: { type: Boolean, required: true },
    volume: number,
    revision: number,
}
/** Um documento por campanha. Fica fora de `Campaign` porque `campaign.revision` invalida a projeção da mesa em curso. */
const states = new Schema(
    {
        campaignId: { ...text, unique: true },
        channels: { musica: channel, ambiente: channel },
        /** Pedidos já aplicados: o mesmo UUID, pelo WebSocket ou por HTTP, não vale duas vezes. */
        operations: [{ _id: false, id: text, cmd: text }],
        /** Efeitos recém-disparados: só autorizam o download do arquivo, nunca voltam no estado. */
        effects: [{ _id: false, id: text, trackId: text, at: number }],
    },
    { timestamps: true, collection: "campaign_sound_states" },
)
const tracks = new Schema(
    {
        campaignId: text,
        createdBy: text,
        operation: text,
        title: text,
        kind: text,
        category: String,
        scene: String,
        tags: [String],
        mime: text,
        size: number,
        durationMs: number,
        key: text,
        /** pending → ready → cleanup. */
        status: text,
        revision: { type: Number, default: 1 },
        /** Tocar escreve aqui para disputar a mesma escrita com a exclusão da faixa. */
        usedAt: Date,
    },
    { timestamps: true, collection: "campaign_sound_tracks" },
)
tracks.index({ campaignId: 1, status: 1, createdAt: -1 })
tracks.index({ campaignId: 1, operation: 1 }, { unique: true })
export type SoundStateRow = InferSchemaType<typeof states>
export type SoundTrackRow = InferSchemaType<typeof tracks>
export const SoundStates = (models.CampaignSoundState as Model<SoundStateRow>) || model("CampaignSoundState", states)
export const SoundTracks = (models.CampaignSoundTrack as Model<SoundTrackRow>) || model("CampaignSoundTrack", tracks)
