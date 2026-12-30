import type { ResolvedIntegration as LibResolvedIntegration } from "@nandobfer/integracoes/server"
import type { CronJobConfig, IntegrationId } from "./catalog"

/**
 * Configuração das integrações — SOMENTE servidor. Fachada sobre a central `@nandobfer/integracoes`
 * (`src/lib/integrations/runtime.ts`, DND-79), com os valores tipados pelo mapa do dndicas.
 *
 * Precedência por campo: valor no banco → variável de ambiente legada → padrão do código. Segredos: valor cifrado no
 * banco (decifrado pela central) → `.env`. Um segredo limpo explicitamente (`null` no banco) NÃO cai no `.env`: limpar
 * significa desligar. Os provedores de IA por API key usam o chaveiro da biblioteca (chave principal e as em uso).
 */

export type IntegrationConfigMap = {
    livekit: {internalUrl?:string;publicUrl?:string;namespace?:string;apiKey?:string;apiSecret?:string;recordingRetentionDays?:number}
    hocuspocus: {internalUrl?:string;publicUrl?:string;namespace?:string;serverKey?:string}
    auth: {
        emailPasswordEnabled: boolean
        googleEnabled: boolean
        clientId?: string
        sessionMaxAgeDays: number
        sessionUpdateAgeDays: number
        clientSecret?: string
        [key: string]: unknown
    }
    perfix: Record<string, never>
    opex: { baseUrl?: string; internalUrl?: string; clientToken?: string }
    pusher: {
        /** `cluster` (Pusher na nuvem) ou `host` (servidor próprio, ex.: Soketi). */
        mode: string
        appId?: string
        key?: string
        cluster: string
        url?: string
        clientKey?: string
        clientCluster?: string
        clientUrl?: string
        secret?: string
    }
    internal_api: Record<string, never>
    crons: { schedulerEnabled: boolean; internalBaseUrl?: string; jobs: CronJobConfig[]; cronSecret?: string }
    ai_providers: Record<string, never>
    ai: Record<string, never>
    ai_opencode: { baseUrl?: string; directory?: string; password?: string }
    ai_opencode_go: { apiKey?: string }
    ai_gemini: { apiKey?: string }
    ai_anthropic: { apiKey?: string }
    ai_openai: { apiKey?: string }
    ai_deepseek: { apiKey?: string; offPeakHolidays?: string }
    ai_command_code: { apiKey?: string }
    ai_jev: { apiKey?: string }
    ai_vercel_gateway: { apiKey?: string }
    fx_ptax: { baseUrl: string }
    models_dev: { apiUrl: string }
    smtp: { host?: string; port: number; user?: string; from?: string; password?: string }
    storage_s3: {
        endpoint?: string
        publicEndpoint?: string
        region: string
        bucket: string
        signedUrlExpiresSeconds: number
        accessKey?: string
        secretKey?: string
    }
    analytics_umami: { active: boolean; scriptUrl: string; websiteId: string }
    telemetria: { productionEnabled: boolean; productionDetailEnabled: boolean; previewEnabled: boolean; developmentEnabled: boolean; samplePercent: number }
    translation: {
        provider: string
        libretranslateUrl?: string
        libretranslatePort: number
        googleApiKey?: string
        libretranslateApiKey?: string
    }
    engramind: {
        baseUrl?: string
        publicAppUrl?: string
        appToken?: string
        webhookSecret?: string
        agentTokenOpex?: string
        agentTokenImageGenerator?: string
        agentTokenEntityUnderstanding?: string
        agentTokenEntityImport?: string
        agentTokenMaddox?: string
        agentTokenPersonagemOpex?: string
        agentTokenNpcOpex?: string
    }
    termos: Record<string, never>
    apps_externos: Record<string, never>
}

export type { SecretSource } from "@nandobfer/integracoes"

export type ResolvedIntegration<Id extends IntegrationId = IntegrationId> = LibResolvedIntegration<IntegrationConfigMap[Id]> & { id: Id }

/** Central do servidor, criada uma vez por processo no primeiro uso (o import é tardio para não criar ciclos). */
async function central() {
    return (await import("./runtime")).integrations
}

/** Configuração resolvida (banco → ambiente → padrão), com a origem de cada segredo e a versão dos valores. */
export async function getIntegration<Id extends IntegrationId>(id: Id): Promise<ResolvedIntegration<Id>> {
    return (await (await central()).getIntegration(id)) as ResolvedIntegration<Id>
}

/** Só os valores resolvidos. */
export async function getIntegrationConfig<Id extends IntegrationId>(id: Id): Promise<IntegrationConfigMap[Id]> {
    return (await getIntegration(id)).values
}

/** A integração tem tudo o que é obrigatório (campos visíveis e segredos válidos)? */
export async function isIntegrationConfigured(id: IntegrationId, resolved?: Pick<LibResolvedIntegration, "values" | "secretSources" | "secretErrors">): Promise<boolean> {
    const [{ isIntegrationConfigured: configured }, { getIntegrationDef }] = await Promise.all([import("@nandobfer/integracoes/server"), import("./catalog")])
    return configured(getIntegrationDef(id), resolved ?? (await getIntegration(id)))
}

/** URL para o servidor chamar a si mesmo (crons, documentação e teste da API do app). */
export async function getInternalBaseUrl(): Promise<string> {
    await central()
    return (await import("@nandobfer/integracoes/server")).getInternalBaseUrl()
}
