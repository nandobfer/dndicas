import { Schema, model, models, type InferSchemaType, type Model } from "mongoose"
import { IMAGE_CAUSES } from "../media/failures"
const common = {
    campaignId: { type: String, required: true },
    createdBy: { type: String, required: true },
    memberId: { type: String, required: true },
    revision: { type: Number, default: 1 },
}
const text = { type: String, required: true }
const assets = new Schema(
    {
        ...common,
        name: text,
        mime: text,
        size: { type: Number, required: true },
        key: text,
        thumbnail: String,
        ratio: Number,
        width: Number,
        height: Number,
        portrait: Boolean,
        origin: text,
        status: text,
        generationId: String,
        /** Quem pode ver a imagem, decidido pelo mestre (DND-136). Ausente: ninguém conferiu. */
        exposure: String,
        derived: Schema.Types.Mixed,
    },
    { timestamps: true, collection: "campaign_media_assets" },
)
assets.index({ campaignId: 1, status: 1, memberId: 1, createdAt: -1 })
assets.index({ campaignId: 1, status: 1, origin: 1, mime: 1, createdAt: -1 })
/** A rotina de 1 minuto procura os envios abandonados da preparação de lugares em todas as campanhas. */
assets.index({ status: 1, createdAt: 1 }, { partialFilterExpression: { "derived.operation": { $exists: true } } })
const shares = new Schema(
    { ...common, assetId: text, title: text, recipients: [String], operation: text, presentationId: text, revokedAt: Date, mode: String },
    { timestamps: true, collection: "campaign_media_shares" },
)
shares.index({ campaignId: 1, assetId: 1 }, { unique: true })
shares.index({ campaignId: 1, recipients: 1 })
const jobs = new Schema(
    {
        ...common,
        operation: text,
        request: text,
        battlemap: String,
        analysis: Boolean,
        accessVersion: Number,
        status: text,
        assetId: String,
        counts: { type: Boolean, default: true },
        startedAt: Date,
        completedAt: Date,
        model: String,
        provider: String,
        responseId: String,
        used: Number,
        dispatched: Boolean,
        /** Etapas do Battlemaps (DND-158): implantação, posse de quem executa e quantas vezes voltou à fila. */
        instance: String,
        claim: String,
        until: Date,
        requeues: Number,
        /** Só com a coleta ligada: a volta à fila apaga `startedAt`, e a medição continua do primeiro início. */
        metered: Schema.Types.Mixed,
        /** Quando a posse se perdeu, enquanto o armazenamento não confirma se a arte ficou guardada. */
        verifying: Date,
        /** O mestre autorizou uma correção automática da planta, e ela já foi enviada. */
        repair: Boolean,
        repaired: Boolean,
        /** Por que falhou. Permite contar as falhas do provedor por período sem ler mensagem alguma. */
        cause: { type: String, enum: IMAGE_CAUSES },
    },
    { timestamps: true, collection: "campaign_image_generations" },
)
jobs.index({ campaignId: 1, createdBy: 1, operation: 1 }, { unique: true })
jobs.index({ campaignId: 1, counts: 1, createdAt: -1 })
jobs.index({ responseId: 1 }, { sparse: true })
/** A rotina de 1 minuto procura as etapas do Battlemaps em andamento em todas as campanhas. */
jobs.index({ status: 1, instance: 1 }, { partialFilterExpression: { battlemap: { $exists: true } } })
export const Assets = (models.CampaignMedia as Model<InferSchemaType<typeof assets>>) || model("CampaignMedia", assets)
export const Shares = (models.CampaignShare as Model<InferSchemaType<typeof shares>>) || model("CampaignShare", shares)
export const Jobs = (models.CampaignGeneration as Model<InferSchemaType<typeof jobs>>) || model("CampaignGeneration", jobs)
