import mongoose from "mongoose"
import { LEGACY_DOC_DEFAULTS } from "@nandobfer/integracoes"
import { AUTH_SESSION_MAX_AGE_DAYS_DEFAULT, AUTH_SESSION_UPDATE_AGE_DAYS_DEFAULT } from "@nandobfer/integracoes/auth"
import { Integration } from "../models/Integration"
import { logger } from "@/lib/logger"

const MARK_ID = "google-auth-to-auth"
const BOOTSTRAP_AUDIT_USER = "system:migration"

interface LegacyDoc {
    publicValues?: Record<string, unknown>
    secretValues?: Record<string, unknown>
}

/**
 * DND-79: a "Autenticação Google" (`google_auth`) virou a "Autenticação" da biblioteca `@nandobfer/integracoes`
 * (`auth`). Copia o `clientId` e a caixa cifrada do `clientSecret` (sem decifrar) para o documento `auth`, só nos
 * campos ausentes, e grava os métodos de entrada ligados e a duração da sessão de antes (20 anos, renovada a cada 30
 * dias): nada muda para quem entra. O `google_auth` fica no banco (rollback). Roda UMA vez (marca em
 * `migration_marks`): depois, o que o administrador mudar na Autenticação vale.
 *
 * Roda ANTES do `seed-integrations-from-env`, para o valor editado no banco vencer o do `.env`.
 */
export async function migrateGoogleAuthToAuth(now: Date = new Date()): Promise<{ copied: string[] }> {
    const marks = mongoose.connection.collection<{ _id: string; at: Date }>("migration_marks")
    if (await marks.findOne({ _id: MARK_ID })) return { copied: [] }
    const legacy = (await Integration.collection.findOne({ integrationId: "google_auth" })) as LegacyDoc | null
    const current = (await Integration.collection.findOne({ integrationId: "auth" })) as LegacyDoc | null

    const set: Record<string, unknown> = {}
    const copied: string[] = []
    const clientId = legacy?.publicValues?.clientId
    if (typeof clientId === "string" && clientId.trim() && current?.publicValues?.clientId === undefined) {
        set["publicValues.clientId"] = clientId
        copied.push("clientId")
    }
    const secret = legacy?.secretValues?.clientSecret
    if (secret !== undefined && current?.secretValues?.clientSecret === undefined) {
        set["secretValues.clientSecret"] = secret
        copied.push("clientSecret")
    }
    const defaults: Record<string, unknown> = {
        emailPasswordEnabled: true,
        googleEnabled: true,
        sessionMaxAgeDays: AUTH_SESSION_MAX_AGE_DAYS_DEFAULT,
        sessionUpdateAgeDays: AUTH_SESSION_UPDATE_AGE_DAYS_DEFAULT,
    }
    for (const [key, value] of Object.entries(defaults)) if (current?.publicValues?.[key] === undefined) set[`publicValues.${key}`] = value

    await Integration.collection.updateOne(
        { integrationId: "auth" },
        {
            ...(Object.keys(set).length ? { $set: set } : {}),
            $setOnInsert: { integrationId: "auth", ...LEGACY_DOC_DEFAULTS, createdBy: BOOTSTRAP_AUDIT_USER, createdAt: now, updatedBy: BOOTSTRAP_AUDIT_USER, updatedAt: now },
        },
        { upsert: true },
    )
    // Documento novo sem nenhum valor: os objetos precisam existir (o `$setOnInsert` não pode tocar os mesmos caminhos do `$set`).
    await Integration.collection.updateOne({ integrationId: "auth", publicValues: { $exists: false } }, { $set: { publicValues: {} } })
    await Integration.collection.updateOne({ integrationId: "auth", secretValues: { $exists: false } }, { $set: { secretValues: {} } })

    if (copied.length) logger.warn({ copied }, "[migration] Autenticação Google copiada para a integração Autenticação")
    await marks.updateOne({ _id: MARK_ID }, { $setOnInsert: { at: now } }, { upsert: true })
    return { copied }
}
