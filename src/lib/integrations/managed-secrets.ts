import { LEGACY_DOC_DEFAULTS } from "@nandobfer/integracoes"
import { encryptSecret, isSecretBoxConfigured } from "@/lib/crypto/secretBox"
import { dbConnect } from "@/lib/db"
import { Integration } from "@/lib/db/models/Integration"
import type { IntegrationId } from "./catalog"
import { invalidateStoredIntegrations } from "./store"

/**
 * Grava (cifrados) os segredos `managed` de uma integração — os que só a configuração automática da própria
 * integração escreve (ex.: tokens dos agentes e segredo do webhook do Engramind). `null` limpa. O valor nunca vai
 * para log, auditoria ou resposta.
 */
export async function writeManagedSecrets(id: IntegrationId, values: Record<string, string | null>, actorId: string): Promise<void> {
    if (!isSecretBoxConfigured()) throw new Error(`INTEGRATIONS_ENCRYPTION_KEY ausente: os segredos da integração ${id} não podem ser gravados`)
    await dbConnect()
    const set: Record<string, unknown> = { updatedBy: actorId, updatedAt: new Date() }
    for (const [key, value] of Object.entries(values)) set[`secretValues.${key}`] = value === null ? null : encryptSecret(value)
    await Integration.updateOne(
        { integrationId: id },
        { $set: set, $setOnInsert: { ...LEGACY_DOC_DEFAULTS, publicValues: {}, createdBy: actorId, createdAt: new Date() } },
        { upsert: true },
    )
    invalidateStoredIntegrations()
}
