import { randomBytes } from "node:crypto"
import { LEGACY_DOC_DEFAULTS } from "@nandobfer/integracoes"
import { encryptSecret, isEncryptedSecret, isSecretBoxConfigured } from "@/lib/crypto/secretBox"
import { invalidateStoredIntegrations } from "@/lib/integrations/store"
import { logger } from "@/lib/logger"
import { Integration } from "../models/Integration"

/** Provedores de IA por API key: a chave única (`secretValues.apiKey`) vira o chaveiro da biblioteca. */
export const KEY_RING_INTEGRATION_IDS = ["ai_opencode_go", "ai_gemini", "ai_anthropic", "ai_openai", "ai_deepseek", "ai_jev"] as const

export const MIGRATED_API_KEY_NAME = "Chave principal"

/**
 * Variáveis legadas do `.env` dos provedores (antes da DND-79 o catálogo do app lia `GOOGLE_API_KEY` para o Gemini). O
 * catálogo da biblioteca não declara essa variável e o chaveiro só lê o banco: sem a importação, quem dependia do `.env`
 * perde o Gemini.
 */
export const LEGACY_API_KEY_ENV: Partial<Record<(typeof KEY_RING_INTEGRATION_IDS)[number], string>> = { ai_gemini: "GOOGLE_API_KEY" }

const newApiKeyId = () => `key_${randomBytes(9).toString("hex")}`

/**
 * DND-79 (como a `migrate-ai-provider-api-keys` do Opex): a API key única dos provedores de IA (`secretValues.apiKey`)
 * vira a primeira chave nomeada do chaveiro da biblioteca `@nandobfer/integracoes` ("Chave principal"), já principal e
 * em uso. A caixa cifrada é reaproveitada, sem decifrar.
 *
 * Só COPIA: o `secretValues.apiKey` legado fica intacto (rollback). Idempotente: só toca o documento que ainda não tem
 * chaveiro (`apiKeys` ausente).
 */
export async function migrateAiApiKeysToKeyRing(): Promise<number> {
    let migrated = 0
    for (const integrationId of KEY_RING_INTEGRATION_IDS) {
        const doc = (await Integration.collection.findOne({ integrationId })) as { secretValues?: Record<string, unknown>; apiKeys?: unknown[]; updatedAt?: Date; updatedBy?: string } | null
        // Chaveiro já configurado: nada a fazer.
        if (doc?.apiKeys !== undefined) continue
        let legacy = doc?.secretValues?.apiKey
        if (legacy === undefined) {
            const imported = legacyEnvKey(integrationId)
            if (imported === "no-cipher") continue
            legacy = imported ?? undefined
        }
        if (!isEncryptedSecret(legacy)) continue
        const id = newApiKeyId()
        const at = doc?.updatedAt ? new Date(doc.updatedAt) : new Date()
        const result = await Integration.collection.updateOne(
            { integrationId, apiKeys: { $exists: false } },
            { $setOnInsert: { ...LEGACY_DOC_DEFAULTS, publicValues: {}, secretValues: {}, createdAt: at, createdBy: "system:migration", updatedAt: at, updatedBy: "system:migration" }, $set: { apiKeys: [{ id, name: MIGRATED_API_KEY_NAME, secret: legacy, createdAt: at, updatedAt: at, createdBy: doc?.updatedBy ?? "system:migration" }], activeApiKeyId: id, selectedApiKeyIds: [id] } },
            { upsert: true },
        )
        if (result.modifiedCount > 0 || result.upsertedCount > 0) migrated++
    }
    if (migrated > 0) {
        invalidateStoredIntegrations()
        logger.warn({ migrated }, "[migration] API keys dos provedores de IA viraram a primeira chave nomeada do chaveiro")
    }
    return migrated
}

/**
 * Chave do `.env` legado do provedor, cifrada para o chaveiro. `null`: sem variável (ou segredo limpo pelo
 * administrador, `secretValues.apiKey: null`, que o chamador já excluiu). `"no-cipher"`: há variável, mas sem
 * `INTEGRATIONS_ENCRYPTION_KEY` o segredo não pode ser gravado; o log avisa (sem o valor) e o próximo boot tenta de novo.
 */
function legacyEnvKey(integrationId: (typeof KEY_RING_INTEGRATION_IDS)[number]) {
    const envName = LEGACY_API_KEY_ENV[integrationId]
    const value = envName ? process.env[envName]?.trim() : undefined
    if (!envName || !value) return null
    if (!isSecretBoxConfigured()) {
        logger.warn({ integrationId, env: envName }, `[migration] ${envName} definida, mas sem INTEGRATIONS_ENCRYPTION_KEY a chave não entra no chaveiro: configure a chave de criptografia ou cadastre a API key em Integrações › Provedores de IA`)
        return "no-cipher" as const
    }
    return encryptSecret(value)
}
