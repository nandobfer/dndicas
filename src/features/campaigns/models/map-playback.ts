import { Schema, model, models, type InferSchemaType, type Model } from "mongoose"

/** Um documento por cena. Fica fora de `Campaign` porque `campaign.revision` invalida a projeção da mesa em curso. */
const schema = new Schema(
    {
        campaignId: { type: String, required: true },
        sceneId: { type: String, required: true },
        /** O estado vale para esta versão do mapa: trocar o arquivo recomeça a reprodução. */
        mapVersionId: { type: String, required: true },
        status: { type: String, enum: ["tocando", "pausado"], required: true },
        positionMs: { type: Number, required: true },
        startedAt: { type: Number, default: null },
        loop: { type: Boolean, required: true },
        revision: { type: Number, required: true },
        /** Pedidos já aplicados: o mesmo UUID, pela sala ou por HTTP, não vale duas vezes. */
        operations: [{ _id: false, id: { type: String, required: true }, cmd: { type: String, required: true } }],
    },
    { timestamps: true, collection: "campaign_map_playbacks" },
)
schema.index({ campaignId: 1, sceneId: 1 }, { unique: true })
export type MapPlaybackRow = InferSchemaType<typeof schema>
export const MapPlaybacks = (models.CampaignMapPlayback as Model<MapPlaybackRow>) || model("CampaignMapPlayback", schema)
