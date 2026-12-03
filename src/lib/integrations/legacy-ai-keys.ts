import type { EncryptedSecret, SecretBox, StoredIntegration } from "@nandobfer/integracoes/server"
import { LEGACY_ENV_KEY_ROW_NOTICE, LEGACY_ENV_KEY_ROW_PREFIX } from "./legacy-env-key-row"

/**
 * Chaves de IA do `.env` legado lidas em memória (DND-79). Antes da biblioteca, o Gemini lia `GOOGLE_API_KEY` direto do
 * ambiente, sem exigir o cofre. O chaveiro da biblioteca só lê o banco, e a migração `ai-api-key-to-key-ring` só grava
 * a chave cifrada (com `INTEGRATIONS_ENCRYPTION_KEY`). Enquanto o provedor não tem chaveiro salvo, a leitura das
 * configurações acrescenta uma chave sintética que aponta para a variável; o cofre do app a resolve pelo ambiente.
 * Nada disso é gravado: o segredo nunca vai ao banco em texto aberto e a caixa sintética só carrega o NOME da variável.
 */

export const LEGACY_AI_KEY_ENV: Readonly<Record<string, string>> = { ai_gemini: "GOOGLE_API_KEY" }

const MARKER = "legacy-env"
export const LEGACY_ENV_KEY_ID = "legacy-env"
export const LEGACY_ENV_KEY_NAME = "Chave do .env (GOOGLE_API_KEY)"

const envBox = (envName: string): EncryptedSecret => ({ v: 1, iv: MARKER, tag: MARKER, ct: envName }) as EncryptedSecret

/** Caixa sintética de uma variável do `.env` (nunca gravada). */
export function isLegacyEnvBox(box: unknown): box is EncryptedSecret {
    const value = box as { iv?: unknown; tag?: unknown } | null
    return value?.iv === MARKER && value?.tag === MARKER
}

/**
 * Configurações com a chave do `.env` nos provedores que ainda não têm chaveiro salvo. O chaveiro salvo (mesmo vazio)
 * e o segredo limpo pelo administrador (`secretValues.apiKey: null`) desligam o fallback, como antes.
 */
export function withLegacyEnvKeys(docs: StoredIntegration[], env: NodeJS.ProcessEnv = process.env): StoredIntegration[] {
    const result = [...docs]
    for (const [integrationId, envName] of Object.entries(LEGACY_AI_KEY_ENV)) {
        if (!env[envName]?.trim()) continue
        const index = result.findIndex((doc) => doc.integrationId === integrationId)
        const doc = index >= 0 ? result[index] : undefined
        if (doc && (doc.apiKeys !== undefined || doc.secretValues?.apiKey !== undefined)) continue
        const at = new Date(0)
        const overlay: StoredIntegration = {
            ...(doc ?? { integrationId, publicValues: {}, secretValues: {} }),
            apiKeys: [{ id: LEGACY_ENV_KEY_ID, name: LEGACY_ENV_KEY_NAME, secret: envBox(envName), createdAt: at, updatedAt: at, createdBy: "system:env" }],
            activeApiKeyId: LEGACY_ENV_KEY_ID,
            selectedApiKeyIds: [LEGACY_ENV_KEY_ID],
        } as StoredIntegration
        if (index >= 0) result[index] = overlay
        else result.push(overlay)
    }
    return result
}

/** Cofre do app que também resolve as caixas sintéticas do `.env` (o resto vai para o cofre de verdade). */
export function withLegacyEnvDecrypt(box: SecretBox, env: NodeJS.ProcessEnv = process.env): SecretBox {
    return {
        isConfigured: () => box.isConfigured(),
        fingerprint: () => box.fingerprint(),
        deriveSubkey: (purpose) => box.deriveSubkey(purpose),
        encrypt: (plain) => box.encrypt(plain),
        decrypt(secret) {
            if (!isLegacyEnvBox(secret)) return box.decrypt(secret)
            const allowed = Object.values(LEGACY_AI_KEY_ENV).includes(secret.ct)
            return allowed ? (env[secret.ct]?.trim() ?? "") : ""
        },
    }
}

export interface LegacyEnvKeyStatus {
    inUse: boolean
    envName: string | null
    /** O chaveiro pode gravar uma chave para substituir a do `.env`? (exige `INTEGRATIONS_ENCRYPTION_KEY`) */
    canReplace: boolean
}

/** O provedor está usando a chave do `.env` (sem chaveiro salvo)? Lê o documento gravado, sem a chave sintética. */
export async function legacyEnvKeyStatus(integrationId: string): Promise<LegacyEnvKeyStatus> {
    const { isSecretBoxConfigured } = await import("@/lib/crypto/secretBox")
    const canReplace = isSecretBoxConfigured()
    const envName = LEGACY_AI_KEY_ENV[integrationId] ?? null
    if (!envName) return { inUse: false, envName: null, canReplace }
    const [{ dbConnect }, { Integration }] = await Promise.all([import("@/lib/db"), import("@/lib/db/models/Integration")])
    await dbConnect()
    const stored = (await Integration.collection.findOne({ integrationId })) as StoredIntegration | null
    const effective = withLegacyEnvKeys(stored ? [stored] : []).find((doc) => doc.integrationId === integrationId)
    return { inUse: effective?.activeApiKeyId === LEGACY_ENV_KEY_ID, envName, canReplace }
}

/**
 * Linha da chave do `.env` no chaveiro (`GET .../keys`): principal e em uso, para o card não dizer "Não configurado"
 * enquanto ela responde. Não é um registro: as ações nela são recusadas (`ai-handlers.ts`). Nunca leva o segredo.
 */

export function legacyEnvKeyRow(envName: string) {
    const at = new Date(0).toISOString()
    return { id: LEGACY_ENV_KEY_ID, name: `${LEGACY_ENV_KEY_ROW_PREFIX}${envName}) — somente leitura`, active: true, primary: true, billing: { mode: "usage" as const }, billingNotices: [LEGACY_ENV_KEY_ROW_NOTICE], createdAt: at, updatedAt: at }
}
