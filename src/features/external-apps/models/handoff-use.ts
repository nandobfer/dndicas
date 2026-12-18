import mongoose, { Schema, type Model } from "mongoose"

/**
 * Tokens de handoff já trocados (DND-82): o `jti` único faz do consumo um `insertOne` atômico (duplicado = já
 * usado). O TTL apaga o registro depois da validade do token, quando ele já não passaria pela assinatura.
 */
export interface IExternalAppHandoffUse {
    jti: string
    appId: string
    usedAt: Date
    expiresAt: Date
}

const ExternalAppHandoffUseSchema = new Schema<IExternalAppHandoffUse>(
    {
        jti: { type: String, required: true, unique: true },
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
