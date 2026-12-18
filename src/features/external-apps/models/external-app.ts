import mongoose, { Schema, type Model } from "mongoose"
import type { EncryptedSecret } from "@/lib/crypto/secretBox"

/** App cliente autorizado a usar o login com o Dungeons & Dicas (DND-82). Coleção `external_apps`. */
export interface IExternalApp {
    _id: mongoose.Types.ObjectId
    /** Identificador público (slug), único e imutável, usado em `/conectar?app=`. */
    clientId: string
    name: string
    /** Origens (`https://host[:porta]`) liberadas no CORS do `connect-config`. */
    allowedOrigins: string[]
    active: boolean
    /** SHA-256 da credencial: é o que autentica a troca. */
    secretHash: string
    /** Cópia cifrada da credencial, só para a revelação no editor. */
    secretEncrypted: EncryptedSecret
    secretPrefix: string
    secretSuffix: string
    secretCreatedAt: Date
    lastUsedAt: Date | null
    createdBy: string
    version: number
    createdAt: Date
    updatedAt: Date
}

const ExternalAppSchema = new Schema<IExternalApp>(
    {
        clientId: { type: String, required: true, unique: true, immutable: true, trim: true },
        name: { type: String, required: true, trim: true },
        allowedOrigins: { type: [String], default: [] },
        active: { type: Boolean, default: true },
        secretHash: { type: String, required: true, unique: true, select: false },
        secretEncrypted: { type: Schema.Types.Mixed, required: true, select: false },
        secretPrefix: { type: String, required: true },
        secretSuffix: { type: String, required: true },
        secretCreatedAt: { type: Date, required: true },
        lastUsedAt: { type: Date, default: null },
        createdBy: { type: String, required: true },
        version: { type: Number, default: 1 },
    },
    { timestamps: true, collection: "external_apps" },
)

export const ExternalAppModel: Model<IExternalApp> =
    (mongoose.models.ExternalApp as Model<IExternalApp>) || mongoose.model<IExternalApp>("ExternalApp", ExternalAppSchema)
