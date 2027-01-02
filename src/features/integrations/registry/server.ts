import { defineIntegrationServer, type IntegrationServerAdapter, type InternalJobRunner } from "@nandobfer/integracoes/server"
import { authServer } from "@nandobfer/integracoes/auth/server"
import { cronsServer } from "@nandobfer/integracoes/crons/server"
import { aiCostServerAdapters, aiServerAdapters } from "@nandobfer/integracoes/ia/server"
import { internalApiServer } from "@nandobfer/integracoes/internal-api/server"
import { perfixServer } from "@nandobfer/integracoes/perfix/server"
import { pusherServer } from "@nandobfer/integracoes/pusher/server"
import { smtpServer } from "@nandobfer/integracoes/smtp/server"
import { storageS3Server } from "@nandobfer/integracoes/storage-s3/server"
import { termosAiSettingsRoutes, termosServer } from "@nandobfer/integracoes/termos/server"
import {
    CAMPAIGN_ATLAS_JOB_ID,
    CAMPAIGN_MATERIALS_JOB_ID,
    CAMPAIGN_CHAPTERS_JOB_ID,
    CAMPAIGN_CAST_JOB_ID, CAMPAIGN_PREGENS_JOB_ID, CAMPAIGN_DISTRIBUTION_JOB_ID, CAMPAIGN_SESSIONS_JOB_ID,
    CAMPAIGN_ARCS_JOB_ID,
    CAMPAIGN_COHERENCE_JOB_ID,
    CAMPAIGN_CONCLUSION_JOB_ID,
    CAMPAIGN_DIVERGENCES_JOB_ID,
    CAMPAIGN_RECONCILE_JOB_ID,
    CAMPAIGN_SCENE_PREP_JOB_ID,
    CAMPAIGN_BATTLEMAPS_JOB_ID,
    CAMPAIGN_READY_JOB_ID,
    CAMPAIGN_ONE_SHOT_JOB_ID,
    CAMPAIGN_COPIES_JOB_ID,
    CAMPAIGN_STRUCTURE_JOB_ID,
    CAMPAIGN_HISTORY_JOB_ID,
    ENGRAMIND_CAMPAIGN_SYNC_JOB_ID,
    INTEGRATION_IDS,
    LIVEKIT_JOB,
    MADDOX_COMBAT_PREP_RECOVERY_JOB_ID,
    MADDOX_PLAN_RECOVERY_JOB_ID,
    MADDOX_HARNESS_TASKS_RECOVERY_JOB_ID,
    MADDOX_SESSIONS_CLEANUP_JOB_ID,
    OPEX_FILES_CLEANUP_JOB_ID,
    isAiIntegrationId,
    type IntegrationId,
} from "@/lib/integrations/catalog"
import { authEmailsOptions, inviteModuleOptions, signupEmailModuleOptions } from "@/features/auth/server/account-emails-module"
import { passwordResetModuleOptions } from "@/features/auth/server/password-reset-module"
import { TERMOS_MODULE_OPTIONS } from "@/features/legal/server/module"
import { PERFIX_MODULE_OPTIONS } from "@/features/perfix/server/module"
import { APP_ROUTES } from "./routes"
import { APP_TESTERS } from "../testers/app-testers"

/**
 * Partes de servidor das integrações do DnDicas sobre a central `@nandobfer/integracoes` (DND-79): os módulos da
 * biblioteca com as injeções do app, os testes de conexão das integrações próprias, as rotas próprias (nos caminhos de
 * sempre) e os executores das rotinas internas, declaradas na integração Crons.
 */

/** Rotinas internas do app (a verificação de status das integrações vem da biblioteca). */
const APP_JOBS: Readonly<Record<string, InternalJobRunner>> = {
    [LIVEKIT_JOB]: async () => (await import('@/features/livekit/server/recovery')).recover(),
    [OPEX_FILES_CLEANUP_JOB_ID]: async () => {
        const [{ cleanupPendingOpexFiles }, { purgeExpiredAnonymousSessions }] = await Promise.all([import("@/features/opex-agent/server/files"), import("@/features/opex-agent/server/sessions")])
        const files = await cleanupPendingOpexFiles()
        const sessions = await purgeExpiredAnonymousSessions()
        return sessions ? `${files} · ${sessions} sessão(ões) de visitantes expiradas removidas` : files
    },
    [MADDOX_SESSIONS_CLEANUP_JOB_ID]: async () => (await import("@/features/maddox/server/opencode-sessions")).processPendingMaddoxSessionDeletions(),
    [MADDOX_COMBAT_PREP_RECOVERY_JOB_ID]: async () => (await import("@/features/maddox/server/combat-prep-recovery")).runCombatPrepRecovery(),
    [MADDOX_PLAN_RECOVERY_JOB_ID]: async () => (await import("@/features/maddox/server/plan/service")).recoverPlans(),
    [MADDOX_HARNESS_TASKS_RECOVERY_JOB_ID]: async () => (await import("@/features/maddox/server/harness-recovery")).runHarnessTaskRecovery(),
    [CAMPAIGN_MATERIALS_JOB_ID]: async () => {
        const { removed, resumed } = await (await import("@/features/campaigns/server/materials/recovery")).recoverMaterials()
        return `${resumed} leitura(s) retomada(s) · ${removed} envio(s) removido(s)`
    },
    [CAMPAIGN_STRUCTURE_JOB_ID]: async () => {
        const { linked, resumed } = await (await import("@/features/campaigns/server/structure/recovery")).recoverStructures()
        return `${resumed} estruturação(ões) retomada(s) · ${linked} ficha(s) ligada(s)`
    },
    [CAMPAIGN_HISTORY_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/history/recovery")).recoverHistories()} reconstrução(ões) de histórico retomada(s)`,
    [CAMPAIGN_CHAPTERS_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/chapters/recovery")).recoverChapters()} preparação(ões) de capítulo retomada(s)`,
    [CAMPAIGN_CAST_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/cast/recovery")).recoverCast()} participante(s) do elenco retomado(s)`,
    [CAMPAIGN_PREGENS_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/pregen-drafts/recovery")).recoverPregenDrafts()} criação(ões) de personagem retomada(s)`,
    [CAMPAIGN_DISTRIBUTION_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/cast/distribution/recovery")).recoverDistributions()} distribuição(ões) do elenco retomada(s)`,
    [CAMPAIGN_SESSIONS_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/session-prep/recovery")).recoverPreps()} preparação(ões) de sessão retomada(s)`,
    [CAMPAIGN_BATTLEMAPS_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/battlemaps/recovery")).recoverBattlemaps()} etapa(s) de battlemap retomada(s) ou encerrada(s)`,
    [CAMPAIGN_COPIES_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/adventures/recovery")).recoverCopies()} cópia(s) de preparação retomada(s)`,
    [CAMPAIGN_READY_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/ready/recovery")).recoverReady()} preparação(ões) para jogar retomada(s)`,
    [CAMPAIGN_ONE_SHOT_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/oneshot/recovery")).recoverOneShots()} preparação(ões) de one-shot retomada(s)`,
    [CAMPAIGN_DIVERGENCES_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/divergence/recovery")).recoverDivergences()} análise(s) de divergências retomada(s)`,
    [CAMPAIGN_ARCS_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/arcs/recovery")).recoverArcs()} leitura(s) do tempo e dos relógios retomada(s)`,
    [CAMPAIGN_COHERENCE_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/coherence/recovery")).recoverCoherence()} leitura(s) de coerência retomada(s)`,
    [CAMPAIGN_CONCLUSION_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/conclusion/recovery")).recoverConclusions()} leva(s) de sugestões do final retomada(s)`,
    [CAMPAIGN_RECONCILE_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/reconcile/recovery")).recoverReconcile()} rodada(s) de ajustes da preparação retomada(s)`,
    [CAMPAIGN_ATLAS_JOB_ID]: async () => `${await (await import("@/features/campaigns/server/atlas/assembly/recovery")).recoverAssemblies()} montagem(ns) de atlas retomada(s)`,
    [CAMPAIGN_SCENE_PREP_JOB_ID]: async () => {
        const { cleanPlaces, recoverPlaces } = await import("@/features/campaigns/server/scene-prep/recovery")
        const resumed = await recoverPlaces()
        const { failed, removed, waiting, unconfirmed, uncounted, stopped } = await cleanPlaces()
        return `${resumed} preparação(ões) de lugar retomada(s) · ${removed} envio(s) abandonado(s) removido(s)${failed ? ` · ${failed} exclusão(ões) não concluída(s): a rotina tentará de novo; se repetir, confira o armazenamento` : ""}${unconfirmed ? ` · ${unconfirmed} exclusão(ões) sem confirmação: a rotina tentará de novo o que ainda existir` : ""}${waiting ? ` · ${waiting} aguardando a próxima passada` : ""}${uncounted ? " · não foi possível contar o que ainda aguarda; a rotina confere de novo na próxima passada" : ""}${stopped ? " · parte da limpeza não começou por falha no banco; a rotina tentará de novo" : ""}`
    },
    [ENGRAMIND_CAMPAIGN_SYNC_JOB_ID]: async () => (await import("@/features/engramind/server/campaign-sync")).syncCampaignMemories("system:cron"),
}

/**
 * Jobs do Agente Opex (prompts agendados pelos usuários) vencidos, a cada tick de minuto do agendador. Com o agendador
 * desligado eles continuam rodando (`src/lib/integrations/scheduler.ts`): o interruptor pausa as rotinas de
 * manutenção, não os lembretes dos usuários.
 */
export async function runDueOpexJobsTick(now: Date): Promise<void> {
    const { runDueOpexJobs } = await import("@/features/opex-agent/server/jobs")
    await runDueOpexJobs(now)
}

export const APP_SCHEDULER_TICK_HOOKS = [{ failureMessage: "[scheduler] Falha nos jobs do Agente Opex", run: runDueOpexJobsTick }] as const

/** IA: "Provedores de IA", "Agentes" (o teste vem dos agentes do dndicas) e cada provedor fixo. */
const AI_ADAPTERS: ReadonlyMap<string, IntegrationServerAdapter> = new Map(
    // O hub "Agentes" carrega as rotas da configuração do Redator de termos (`termos-agentes/redator`), da aba dele.
    [...aiServerAdapters({ hub: { routes: termosAiSettingsRoutes() }, providers: { ai_gemini: { routes: APP_ROUTES.ai_gemini ?? [] } }, agentsTester: async (context) => (await import("@/features/ai/server/agents-hub")).testAgentsHub(context) }), ...aiCostServerAdapters()].flatMap((adapter) =>
        adapter.id ? [[adapter.id, adapter] as const] : [],
    ),
)

/** Provedores customizados (`ai_custom_<slug>`): adaptador por tipo, sem id fixo. */
const KIND_ADAPTERS: readonly IntegrationServerAdapter[] = aiServerAdapters().filter((adapter) => !adapter.id)

function adapterFor(id: IntegrationId): IntegrationServerAdapter {
    const routes = APP_ROUTES[id] ?? []
    if (isAiIntegrationId(id)) return AI_ADAPTERS.get(id) ?? defineIntegrationServer({ id })
    switch (id) {
        case "auth":
            // Recuperação de senha, convite e confirmação de cadastro: a conta é o usuário do dndicas. Sem a URL pública
            // (produção sem NEXT_PUBLIC_APP_URL), os três ficam indisponíveis.
            return authServer({
                passwordReset: passwordResetModuleOptions() ?? undefined,
                invite: inviteModuleOptions() ?? undefined,
                signupEmail: signupEmailModuleOptions() ?? undefined,
                emails: authEmailsOptions(),
                routes,
            })
        case "perfix":
            return perfixServer({ ...PERFIX_MODULE_OPTIONS, routes })
        case "engramind":
            // Definição (campos e chaves) da biblioteca; configuração automática, pendências, webhook, migração e
            // visualização seguem no app (`src/features/engramind`, rotas `/api/engramind/*`), como antes.
            return defineIntegrationServer({ id, tester: async (context) => (await import("@/features/engramind/server/tester")).testEngramind(context), routes })
        case "termos":
            return termosServer({ ...TERMOS_MODULE_OPTIONS, routes })
        case "pusher":
            return pusherServer({ routes })
        case "smtp":
            return smtpServer({ routes })
        case "storage_s3":
            return storageS3Server({ routes })
        case "internal_api":
            return internalApiServer({ tester: APP_TESTERS.internal_api, routes })
        case "crons":
            return cronsServer({ routesLabel: "/api/routines/*", jobs: APP_JOBS, routes })
        default:
            return defineIntegrationServer({ id, tester: APP_TESTERS[id], routes })
    }
}

export const APP_SERVER_ADAPTERS: readonly IntegrationServerAdapter[] = [...INTEGRATION_IDS.map(adapterFor), ...KIND_ADAPTERS]
