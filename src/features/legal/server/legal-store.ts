import mongoose, { Schema, model, models, type Model } from "mongoose"
import type { LegalStore, StoredLegalVersion } from "@nandobfer/integracoes/termos/server"
import { dbConnect } from "@/lib/db"
import { User } from "@/features/users/models/user"

/**
 * Armazenamento dos Termos e privacidade do dndicas (DND-79): as versões publicadas em `legal_versions` (imutáveis,
 * índice único de `versao`) e o aceite no próprio usuário (`termsAcceptedVersion`/`termsAcceptedAt`, só usuário
 * ativo).
 */

export interface ILegalVersion extends StoredLegalVersion {
    publicadoEm: Date
}

const LegalVersionSchema = new Schema<ILegalVersion>(
    {
        versao: { type: Number, required: true, unique: true },
        termosDeUso: { type: String, required: true },
        politicaPrivacidade: { type: String, required: true },
        notas: { type: String, default: "" },
        publicadoPor: { type: String, required: true },
        publicadoEm: { type: Date, required: true },
    },
    { collection: "legal_versions", versionKey: false },
)

export const LegalVersion: Model<ILegalVersion> = (models.LegalVersion as Model<ILegalVersion>) ?? model<ILegalVersion>("LegalVersion", LegalVersionSchema)

const isDuplicateKey = (error: unknown) => (error as { code?: unknown } | null)?.code === 11000

export const legalStore: LegalStore = {
    async list(limit) {
        await dbConnect()
        return LegalVersion.find().sort({ versao: -1 }).limit(limit).lean()
    },
    async find(versao) {
        await dbConnect()
        return LegalVersion.findOne({ versao }).lean()
    },
    async create(record) {
        await dbConnect()
        try {
            await LegalVersion.create({ ...record, notas: record.notas ?? "" })
            return true
        } catch (error) {
            if (isDuplicateKey(error)) return false
            throw error
        }
    },
    async readAcceptance(userId) {
        if (!mongoose.isObjectIdOrHexString(userId)) return null
        await dbConnect()
        const user = await User.findById(userId).select({ termsAcceptedVersion: 1, termsAcceptedAt: 1 }).lean()
        return user?.termsAcceptedVersion && user.termsAcceptedAt ? { versao: user.termsAcceptedVersion, aceitoEm: user.termsAcceptedAt } : null
    },
    async writeAcceptance(userId, versao, at) {
        if (!mongoose.isObjectIdOrHexString(userId)) return false
        await dbConnect()
        const result = await User.updateOne({ _id: userId, status: "active", deleted: { $ne: true } }, { $set: { termsAcceptedVersion: versao, termsAcceptedAt: at } })
        return result.matchedCount > 0
    },
}

/** Versão vigente (a maior publicada) ou `null` sem nenhuma publicada. */
export async function currentLegalVersion(): Promise<number | null> {
    await dbConnect()
    const latest = await LegalVersion.findOne().sort({ versao: -1 }).select({ versao: 1 }).lean()
    return latest?.versao ?? null
}
