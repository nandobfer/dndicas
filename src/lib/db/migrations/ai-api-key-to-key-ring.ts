import { randomBytes } from "node:crypto"
import { isEncryptedSecret } from "@/lib/crypto/secretBox"
import { invalidateStoredIntegrations } from "@/lib/integrations/store"
import { logger } from "@/lib/logger"
import { Integration } from "../models/Integration"

/** Provedores de IA por API key: a chave única (`secretValues.apiKey`) vira o chaveiro da biblioteca. */
export const KEY_RING_INTEGRATION_IDS = ["ai_opencode_go", "ai_gemini", "ai_anthropic", "ai_openai", "ai_deepseek", "ai_jev"] as const

export const MIGRATED_API_KEY_NAME = "Chave principal"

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
        const legacy = doc?.secretValues?.apiKey
        if (!doc || doc.apiKeys !== undefined || !isEncryptedSecret(legacy)) continue
        const id = newApiKeyId()
        const at = doc.updatedAt ? new Date(doc.updatedAt) : new Date()
        const result = await Integration.collection.updateOne(
            { integrationId, apiKeys: { $exists: false } },
            { $set: { apiKeys: [{ id, name: MIGRATED_API_KEY_NAME, secret: legacy, createdAt: at, updatedAt: at, createdBy: doc.updatedBy ?? "system:migration" }], activeApiKeyId: id, selectedApiKeyIds: [id] } },
        )
        if (result.modifiedCount > 0) migrated++
    }
    if (migrated > 0) {
        invalidateStoredIntegrations()
        logger.warn({ migrated }, "[migration] API keys dos provedores de IA viraram a primeira chave nomeada do chaveiro")
    }
    return migrated
}
