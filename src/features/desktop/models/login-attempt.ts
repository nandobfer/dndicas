import mongoose, { Schema, type Model } from "mongoose"

/**
 * Tentativa de login externo do Dndicas Desktop (DND-193). Guarda só o resumo da prova, que nunca sai da memória do
 * aplicativo antes da troca. O uso único vem da mudança de estado condicional; o TTL apenas limpa.
 */
export interface IDesktopLoginAttempt {
    /** Referência pública. */
    _id: string
    challenge: string
    code: string
    status: "pending" | "approved" | "denied" | "cancelled" | "consumed"
    userId?: string
    /** `sessionVersion` de quem autorizou: trocar a senha antes da troca derruba a autorização. */
    sessionVersion?: number
    createdAt: Date
    expiresAt: Date
}

const DesktopLoginAttemptSchema = new Schema<IDesktopLoginAttempt>(
    {
        _id: { type: String, required: true },
        challenge: { type: String, required: true },
        code: { type: String, required: true },
        status: { type: String, enum: ["pending", "approved", "denied", "cancelled", "consumed"], required: true },
        userId: { type: String },
        sessionVersion: { type: Number },
        createdAt: { type: Date, required: true },
        expiresAt: { type: Date, required: true },
    },
    { collection: "desktop_login_attempts", versionKey: false },
)

DesktopLoginAttemptSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })

export const DesktopLoginAttemptModel: Model<IDesktopLoginAttempt> =
    (mongoose.models.DesktopLoginAttempt as Model<IDesktopLoginAttempt>) || mongoose.model<IDesktopLoginAttempt>("DesktopLoginAttempt", DesktopLoginAttemptSchema)
