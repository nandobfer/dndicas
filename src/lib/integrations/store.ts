import type { StoredIntegration } from "@nandobfer/integracoes/server"

/**
 * Leitura crua das configurações gravadas (`integration_configs`) — SOMENTE servidor. Fachada sobre a central
 * `@nandobfer/integracoes` (DND-79), que guarda o cache de 30 s por processo; a primeira chamada liga a central.
 */

export { INTEGRATION_CACHE_TTL_MS, invalidateStoredIntegrations, type StoredApiKey, type StoredIntegration } from "@nandobfer/integracoes/server"

async function lib() {
    await import("./runtime")
    return import("@nandobfer/integracoes/server")
}

/** Todas as configurações gravadas, por id (com o cache da central). */
export async function loadStoredIntegrations(): Promise<Map<string, StoredIntegration>> {
    return (await lib()).loadStoredIntegrations()
}

export async function loadStoredIntegration(id: string): Promise<StoredIntegration | null> {
    return (await lib()).loadStoredIntegration(id)
}
