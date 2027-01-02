import { describe, expect, it } from "vitest"
import { isIntegrationTestable } from "@nandobfer/integracoes/server"
import {
    AI_INTEGRATION_IDS,
    AI_PERMISSIONS,
    CAMPAIGN_CAST_JOB_ID,
    CAMPAIGN_PREGENS_JOB_ID,
    CAMPAIGN_DISTRIBUTION_JOB_ID,
    CAMPAIGN_CHAPTERS_JOB_ID,
    CAMPAIGN_ARCS_JOB_ID,
    CAMPAIGN_DIVERGENCES_JOB_ID,
    CAMPAIGN_COHERENCE_JOB_ID,
    CAMPAIGN_CONCLUSION_JOB_ID,
    CAMPAIGN_RECONCILE_JOB_ID,
    CAMPAIGN_SESSIONS_JOB_ID,
    CAMPAIGN_SCENE_PREP_JOB_ID,
    CAMPAIGN_BATTLEMAPS_JOB_ID,
    CAMPAIGN_ONE_SHOT_JOB_ID,
    CAMPAIGN_READY_JOB_ID,
    CAMPAIGN_ATLAS_JOB_ID,
    CAMPAIGN_COPIES_JOB_ID,
    CAMPAIGN_MATERIALS_JOB_ID,
    CAMPAIGN_STRUCTURE_JOB_ID,
    CAMPAIGN_HISTORY_JOB_ID,
    DEFAULT_CRON_JOBS,
    ENGRAMIND_AGENT_TOKEN_FIELDS,
    ENGRAMIND_CAMPAIGN_SYNC_JOB_ID,
    HEALTH_CHECK_JOB_ID,
    LIVEKIT_JOB,
    INTEGRATION_IDS,
    INTEGRATIONS,
    LEGACY_AI_PROVIDER_IDS,
    integrationPermissionKeys,
    MADDOX_COMBAT_PREP_RECOVERY_JOB_ID,
    MADDOX_HARNESS_TASKS_RECOVERY_JOB_ID,
    MADDOX_PLAN_RECOVERY_JOB_ID,
    MADDOX_SESSIONS_CLEANUP_JOB_ID,
    OPEX_FILES_CLEANUP_JOB_ID,
    PERMISSION_INTEGRATIONS,
    UMAMI_DEFAULT_WEBSITE_ID,
    getIntegrationDef,
    integrationPath,
    integrationsRegistry,
} from "@/lib/integrations/catalog"
import { APP_SERVER_ADAPTERS } from "@/features/integrations/registry/server"
import "@/lib/integrations/runtime"

/** Ids da central antes da DND-79 (catálogo próprio da DND-1). */
const LEGACY_IDS = ["google_auth", "perfix", "opex", "pusher", "internal_api", "crons", "ai", "ai_opencode", "ai_opencode_go", "ai_gemini", "ai_anthropic", "ai_openai", "ai_deepseek", "ai_jev", "smtp", "storage_s3", "analytics_umami", "translation", "engramind"]

describe("catálogo das integrações do DnDicas sobre @nandobfer/integracoes (DND-79)", () => {
    it("tem uma definição por id, sem repetição, e mantém todos os ids antigos (menos google_auth, que virou auth)", () => {
        expect(INTEGRATIONS.map((def) => def.id)).toEqual([...INTEGRATION_IDS])
        expect(new Set(INTEGRATION_IDS).size).toBe(INTEGRATION_IDS.length)
        for (const id of LEGACY_IDS.filter((id) => id !== "google_auth")) expect(INTEGRATION_IDS).toContain(id)
        expect(INTEGRATION_IDS).not.toContain("google_auth")
        expect(INTEGRATION_IDS).toEqual(expect.arrayContaining(["auth", "termos", "ai_providers", "ai_command_code", "ai_vercel_gateway", "fx_ptax", "models_dev", "apps_externos"]))
        for (const removed of ["github", "gotenberg", "tema", "exa", "landing", "planos", "guias", "pagamentos"]) expect(INTEGRATION_IDS).not.toContain(removed)
    })

    it("nenhuma integração fica sem teste de conexão", () => {
        const adapters = new Map(APP_SERVER_ADAPTERS.filter((adapter) => adapter.id).map((adapter) => [adapter.id, adapter]))
        for (const def of INTEGRATIONS) {
            if (!isIntegrationTestable(def as never)) continue
            expect(adapters.get(def.id)?.tester, def.id).toBeTypeOf("function")
        }
    })

    it("os links antigos levam às páginas novas (google_auth → auth; ia/<provedor> → provedores-ia/<provedor>)", () => {
        expect(integrationsRegistry.match(["google_auth"])).toEqual({ kind: "redirect", to: integrationPath("auth") })
        const legacyProvider = integrationsRegistry.match(["ia", "gemini"])
        expect(legacyProvider).toEqual({ kind: "redirect", to: integrationPath("ai_gemini") })
        expect(integrationPath("ai")).toBe("/integracoes/ia")
    })

    it("permissões: as próprias (`integrations.<id>.*`), inclusive nos provedores antigos; hubs, provedores novos e custos usam as da IA (`integrations.ai.*`)", () => {
        expect(getIntegrationDef("pusher").permissions.view).toBe("integrations.pusher.view")
        expect(getIntegrationDef("auth").permissions.edit).toBe("integrations.auth.edit")
        expect(getIntegrationDef("termos").permissions.view).toBe("integrations.termos.view")
        for (const id of AI_INTEGRATION_IDS) {
            const legacy = (LEGACY_AI_PROVIDER_IDS as readonly string[]).includes(id)
            expect(getIntegrationDef(id).permissions, id).toEqual(legacy ? integrationPermissionKeys(id) : AI_PERMISSIONS)
        }
        expect(getIntegrationDef("ai_gemini").permissions.edit).toBe("integrations.ai_gemini.edit")
        expect(PERMISSION_INTEGRATIONS.map((def) => def.id)).toEqual(expect.arrayContaining(["ai", ...LEGACY_AI_PROVIDER_IDS]))
        expect(PERMISSION_INTEGRATIONS.map((def) => def.id)).not.toContain("ai_command_code")
    })

    it("Tarefas Opex, Tradução e Analytics continuam com os campos de antes", () => {
        const opex = getIntegrationDef("opex")
        expect(opex.name).toBe("Tarefas Opex")
        expect(opex.secretFields).toEqual(expect.arrayContaining([expect.objectContaining({ key: "clientToken", required: true })]))
        expect([...opex.publicFields, ...opex.secretFields].flatMap((field) => field.env ?? [])).toEqual([])
        const umami = getIntegrationDef("analytics_umami")
        expect(umami.publicFields.find((field) => field.key === "websiteId")?.defaultValue).toBe(UMAMI_DEFAULT_WEBSITE_ID)
        expect(getIntegrationDef("translation").secretFields.map((field) => field.key)).toEqual(["googleApiKey", "libretranslateApiKey"])
    })

    it("as chaves dos campos das integrações comuns são as gravadas antes (sem migração de documentos)", () => {
        const keys = (id: (typeof INTEGRATION_IDS)[number]) => [...getIntegrationDef(id).publicFields.map((f) => f.key), ...getIntegrationDef(id).secretFields.map((f) => f.key)]
        expect(keys("pusher")).toEqual(expect.arrayContaining(["mode", "appId", "key", "cluster", "url", "clientKey", "clientCluster", "clientUrl", "secret"]))
        expect(keys("smtp")).toEqual(expect.arrayContaining(["host", "port", "user", "from", "password"]))
        expect(keys("storage_s3")).toEqual(expect.arrayContaining(["endpoint", "publicEndpoint", "region", "bucket", "signedUrlExpiresSeconds", "accessKey", "secretKey"]))
        expect(keys("engramind")).toEqual(expect.arrayContaining(["baseUrl", "publicAppUrl", "appToken", "webhookSecret", ...ENGRAMIND_AGENT_TOKEN_FIELDS.map((field) => field.key)]))
        expect(keys("auth")).toEqual(expect.arrayContaining(["clientId", "clientSecret", "googleEnabled", "emailPasswordEnabled", "sessionMaxAgeDays", "sessionUpdateAgeDays"]))
        expect(keys("ai_opencode")).toEqual(expect.arrayContaining(["baseUrl", "directory", "password"]))
    })

    it("as variáveis legadas do .env continuam lidas pelas integrações que viviam nele", () => {
        const envOf = (id: (typeof INTEGRATION_IDS)[number]) => {
            const def = getIntegrationDef(id)
            return [...def.publicFields, ...def.secretFields].flatMap((field) => field.env ?? [])
        }
        expect(envOf("storage_s3")).toEqual(expect.arrayContaining(["S3_ENDPOINT", "S3_ACCESS_KEY", "S3_SECRET_KEY"]))
        expect(envOf("smtp")).toEqual(expect.arrayContaining(["SMTP_HOST", "SMTP_PASS"]))
        expect(envOf("pusher")).toEqual(expect.arrayContaining(["PUSHER_APP_ID", "PUSHER_APP_SECRET"]))
        expect(envOf("analytics_umami")).toEqual([])
    })

    it("mantém os intervalos das rotinas e revalida o LiveKit a cada minuto", () => {
        expect(DEFAULT_CRON_JOBS.find(job=>job.id===LIVEKIT_JOB)?.enabled).toBe(true)
        expect(DEFAULT_CRON_JOBS.map((job) => [job.id, job.schedule])).toEqual([
            [LIVEKIT_JOB, {type:'interval',minutes:1}],
            [HEALTH_CHECK_JOB_ID, { type: "interval", minutes: 5 }],
            [OPEX_FILES_CLEANUP_JOB_ID, { type: "interval", minutes: 60 }],
            [ENGRAMIND_CAMPAIGN_SYNC_JOB_ID, { type: "interval", minutes: 15 }],
            [MADDOX_SESSIONS_CLEANUP_JOB_ID, { type: "interval", minutes: 60 }],
            [MADDOX_PLAN_RECOVERY_JOB_ID, { type: "interval", minutes: 1 }],
            [MADDOX_COMBAT_PREP_RECOVERY_JOB_ID, { type: "interval", minutes: 1 }],
            [MADDOX_HARNESS_TASKS_RECOVERY_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_MATERIALS_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_STRUCTURE_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_HISTORY_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_CHAPTERS_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_SESSIONS_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_CAST_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_PREGENS_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_DISTRIBUTION_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_SCENE_PREP_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_DIVERGENCES_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_ARCS_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_COHERENCE_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_CONCLUSION_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_RECONCILE_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_BATTLEMAPS_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_READY_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_ONE_SHOT_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_COPIES_JOB_ID, { type: "interval", minutes: 1 }],
            [CAMPAIGN_ATLAS_JOB_ID, { type: "interval", minutes: 1 }],
        ])
        expect(DEFAULT_CRON_JOBS.find((job) => job.id === MADDOX_HARNESS_TASKS_RECOVERY_JOB_ID)?.enabled).toBe(true)
        expect(DEFAULT_CRON_JOBS.find((job) => job.id === MADDOX_PLAN_RECOVERY_JOB_ID)?.enabled).toBe(true)
    })

    it("Apps externos (DND-82): sem campos, chaves próprias no Perfix e caminho /integracoes/apps_externos", () => {
        const def = getIntegrationDef("apps_externos")
        expect(def.publicFields).toEqual([])
        expect(def.secretFields).toEqual([])
        expect(def.permissions).toEqual(integrationPermissionKeys("apps_externos"))
        expect(PERMISSION_INTEGRATIONS.map((item) => item.id)).toContain("apps_externos")
        expect(integrationPath("apps_externos")).toBe("/integracoes/apps_externos")
    })
})
