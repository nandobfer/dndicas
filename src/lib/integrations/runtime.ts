import { after } from "next/server"
import { hostname } from "os"
import { configureIaServer } from "@nandobfer/integracoes/ia/server"
import { createIntegrationsServer, extendPersistence, IntegrationUpdateError, type IntegrationsLogger, type IntegrationsPersistence } from "@nandobfer/integracoes/server"
import { BASE_PATH } from "@/lib/base-path"
import { secretBox } from "@/lib/crypto/secretBox"
import { dbConnect } from "@/lib/db"
import { recordAudit, type AcaoAuditoriaTipo } from "@/lib/audit/record"
import { logger } from "@/lib/logger"
import { isPusherServerConfigured, pusher } from "@/lib/pusher/server"
import { publishAppEvent } from "@/lib/pusher/channels"
import { AI_CONSUMPTION_UPDATED_EVENT } from "@/lib/ai/consumption-events"
import { noteInserted } from "@/lib/ai/consumption-insert"
import { APP_SCHEDULER_TICK_HOOKS, APP_SERVER_ADAPTERS } from "@/features/integrations/registry/server"
import { integrationsRegistry } from "./catalog"
import { appIaServerHooks } from "./ia-hooks"
import type { IntegrationConfigMap } from "./config"
import { authorizeIntegrationRequest, integrationPermissions } from "./authorize"
import { legacyEnv } from "./legacy-env"
import { scopedPersistence } from '@/features/hocuspocus/server/persistence'
import { scopedService } from './scoped'
import { liveKitCron } from './livekit-cron'
import { validateEndpoints } from '@/features/livekit/server/config'
import { scheduleReview } from '@/features/livekit/server/events'
import { withLegacyEnvDecrypt, withLegacyEnvKeys } from "./legacy-ai-keys"

/**
 * Central de integrações (`@nandobfer/integracoes`, DND-79) no servidor do dndicas — criada UMA vez por processo, no
 * primeiro import (o `instrumentation.ts` e as fachadas de `src/lib/integrations/*` importam este módulo). Injeta os
 * serviços centrais do app: banco, cofre (`INTEGRATIONS_ENCRYPTION_KEY`), auditoria, Pino, Pusher, a autorização
 * pelo Perfix e as variáveis legadas do `.env` (com as derivadas do formato antigo do Pusher).
 */

const centralLogger: IntegrationsLogger = {
    info: (obj, msg) => logger.info(obj as object, msg),
    warn: (obj, msg) => logger.warn(obj as object, msg),
    error: (obj, msg) => logger.error(obj as object, msg),
    debug: (obj, msg) => logger.debug(obj as object, msg),
}

/** Persistência Mongoose da biblioteca (carregada sob demanda), uma vez por processo. */
let mongoosePersistence: Promise<IntegrationsPersistence> | null = null
const basePersistence = () => (mongoosePersistence ??= import("@nandobfer/integracoes/mongoose").then((module) => module.mongoosePersistence()))

const tablePersistence = scopedPersistence(basePersistence)
const scoped = scopedService(async () => tablePersistence, 'livekit', validateEndpoints, () => scheduleReview(), async (save) => {
    try {
        await (await import('@/features/livekit/server/recovery')).rotate(save)
    } catch {
        throw new IntegrationUpdateError('Aguarde o encerramento dos diagnósticos, das gravações e das chamadas antes de substituir as credenciais.')
    }
})
export const integrations = createIntegrationsServer<IntegrationConfigMap>({
    registry: integrationsRegistry,
    adapters: APP_SERVER_ADAPTERS,
    connect: async () => {
        await dbConnect()
    },
    // `GOOGLE_API_KEY` do `.env` legado continua valendo para o Gemini sem chaveiro salvo (lida em memória, nunca gravada).
    secretBox: withLegacyEnvDecrypt(secretBox),
    persistence: extendPersistence({ configs: { list: async () => withLegacyEnvKeys(await scoped.configs.list()) }, cronStates: liveKitCron(basePersistence) }, async()=>scoped),
    audit: (entry) => recordAudit({ userId: entry.userId, entidade: entry.entidade, entidadeId: entry.entidadeId, acao: entry.acao as AcaoAuditoriaTipo, antes: entry.antes, depois: entry.depois }),
    logger: centralLogger,
    realtime: {
        trigger: async (channel, event, data) => {
            await pusher.trigger(channel, event, data)
        },
        isConfigured: isPusherServerConfigured,
        // Eventos de tela da biblioteca (chaves, consumo, favoritos, provedores customizados, agentes): canal geral do app.
        publishAppEvent: (event, payload) => {
            if (event === AI_CONSUMPTION_UPDATED_EVENT) noteInserted()
            return publishAppEvent(event, payload as Record<string, unknown>)
        },
    },
    authorize: authorizeIntegrationRequest,
    permissions: integrationPermissions,
    basePath: BASE_PATH,
    port: process.env.PORT?.trim() || "4005",
    schedulerTickHooks: APP_SCHEDULER_TICK_HOOKS,
    afterResponse: (task) => after(task),
    systemActorId: "system",
    // Nos testes (Vitest), sem cache entre leituras.
    configCacheTtlMs: process.env.VITEST ? 0 : undefined,
    instanceId: `${hostname()}#${process.env.NODE_APP_INSTANCE ?? process.pid}`,
    env: legacyEnv(),
})

/** Ganchos do `/ia`: usos dos provedores customizados e o usuário final das gerações sem `endUser` (DND-80). */
configureIaServer(appIaServerHooks)

export type { IntegrationConfigMap }
