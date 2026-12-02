import { debugFetch as libDebugFetch, hasRuntime, integrationDebug as libIntegrationDebug, type IntegrationDebugger } from "@nandobfer/integracoes/server"
import { logger } from "@/lib/logger"

/**
 * Debug das integrações: o da central `@nandobfer/integracoes` (DND-79), sempre ativo — console, `integration_logs`
 * com TTL de 48 h e o canal privado da integração. Fora do processo do app (scripts, testes sem a central), cai no Pino.
 */

export { chunkForPusher, drainIntegrationDebug, type IntegrationDebugger } from "@nandobfer/integracoes/server"

/** Debugger sem a central: as linhas vão só para o log do servidor. */
function loggerDebugger(id: string): IntegrationDebugger {
    const log = (message: string, data?: unknown) => logger.debug({ integrationId: id, data }, `[${id}] ${message}`)
    return {
        info: log,
        step: log,
        request: log,
        response: log,
        success: log,
        warn: (message, data) => logger.warn({ integrationId: id, data }, `[${id}] ${message}`),
        error: (message, error, data) => logger.error({ integrationId: id, err: error, data }, `[${id}] ${message}`),
    }
}

export function integrationDebug(id: string): IntegrationDebugger {
    // A central pode ser criada depois do módulo que pede o debugger: decide a cada linha.
    const pick = () => (hasRuntime() ? libIntegrationDebug(id) : loggerDebugger(id))
    return {
        info: (message, data) => pick().info(message, data),
        step: (message, data) => pick().step(message, data),
        request: (message, data) => pick().request(message, data),
        response: (message, data) => pick().response(message, data),
        success: (message, data) => pick().success(message, data),
        warn: (message, data) => pick().warn(message, data),
        error: (message, error, data) => pick().error(message, error, data),
    }
}

/** `fetch` instrumentado: loga requisição (método, URL, cabeçalhos mascarados) e resposta (status, duração). */
export const debugFetch: typeof libDebugFetch = (dbg, label, url, init, logged) => libDebugFetch(dbg, label, url, init, logged)
