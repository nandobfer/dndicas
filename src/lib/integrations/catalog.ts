/**
 * Catálogo das integrações do DnDicas sobre a biblioteca `@nandobfer/integracoes` (DND-79).
 *
 * Vêm da biblioteca (campos, teste, rotas e telas): Autenticação, Perfix, Pusher, SMTP, Storage S3, Crons, API do app,
 * Provedores de IA e Agentes (com os provedores-filhos e as fontes de custo PTAX e models.dev), Engramind, Telemetria e Termos.
 * São do app: Tarefas Opex, Analytics (Umami) e Tradução. Os ids e as chaves dos campos são os de antes da DND-79
 * (mesmas coleções): só a "Autenticação Google" (`google_auth`) virou a "Autenticação" da biblioteca (`auth`), com a
 * ponte dos valores na migração `google-auth-to-auth`.
 *
 * Módulo PURO (sem dependência de servidor): a tela e o servidor usam o mesmo catálogo. Precedência dos valores: banco
 * → variável de ambiente legada (`env`, só nas integrações que viviam no `.env`) → padrão do código. Campos novos não
 * declaram `env`.
 *
 * Permissões (Perfix): `integrations.<id>.{view,edit,test,logs,explore}`, como antes. A IA inteira (os dois hubs, cada
 * provedor e as fontes de custo) usa as chaves `integrations.ai.*`.
 */

import { createIntegrationRegistry, extendDefinition, type IntegrationDefinition, type CronJobConfig as LibCronJobConfig, type FieldOption, type IntegrationPermissions } from "@nandobfer/integracoes"
import { authIntegration } from "@nandobfer/integracoes/auth"
import { cronsIntegration, HEALTH_CHECK_JOB } from "@nandobfer/integracoes/crons"
import { engramindIntegration } from "@nandobfer/integracoes/engramind"
import { aiCostIntegrations, aiIntegrations, configureIa } from "@nandobfer/integracoes/ia"
import { internalApiIntegration } from "@nandobfer/integracoes/internal-api"
import { perfixIntegration } from "@nandobfer/integracoes/perfix"
import { pusherIntegration } from "@nandobfer/integracoes/pusher"
import { smtpIntegration } from "@nandobfer/integracoes/smtp"
import { storageS3Integration } from "@nandobfer/integracoes/storage-s3"
import { telemetriaIntegration } from "@nandobfer/integracoes/telemetria/integration"
import { termosIntegration } from "@nandobfer/integracoes/termos"
import { PUBLIC_API_SPEC_PATH } from "@/lib/public-api/paths"
import { AI_CONSUMPTION_ORIGIN_LABELS } from "@/features/ai/origins"

// IA (pura, vale no servidor e no navegador): nome do app nos textos, rótulos das origens do consumo e a identidade
// do dndicas no `User-Agent` das chamadas ao OpenCode Go e ao Command Code.
configureIa({ appName: "DnDicas", originLabels: AI_CONSUMPTION_ORIGIN_LABELS, userAgent: { name: "dndicas", url: "https://github.com/nandobfer/dndicas" } })

export {
    EXPLORER_INTERNAL_BASE_URL,
    findMissingConditionalField,
    isCardManagedField,
    isPublicFieldVisible,
    SWAGGER_URL_DESCRIPTION,
    INTEGRATION_DEBUG_EVENT,
    INTEGRATION_STATUS_EVENT,
    integrationDebugChannel,
} from "@nandobfer/integracoes"
export type { ExplorerAdapterDef, FieldCondition, FieldOption, PublicFieldDef, PublicFieldKind, PublicFieldValue, SecretFieldDef, CronJobKind, CronJobScope } from "@nandobfer/integracoes"

export const INTEGRATION_IDS = [
    "livekit",
    "hocuspocus",
    "auth",
    "perfix",
    "opex",
    "pusher",
    "internal_api",
    "crons",
    "ai_providers",
    "ai",
    "ai_opencode",
    "ai_gemini",
    "ai_anthropic",
    "ai_openai",
    "ai_deepseek",
    "ai_opencode_go",
    "ai_command_code",
    "ai_jev",
    "ai_vercel_gateway",
    "fx_ptax",
    "models_dev",
    "smtp",
    "storage_s3",
    "analytics_umami",
    "telemetria",
    "translation",
    "engramind",
    "termos",
    "apps_externos",
] as const

export type IntegrationId = (typeof INTEGRATION_IDS)[number]

/** Provedores de IA, os dois hubs e as fontes de custo (módulo `/ia` da biblioteca). */
export const AI_INTEGRATION_IDS = [
    "ai_providers",
    "ai",
    "ai_opencode",
    "ai_gemini",
    "ai_anthropic",
    "ai_openai",
    "ai_deepseek",
    "ai_opencode_go",
    "ai_command_code",
    "ai_jev",
    "ai_vercel_gateway",
    "fx_ptax",
    "models_dev",
] as const satisfies readonly IntegrationId[]
export type AiIntegrationId = (typeof AI_INTEGRATION_IDS)[number]
export const isAiIntegrationId = (id: string): id is AiIntegrationId => (AI_INTEGRATION_IDS as readonly string[]).includes(id)

/** Ação de permissão de uma integração no Perfix. */
export const INTEGRATION_PERMISSION_ACTIONS = ["view", "edit", "test", "logs", "explore"] as const
export type IntegrationPermissionAction = (typeof INTEGRATION_PERMISSION_ACTIONS)[number]

/** Chaves do Perfix de uma integração (`integrations.<id>.<ação>`). */
export function integrationPermissionKeys(id: string): Required<IntegrationPermissions> {
    return {
        view: `integrations.${id}.view`,
        edit: `integrations.${id}.edit`,
        test: `integrations.${id}.test`,
        logs: `integrations.${id}.logs`,
        explore: `integrations.${id}.explore`,
    }
}

/** Os hubs, os provedores novos, os customizados e as fontes de custo usam as chaves da IA (`integrations.ai.*`). */
export const AI_PERMISSIONS = integrationPermissionKeys("ai")

/**
 * Provedores que já existiam antes da DND-79: mantêm as chaves próprias (`integrations.ai_<provedor>.*`), para uma
 * concessão restrita a um provedor continuar restrita a ele (sem ganhar os outros provedores nem os agentes).
 */
export const LEGACY_AI_PROVIDER_IDS = ["ai_opencode", "ai_opencode_go", "ai_gemini", "ai_anthropic", "ai_openai", "ai_deepseek", "ai_jev"] as const satisfies readonly AiIntegrationId[]
const isLegacyAiProviderId = (id: string) => (LEGACY_AI_PROVIDER_IDS as readonly string[]).includes(id)

/** Definição de uma integração do app: o contrato da biblioteca com o id e as chaves do Perfix tipados. */
export interface IntegrationDef extends Omit<IntegrationDefinition, "id" | "parent" | "permissions"> {
    readonly id: IntegrationId
    readonly parent?: IntegrationId
    readonly permissions: Required<IntegrationPermissions>
}

// ---------------------------------------------------------------------------
// Crons
// ---------------------------------------------------------------------------

export type CronJobConfig = LibCronJobConfig

export const HEALTH_CHECK_JOB_ID = HEALTH_CHECK_JOB.job.id
export const LIVEKIT_JOB = 'livekit-recovery'
/**
 * Limpeza do Agente Opex: arquivos do chat enviados e não usados numa mensagem em 24 h (S3 + metadados)
 * e sessões de visitantes expiradas (com mensagens, ações e arquivos).
 */
export const OPEX_FILES_CLEANUP_JOB_ID = "opex-files-cleanup"
/** Agente Maddox: retoma as exclusões pendentes das sessões do OpenCode das campanhas. */
export const MADDOX_SESSIONS_CLEANUP_JOB_ID = "maddox-opencode-sessions-cleanup"
/** Agente Maddox (DND-75): retoma as preparações de combate sem job vivo e encerra por tempo as travadas. */
export const MADDOX_COMBAT_PREP_RECOVERY_JOB_ID = "maddox-combat-prep-recovery"
export const MADDOX_PLAN_RECOVERY_JOB_ID = "maddox-plan-recovery"
/** Agente Maddox (DND-28): tarefas do mestre pelo terminal órfãs ou paradas — expira, libera o lease e reverte ao servidor. */
export const MADDOX_HARNESS_TASKS_RECOVERY_JOB_ID = "maddox-harness-tasks"
/** Materiais da campanha (DND-127): retoma as leituras paradas e limpa os envios abandonados. */
export const CAMPAIGN_MATERIALS_JOB_ID = "campaign-materials-recovery"
/** Estruturação das campanhas (DND-128): retoma as rodadas paradas e termina as aprovações interrompidas. */
export const CAMPAIGN_STRUCTURE_JOB_ID = "campaign-structure-recovery"
/** Preparação de capítulos (DND-129): retoma as que pararam no meio. */
export const CAMPAIGN_CHAPTERS_JOB_ID = "campaign-chapters-recovery"
/** Preparação de sessões (DND-130): retoma as que pararam no meio. */
export const CAMPAIGN_SESSIONS_JOB_ID = "campaign-sessions-recovery"
/** Elenco da sessão (DND-135): retoma as fichas e os retratos que pararam no meio. */
export const CAMPAIGN_CAST_JOB_ID = "campaign-cast-recovery"
/** Personagens preparados pela IA (DND-170): retoma os que pararam no meio. */
export const CAMPAIGN_PREGENS_JOB_ID = "campaign-pregens-recovery"
/** Distribuição do elenco nas cenas (DND-157): retoma as que pararam no meio. */
export const CAMPAIGN_DISTRIBUTION_JOB_ID = "campaign-distribution-recovery"
/** Preparação dos lugares das cenas (DND-136): retoma as que pararam no meio. */
export const CAMPAIGN_SCENE_PREP_JOB_ID = "campaign-scene-prep-recovery"
/** Etapas do Battlemaps (DND-158): retoma ou encerra as que perderam o processo. */
export const CAMPAIGN_BATTLEMAPS_JOB_ID = "campaign-battlemaps-recovery"
/** "Preparar tudo para jogar" (DND-138): retoma as rodadas que pararam no meio. */
export const CAMPAIGN_READY_JOB_ID = "campaign-ready-recovery"
/** "Preparar one-shot" parado por um reinício (DND-174). */
export const CAMPAIGN_ONE_SHOT_JOB_ID = "campaign-oneshot-recovery"
/** Divergências do plano (DND-133): retoma as análises que pararam no meio. */
export const CAMPAIGN_DIVERGENCES_JOB_ID = "campaign-divergences-recovery"
/** Tempo e relógios da história (DND-141): retoma as leituras que pararam no meio. */
export const CAMPAIGN_ARCS_JOB_ID = "campaign-arcs-recovery"
/** Coerência e simulação (DND-143): retoma as leituras que pararam no meio. */
export const CAMPAIGN_COHERENCE_JOB_ID = "campaign-coherence-recovery"
/** Sugestões do final da história (DND-173): retoma as que pararam no meio. */
export const CAMPAIGN_CONCLUSION_JOB_ID = "campaign-conclusion-recovery"
/** Ajustes da preparação futura (DND-134): retoma as rodadas que pararam no meio. */
export const CAMPAIGN_RECONCILE_JOB_ID = "campaign-reconcile-recovery"
/** Montagem do atlas pela IA (DND-155): retoma as que pararam e pede as que uma aprovação recente perdeu. */
export const CAMPAIGN_ATLAS_JOB_ID = "campaign-atlas-recovery"
/** Reconstrução do histórico (DND-145): retoma as leituras que pararam no meio. */
export const CAMPAIGN_HISTORY_JOB_ID = "campaign-history-recovery"
/** Biblioteca de aventuras (DND-146): retoma as cópias de preparação que pararam no meio e apaga o que sobrou das que não concluíram. */
export const CAMPAIGN_COPIES_JOB_ID = "campaign-copies-recovery"
/** Reconciliação das memórias das campanhas Maddox com o Engramind (DND-21). */
export const ENGRAMIND_CAMPAIGN_SYNC_JOB_ID = "engramind-campaign-memories-sync"

/** Rotinas internas do app, declaradas na integração Crons (a verificação de status vem da biblioteca). */
export const DEFAULT_CRON_JOBS: CronJobConfig[] = [
    {id: LIVEKIT_JOB, label:'Revalidar chamadas e finalizar diagnósticos LiveKit',kind:'internal',schedule:{type:'interval',minutes:1},enabled:true},
    HEALTH_CHECK_JOB.job,
    {
        id: OPEX_FILES_CLEANUP_JOB_ID,
        label: "Limpar arquivos pendentes e sessões de visitantes expiradas do Agente Opex",
        kind: "internal",
        schedule: { type: "interval", minutes: 60 },
        enabled: true,
    },
    {
        id: ENGRAMIND_CAMPAIGN_SYNC_JOB_ID,
        label: "Sincronizar as memórias das campanhas Maddox com o Engramind",
        kind: "internal",
        schedule: { type: "interval", minutes: 15 },
        enabled: true,
    },
    {
        id: MADDOX_SESSIONS_CLEANUP_JOB_ID,
        label: "Excluir as sessões do OpenCode pendentes do Agente Maddox",
        kind: "internal",
        schedule: { type: "interval", minutes: 60 },
        enabled: true,
    },
    {
        id: MADDOX_PLAN_RECOVERY_JOB_ID,
        label: "Retomar a preparação de aventuras do Maddox",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: MADDOX_COMBAT_PREP_RECOVERY_JOB_ID,
        label: "Retomar as preparações de combate presas do Agente Maddox",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: MADDOX_HARNESS_TASKS_RECOVERY_JOB_ID,
        label: "Recuperar as tarefas do mestre pelo terminal (campanhas Maddox pelo MCP)",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_MATERIALS_JOB_ID,
        label: "Retomar a leitura dos materiais das campanhas",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_STRUCTURE_JOB_ID,
        label: "Retomar a estruturação das campanhas",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_HISTORY_JOB_ID,
        label: "Retomar a reconstrução do histórico das campanhas",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_CHAPTERS_JOB_ID,
        label: "Retomar a preparação de capítulos das campanhas",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_SESSIONS_JOB_ID,
        label: "Retomar a preparação de sessões das campanhas",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_CAST_JOB_ID,
        label: "Retomar a preparação do elenco das sessões",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_PREGENS_JOB_ID,
        label: "Retomar a criação de personagens preparados",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_DISTRIBUTION_JOB_ID,
        label: "Retomar a distribuição do elenco nas cenas",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_SCENE_PREP_JOB_ID,
        label: "Retomar a preparação dos lugares das cenas",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_DIVERGENCES_JOB_ID,
        label: "Retomar a análise de divergências das campanhas",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_ARCS_JOB_ID,
        label: "Retomar a leitura do tempo e dos relógios das campanhas",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_COHERENCE_JOB_ID,
        label: "Retomar a leitura de coerência das campanhas",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_CONCLUSION_JOB_ID,
        label: "Retomar as sugestões do final das campanhas",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_RECONCILE_JOB_ID,
        label: "Retomar os ajustes da preparação das campanhas",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_BATTLEMAPS_JOB_ID,
        label: "Retomar os battlemaps interrompidos das campanhas",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_READY_JOB_ID,
        label: "Retomar a preparação das sessões para jogar",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_ONE_SHOT_JOB_ID,
        label: "Retomar a preparação das one-shots",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_COPIES_JOB_ID,
        label: "Retomar as cópias de preparação da biblioteca de aventuras",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
    {
        id: CAMPAIGN_ATLAS_JOB_ID,
        label: "Retomar a montagem do atlas das campanhas",
        kind: "internal",
        schedule: { type: "interval", minutes: 1 },
        enabled: true,
    },
]

/** Rotinas atreladas a uma integração ativável: somem de Crons com ela desativada. */
const JOB_INTEGRATION: Readonly<Record<string, IntegrationId>> = { [ENGRAMIND_CAMPAIGN_SYNC_JOB_ID]: "engramind" }

// ---------------------------------------------------------------------------
// Pusher, analytics e tradução
// ---------------------------------------------------------------------------

/** `cluster`: Pusher na nuvem. `host`: servidor próprio compatível (ex.: Soketi) por URL. */
export type PusherMode = "cluster" | "host"

export const PUSHER_MODE_OPTIONS = [
    { value: "cluster", label: "Cluster Pusher" },
    { value: "host", label: "Host próprio" },
] as const satisfies readonly FieldOption[]

export const UMAMI_DEFAULT_SCRIPT_URL = "https://analytics.nandoburgos.dev/script.js"
export const UMAMI_DEFAULT_WEBSITE_ID = "6914445b-f309-4d5a-85b3-ef9c5fc30866"

export const TRANSLATION_PROVIDER_OPTIONS = [
    { value: "ai", label: "IA (agente Importador 5etools)" },
    { value: "google", label: "Google Cloud Translation" },
    { value: "libretranslate", label: "LibreTranslate" },
] as const satisfies readonly FieldOption[]

/** Tokens dos agentes do dndicas no Engramind, gravados só pela configuração automática. */
export const ENGRAMIND_AGENT_TOKEN_FIELDS = [
    { key: "agentTokenOpex", label: "Token do agente dndicas/opex" },
    { key: "agentTokenImageGenerator", label: "Token do agente dndicas/image-generator" },
    { key: "agentTokenEntityUnderstanding", label: "Token do agente dndicas/entity-understanding" },
    { key: "agentTokenEntityImport", label: "Token do agente dndicas/entity-import" },
    { key: "agentTokenMaddox", label: "Token do agente dndicas/maddox" },
    { key: "agentTokenPersonagemOpex", label: "Token do agente dndicas/personagem-opex" },
    { key: "agentTokenNpcOpex", label: "Token do agente dndicas/npc-opex" },
] as const

// ---------------------------------------------------------------------------
// O catálogo
// ---------------------------------------------------------------------------

/** Definições do módulo `/ia` (os dois hubs, os provedores fixos e as fontes de custo), por id. */
const AI_DEFINITIONS: ReadonlyMap<string, IntegrationDefinition> = (() => {
    const { providersHub, agentsHub, providers } = aiIntegrations({
        providersPermissions: AI_PERMISSIONS,
        agentsHub: {
            name: "Agentes",
            description: "Agentes do dndicas que usam IA (Gerador de imagens, Entender com IA, Importador 5etools, Agente Opex, Agente Maddox e Redator de termos)",
            permissions: AI_PERMISSIONS,
        },
    })
    // A aba "Provedores" de `/integracoes/ia` (antes da DND-79) leva aos provedores.
    const hub: IntegrationDefinition = { ...providersHub, legacyPaths: [...(providersHub.legacyPaths ?? []), "ia/provedores"] }
    const cost = aiCostIntegrations().map((def) => ({ ...def, permissions: AI_PERMISSIONS }))
    return new Map([hub, agentsHub, ...providers, ...cost].map((def) => [def.id, def]))
})()

const TELEMETRY_BASE = telemetriaIntegration({ description: "Medição de uso, falhas e tempo das operações do app, lida pelo Prognóstico do Opex", streamsDebugOverPusher: false })
/** DND-108: o dndicas só coleta. Quem lê o Prometheus e o Umami é o Opex, então os endereços e as credenciais deles ficam de fora. */
const TELEMETRY_DEFINITION: IntegrationDefinition = {
    ...TELEMETRY_BASE,
    publicFields: [
        ...TELEMETRY_BASE.publicFields.filter((field) => ["productionEnabled", "previewEnabled", "developmentEnabled", "samplePercent"].includes(field.key)),
        {
            key: "productionDetailEnabled",
            kind: "boolean",
            label: "Enviar diagnóstico detalhado da mesa em produção",
            description:
                "Envia ao Opex quanto tempo cada etapa da mesa leva, por motor, para o Prognóstico comparar Clássico e Rust. São só somas por minuto: nada identifica pessoas, campanhas ou o que está na cena. Depende de Coletar em produção, da amostragem e do destino configurado no servidor.",
            defaultValue: false,
        },
    ],
    secretFields: [],
}

const APP_DEFINITIONS: readonly IntegrationDefinition[] = [
    {
        id:'livekit', name:'LiveKit', description:'Voz e vídeo no lobby de campanhas humanas', streamsDebugOverPusher:false,
        publicFields:[
            {key:'internalUrl',kind:'url',label:'URL interna',required:true,description:'http://livekit:7880 ou, em desenvolvimento, http://127.0.0.1:3012'},
            {key:'publicUrl',kind:'text',label:'URL WebSocket pública',required:true,description:'wss://livekit.nandoburgos.dev'},
            {key:'namespace',kind:'text',label:'Namespace',required:true,description:'dndicas em produção; dndicaspreview nas prévias e no desenvolvimento.'},
            {key:'recordingRetentionDays',kind:'number',label:'Retenção do áudio das sessões',unit:'dias',min:1,max:365,defaultValue:30,description:'Aplicada às próximas sessões encerradas.'},
        ],
        secretFields:[{key:'apiKey',label:'API Key',required:true,description:'Identificador correspondente ao namespace.'},{key:'apiSecret',label:'API Secret',required:true,description:'Segredo de assinatura do ambiente.'}],
    },
    {
        id: "hocuspocus", name: "Hocuspocus", description: "Presença, desenhos e movimentos na mesa de campanhas humanas",
        streamsDebugOverPusher:false,
        publicFields: [
            {key:"internalUrl",label:"URL interna do serviço",kind:"url",required:true,description:"Ex.: http://hocuspocus:1234"},
            {key:"publicUrl",label:"URL WebSocket pública",kind:"text",required:true,description:"Endereço WSS público terminado em /ws."},
            {key:"namespace",label:"Namespace da aplicação",kind:"text",required:true,description:"dndicas em produção ou dndicaspreview nas prévias e no desenvolvimento."},
        ],
        secretFields:[{key:"serverKey",label:"Chave do servidor",required:true,description:"Chave privada deste ambiente. Substitua para rotacionar."}],
    },
    authIntegration({
        // "Autenticação Google" (`google_auth`) até a DND-79: os links antigos levam à Autenticação.
        legacyPaths: ["google_auth"],
    }),
    perfixIntegration({ description: "Perfis, permissões e perfil padrão dos novos usuários" }),
    {
        id: "opex",
        name: "Tarefas Opex",
        description: "Cria o acesso do usuário e mostra o dashboard da central de feedback no Opex",
        streamsDebugOverPusher: true,
        publicFields: [
            { key: "baseUrl", label: "URL pública do Opex", kind: "url", required: true, description: "Inclua o subcaminho público, quando houver." },
            { key: "internalUrl", label: "URL interna do Opex", kind: "url", description: "Opcional. Endereço acessível pelo servidor; vazio usa a URL pública." },
        ],
        secretFields: [{ key: "clientToken", label: "Token do cliente", required: true, description: "Token cli_… do cliente no Opex. Nunca use um token de usuário." }],
    },
    pusherIntegration({
        description: "Eventos em tempo real para as telas do app",
        publicFields: [
            {
                key: "mode",
                label: "Conexão",
                description: "Cluster do Pusher na nuvem ou servidor próprio compatível (ex.: Soketi)",
                kind: "segmented",
                options: PUSHER_MODE_OPTIONS,
                env: ["PUSHER_MODE"],
                defaultValue: "cluster",
                required: true,
            },
            { key: "appId", label: "App ID", kind: "text", env: ["PUSHER_APP_ID"], required: true },
            { key: "key", label: "Key", kind: "text", env: ["PUSHER_APP_KEY", "PUSHER_KEY"], required: true },
            { key: "cluster", label: "Cluster", kind: "text", env: ["PUSHER_CLUSTER"], defaultValue: "sa1", required: true, visibleWhen: { field: "mode", equals: "cluster" } },
            {
                key: "url",
                label: "URL do servidor",
                description: "Usada pelo servidor do app para publicar eventos",
                kind: "url",
                env: ["PUSHER_URL"],
                placeholder: "http://soketi:6001",
                required: true,
                urlOriginOnly: true,
                visibleWhen: { field: "mode", equals: "host" },
            },
            { key: "clientKey", label: "Key pública do cliente", description: "Vazio usa a mesma Key do servidor", kind: "text", env: ["PUSHER_PUBLIC_APP_KEY", "NEXT_PUBLIC_PUSHER_APP_KEY", "NEXT_PUBLIC_PUSHER_KEY"] },
            {
                key: "clientCluster",
                label: "Cluster público do cliente",
                description: "Vazio usa o mesmo cluster do servidor",
                kind: "text",
                env: ["PUSHER_PUBLIC_CLUSTER", "NEXT_PUBLIC_PUSHER_CLUSTER"],
                visibleWhen: { field: "mode", equals: "cluster" },
            },
            {
                key: "clientUrl",
                label: "URL pública do cliente",
                description:
                    "Usada pelo navegador; vazio usa a URL do servidor. Vários endereços separados por vírgula (ex.: IP e domínio): vale o de mesmo host da página. Aceita caminho de proxy",
                kind: "url",
                env: ["NEXT_PUBLIC_PUSHER_URL"],
                placeholder: "ws://192.168.0.64:6001, wss://dominio.com.br/prefixo/soketi",
                pusherClientUrls: true,
                visibleWhen: { field: "mode", equals: "host" },
            },
        ],
        secretFields: [{ key: "secret", label: "Secret", env: ["PUSHER_APP_SECRET", "PUSHER_SECRET"], required: true }],
    }),
    internalApiIntegration({
        specPath: PUBLIC_API_SPEC_PATH,
        name: "API dndicas",
        description: "Documentação OpenAPI da API do app e servidor MCP do DnDicas",
        explorer: { baseUrlField: "internal", authLabel: "Sem credencial: as chamadas usam o acesso de visitante" },
    }),
    cronsIntegration({
        internalBaseUrlPlaceholder: "http://127.0.0.1:4005",
        cronSecretDescription: "Bearer exigido pelas rotas /api/routines/*",
        jobs: DEFAULT_CRON_JOBS.map((job) => ({ job, ...(JOB_INTEGRATION[job.id] ? { capabilities: { integration: JOB_INTEGRATION[job.id] } } : {}) })),
    }),
    ...AI_DEFINITIONS.values(),
    smtpIntegration({
        fromPlaceholder: "DnDicas <nao-responda@exemplo.com>",
        publicFields: [
            { key: "host", label: "Host", kind: "text", env: ["SMTP_HOST"], required: true },
            { key: "port", label: "Porta", kind: "number", env: ["SMTP_PORT"], defaultValue: 587, min: 1, max: 65535, required: true },
            { key: "user", label: "Usuário", kind: "text", env: ["SMTP_USER"] },
            { key: "from", label: "Remetente", kind: "text", env: ["SMTP_FROM"], placeholder: "DnDicas <nao-responda@exemplo.com>" },
        ],
        secretFields: [{ key: "password", label: "Senha", env: ["SMTP_PASS"] }],
    }),
    storageS3Integration({
        publicFields: [
            { key: "endpoint", label: "Endpoint", kind: "url", env: ["S3_ENDPOINT"], required: true },
            {
                key: "publicEndpoint",
                label: "Endpoint público (navegador)",
                kind: "url",
                placeholder: "http://localhost:9000",
                description:
                    "Endereço do storage visto pelo navegador, usado nas URLs assinadas de upload e mídia. Preencha quando o Endpoint for um nome interno (ex.: container Docker). Vazio = usa o Endpoint.",
            },
            { key: "region", label: "Região", kind: "text", env: ["S3_REGION"], defaultValue: "us-east-1", required: true },
            { key: "bucket", label: "Bucket", kind: "text", env: ["S3_BUCKET"], defaultValue: "default", required: true },
            { key: "signedUrlExpiresSeconds", label: "Expiração da URL assinada", kind: "number", unit: "s", defaultValue: 3600, min: 60, max: 604_800 },
        ],
        secretFields: [
            { key: "accessKey", label: "Access key", env: ["S3_ACCESS_KEY"], required: true },
            { key: "secretKey", label: "Secret key", env: ["S3_SECRET_KEY"], required: true },
        ],
    }),
    {
        id: "analytics_umami",
        name: "Analytics (Umami)",
        description: "Script de métricas de acesso carregado em todas as páginas",
        streamsDebugOverPusher: true,
        publicFields: [
            { key: "active", label: "Integração ativa", description: "Desativada, o script do Umami não é carregado", kind: "boolean", defaultValue: true },
            { key: "scriptUrl", label: "URL do script", kind: "url", defaultValue: UMAMI_DEFAULT_SCRIPT_URL, placeholder: UMAMI_DEFAULT_SCRIPT_URL, required: true },
            { key: "websiteId", label: "Website ID", kind: "text", defaultValue: UMAMI_DEFAULT_WEBSITE_ID, required: true },
        ],
        secretFields: [],
    },
    TELEMETRY_DEFINITION,
    {
        id: "translation",
        name: "Tradução",
        description: "Tradutores usados pela importação do 5etools e pelos scripts de seed",
        streamsDebugOverPusher: true,
        publicFields: [
            {
                key: "provider",
                label: "Tradutor padrão",
                description: "Usado pelos scripts de seed quando nenhum tradutor é informado na linha de comando",
                kind: "select",
                options: TRANSLATION_PROVIDER_OPTIONS,
                defaultValue: "ai",
                required: true,
            },
            {
                key: "libretranslateUrl",
                label: "URL do LibreTranslate",
                description: "Vazio usa o servidor local iniciado pelos scripts (http://127.0.0.1 na porta abaixo)",
                kind: "url",
                env: ["LIBRETRANSLATE_URL"],
                placeholder: "http://127.0.0.1:5000",
            },
            { key: "libretranslatePort", label: "Porta do LibreTranslate local", kind: "number", env: ["LIBRETRANSLATE_PORT"], defaultValue: 5000, min: 1, max: 65535 },
        ],
        secretFields: [
            { key: "googleApiKey", label: "API key do Google Cloud Translation", env: ["GOOGLE_CLOUD_TRANSLATION_API_KEY"] },
            { key: "libretranslateApiKey", label: "API key do LibreTranslate", env: ["LIBRETRANSLATE_API_KEY"] },
        ],
    },
    engramindIntegration({
        description: "Rede de memórias dos agentes (Agente Opex, geradores e Maddox)",
        agentTokens: ENGRAMIND_AGENT_TOKEN_FIELDS,
        fieldTexts: {
            baseUrl: { label: "URL base do Engramind", description: "Endereço que o servidor do dndicas alcança (sem /v1)." },
            publicAppUrl: { label: "URL pública do dndicas", description: "Origem pública usada no webhook (<URL>/api/engramind/webhook). Vazio usa NEXT_PUBLIC_APP_URL." },
            appToken: { description: "Token de app (kind: app) do app dndicas, emitido no Opex. Nunca use um token admin ou de agente." },
            webhookSecret: { description: "Gerado pela configuração automática." },
        },
    }),
    termosIntegration(),
    {
        // DND-82: apps autorizados a usar o login com o Dungeons & Dicas. O cadastro fica em `external_apps`, com o
        // editor próprio (`src/features/external-apps`); a integração não tem campos.
        id: "apps_externos",
        name: "Apps externos",
        description: "Apps autorizados a usar o login com o Dungeons & Dicas",
        streamsDebugOverPusher: false,
        publicFields: [],
        secretFields: [],
    },
]

/** Chaves do Perfix: as próprias (`integrations.<id>.*`), exceto na área de IA nova (hubs, provedores novos, custos), que usa as da IA. */
function withPermissions(def: IntegrationDefinition): IntegrationDef {
    const permissions = isAiIntegrationId(def.id) && !isLegacyAiProviderId(def.id) ? AI_PERMISSIONS : integrationPermissionKeys(def.id)
    return extendDefinition(def, { permissions }) as unknown as IntegrationDef
}

export const INTEGRATIONS: readonly IntegrationDef[] = APP_DEFINITIONS.map(withPermissions)

export const INTEGRATIONS_BASE_PATH = "/integracoes"

/** Registro da central (lista, rotas, autorização dos canais e agendador). */
export const integrationsRegistry = createIntegrationRegistry({ integrations: INTEGRATIONS as unknown as readonly IntegrationDefinition[], basePath: INTEGRATIONS_BASE_PATH })

const BY_ID = new Map<string, IntegrationDef>(INTEGRATIONS.map((def) => [def.id, def]))

export function isIntegrationId(value: string): value is IntegrationId {
    return BY_ID.has(value)
}

export function getIntegrationDef(id: IntegrationId): IntegrationDef
export function getIntegrationDef(id: string): IntegrationDef | undefined
export function getIntegrationDef(id: string): IntegrationDef | undefined {
    return BY_ID.get(id)
}

/** Integrações com chaves próprias no Perfix (os provedores antigos inclusos; os novos, os customizados e as fontes de custo usam as da IA). */
export const PERMISSION_INTEGRATIONS: readonly IntegrationDef[] = INTEGRATIONS.filter((def) => def.permissions.view === `integrations.${def.id}.view`)

/** Caminho da página da integração (`/integracoes/<caminho próprio ou id>`). */
export function integrationPath(id: IntegrationId): string {
    return integrationsRegistry.path(id)
}
