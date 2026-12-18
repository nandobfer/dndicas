import mongoose, { Schema, type Model } from "mongoose"

/**
 * Tokens de handoff já trocados (DND-82). O `jti` é o próprio `_id`: a unicidade vem do índice `_id`, que o MongoDB
 * cria junto com a coleção, então o consumo é um `insertOne` atômico (duplicado = já usado) desde a primeira troca,
 * sem depender de um índice secundário ainda em construção. O TTL só apaga o registro depois da validade do token.
 */
export interface IExternalAppHandoffUse {
    /** `jti` do token. */
    _id: string
    appId: string
    usedAt: Date
    expiresAt: Date
}

const ExternalAppHandoffUseSchema = new Schema<IExternalAppHandoffUse>(
    {
        _id: { type: String, required: true },
        appId: { type: String, required: true },
        usedAt: { type: Date, required: true },
        expiresAt: { type: Date, required: true },
    },
    { collection: "external_app_handoff_uses", versionKey: false },
)

ExternalAppHandoffUseSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export const ExternalAppHandoffUseModel: Model<IExternalAppHandoffUse> =
    (mongoose.models.ExternalAppHandoffUse as Model<IExternalAppHandoffUse>) ||
    mongoose.model<IExternalAppHandoffUse>("ExternalAppHandoffUse", ExternalAppHandoffUseSchema)
