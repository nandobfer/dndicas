import { describeFetchError, fail, stepSignal, warnResult, type IntegrationTester } from "@nandobfer/integracoes/server"
import { testInternalApi } from "@nandobfer/integracoes/internal-api/server"
import { getIntegrationConfig, getInternalBaseUrl } from "@/lib/integrations/config"
import type { IntegrationId } from "@/lib/integrations/catalog"
import { MCP_ENDPOINT_PATH } from "@/lib/public-api/paths"
import { TELEMETRY_SERIES_LIMIT } from "@/features/telemetry/budget"
import type { TargetProblem } from "@/features/telemetry/server/diagnostic-target"
import type { DiagnosticIssue } from "@/features/telemetry/server/epic-diagnostics"
import { testOpex } from "@/features/opex-feedback/server/tester"

/**
 * Testes de conexão das integrações próprias do dndicas (as da biblioteca trazem o próprio teste). A API dndicas usa o
 * teste da biblioteca (especificação OpenAPI) e acrescenta o servidor MCP do app e os tokens MCP ativos.
 */

const testDndicasApi: IntegrationTester = async (context) => {
    const { emit, signal } = context
    const base = await testInternalApi(context)
    const warnings: string[] = typeof base === "string" ? [] : [base.message]

    const mcpUrl = `${await getInternalBaseUrl()}${MCP_ENDPOINT_PATH}`
    emit("step", `POST ${mcpUrl} (initialize)`)
    const mcp = await fetch(mcpUrl, {
        method: "POST",
        headers: { Accept: "application/json, text/event-stream", "Content-Type": "application/json" },
        body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            method: "initialize",
            params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "dndicas-integrations-test", version: "1.0.0" } },
        }),
        cache: "no-store",
        signal: stepSignal(signal, 20_000),
    }).catch((error: unknown) => {
        warnings.push("servidor MCP inacessível")
        emit("warn", `Servidor MCP inacessível: ${describeFetchError(error)}`)
        return null
    })
    if (mcp) {
        const text = await mcp.text().catch(() => "")
        const name = /"serverInfo"\s*:\s*\{[^}]*"name"\s*:\s*"([^"]+)"/.exec(text)?.[1]
        if (mcp.ok && name) emit("success", `Servidor MCP respondeu: ${name}`)
        else {
            warnings.push("servidor MCP não respondeu ao initialize")
            emit("warn", `Servidor MCP respondeu HTTP ${mcp.status} sem identificação`)
        }
    }

    const { getMcpServerOverview } = await import("@/features/integrations/services/mcp-overview")
    const overview = await getMcpServerOverview()
    emit("info", `${overview.activeTokens} usuário(s) com token MCP ativo (gerado em /profile)`)
    return warnings.length ? warnResult(`API documentada com restrição: ${warnings.join("; ")}`) : "API documentada e servidor MCP disponível"
}

const testUmami: IntegrationTester = async ({ emit, signal }) => {
    const config = await getIntegrationConfig("analytics_umami")
    if (!config.active) emit("warn", "Integração desativada: o script não é carregado nas páginas")
    emit("step", `GET ${config.scriptUrl}`)
    let res: Response
    try {
        res = await fetch(config.scriptUrl, { cache: "no-store", signal: stepSignal(signal, 20_000) })
    } catch (error) {
        fail(`Script do Umami inacessível: ${describeFetchError(error)}`)
    }
    if (!res.ok) fail(`O script do Umami respondeu HTTP ${res.status}`)
    emit("success", `Script do Umami respondeu HTTP ${res.status} (website ${config.websiteId})`)
    return config.active ? "Analytics ativo" : warnResult("Script acessível, mas a integração está desativada")
}

/** O que este processo está coletando agora. A leitura do Prometheus e a consulta das métricas ficam no Opex. */
const testTelemetry: IntegrationTester = async ({ emit }) => {
    const { syncTelemetry, telemetryEnvironment } = await import("@/features/telemetry/server/settings")
    const environment = { production: "produção", preview: "prévia", development: "desenvolvimento" }[telemetryEnvironment()]
    const { enabled, sampleRate } = await syncTelemetry()
    if (!enabled) return warnResult(`Coleta desligada neste ambiente (${environment})`)
    const { lastSignalAt, series } = (await import("@/features/telemetry/server/telemetry")).telemetry.status()
    emit("info", `${series} séries publicadas de ${TELEMETRY_SERIES_LIMIT}`)
    emit("info", lastSignalAt ? `Última medição do navegador às ${new Date(lastSignalAt).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo" })}` : "Nenhuma medição do navegador desde que o servidor iniciou")
    const summary = `Coleta ligada em ${environment}, com ${Math.round(sampleRate * 100)}% das interações do navegador`
    if (telemetryEnvironment() !== "production") return summary
    const problem = await detailProblem(emit)
    return problem ? warnResult(`${summary}. ${problem}`) : summary
}

/** Situação do diagnóstico detalhado da mesa (DND-208). Só lê o que o processo já sabe: nada é enviado para testar. */
async function detailProblem(emit: Parameters<IntegrationTester>[0]["emit"]): Promise<string | null> {
    const { detailEnabled } = await import("@/features/telemetry/server/detail")
    if (!detailEnabled()) {
        emit("info", "Diagnóstico detalhado da mesa desligado")
        return null
    }
    const { productionTarget } = await import("@/features/telemetry/server/diagnostic-target")
    const target = productionTarget()
    if (typeof target === "string") {
        const problem = `Diagnóstico detalhado da mesa sem envio: ${TARGET_PROBLEMS[target]}`
        emit("warn", problem)
        return problem
    }
    const state = (await import("@/features/telemetry/server/epic-diagnostics")).epicDiagnostics()?.diagnosis()
    if (state?.issue) {
        const problem = `Diagnóstico detalhado da mesa: ${DETAIL_ISSUES[state.issue]}`
        emit("warn", problem)
        return problem
    }
    emit("info", state?.confirmedAt ? `Último diagnóstico da mesa confirmado pelo Opex às ${new Date(state.confirmedAt).toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo" })}` : "Diagnóstico detalhado da mesa ligado, ainda sem confirmação do Opex")
    return null
}
const TARGET_PROBLEMS: Record<TargetProblem, string> = {
    identity: "a identidade da produção não foi confirmada.",
    absent: "faltam no servidor o endereço, a credencial ou a versão do contrato. Gere-os no Opex e grave no .env.",
    version: "a versão do contrato configurada não é a que este app envia.",
    address: "o endereço configurado não é o da telemetria de produção do Opex.",
    credential: "a credencial configurada não é de telemetria de produção.",
    release: "a versão no ar não informou o commit. Publique de novo pelo GitHub Actions.",
}
const DETAIL_ISSUES: Record<DiagnosticIssue, string> = {
    credential: "o Opex recusou a credencial, e o envio parou. Gere outra no Opex, grave no .env e recrie o serviço.",
    contract: "o Opex não aceita a versão do contrato que este app envia.",
    pending: "o Opex ainda não comprovou o deploy desta versão. Os dados seguem na fila.",
    offline: "o Opex não respondeu à última tentativa. O envio tenta de novo sozinho.",
    refused: "o Opex recusou o último envio. Confira a recepção do projeto no Opex.",
}

const testTranslation: IntegrationTester = async ({ emit, signal }) => {
    const config = await getIntegrationConfig("translation")
    const ok: string[] = []
    const problems: string[] = []

    if (config.googleApiKey) {
        const url = "https://translation.googleapis.com/language/translate/v2/languages"
        emit("step", `GET ${url}`)
        const res = await fetch(`${url}?key=${encodeURIComponent(config.googleApiKey)}`, { cache: "no-store", signal: stepSignal(signal, 20_000) }).catch((error: unknown) => {
            problems.push(`Google Cloud inacessível (${describeFetchError(error)})`)
            return null
        })
        if (res?.ok) {
            emit("success", "Google Cloud Translation aceitou a API key")
            ok.push("Google Cloud")
        } else if (res) {
            problems.push(`Google Cloud respondeu HTTP ${res.status}`)
            emit("warn", `Google Cloud Translation respondeu HTTP ${res.status}`)
        }
    } else {
        emit("info", "Google Cloud Translation sem API key")
    }

    const libreUrl = (config.libretranslateUrl || `http://127.0.0.1:${config.libretranslatePort}`).replace(/\/+$/, "")
    emit("step", `GET ${libreUrl}/languages`)
    const libre = await fetch(`${libreUrl}/languages`, { cache: "no-store", signal: stepSignal(signal, 10_000) }).catch(() => null)
    if (libre?.ok) {
        emit("success", "LibreTranslate respondeu")
        ok.push("LibreTranslate")
    } else {
        emit("info", libre ? `LibreTranslate respondeu HTTP ${libre.status}` : "LibreTranslate não está no ar (os scripts de seed sobem o servidor local quando precisam)")
    }

    emit("info", `Tradutor padrão dos scripts: ${config.provider}`)
    if (ok.length === 0 && problems.length > 0) fail(problems.join("; "))
    if (problems.length > 0) return warnResult(`Disponível com restrição: ${problems.join("; ")}`)
    return ok.length ? `Tradutores disponíveis: ${ok.join(", ")}` : warnResult("Nenhum tradutor externo disponível; use o agente Importador 5etools (IA)")
}

/** Apps externos (DND-82): o cofre precisa estar configurado para cadastrar e revelar credenciais. */
const testExternalApps: IntegrationTester = async ({ emit }) => {
    const { isAppVaultConfigured } = await import("@/features/external-apps/server/credentials")
    const { countActiveExternalApps } = await import("@/features/external-apps/server/apps-service")
    if (!isAppVaultConfigured()) fail("Configure a chave de criptografia das integrações (INTEGRATIONS_ENCRYPTION_KEY) para cadastrar apps externos.")
    emit("success", "Cofre das credenciais configurado")
    const active = await countActiveExternalApps()
    emit("info", `${active} app(s) ativo(s)`)
    return active ? `${active} app(s) ativo(s)` : warnResult("Nenhum app ativo cadastrado")
}

export const APP_TESTERS: Partial<Record<IntegrationId, IntegrationTester>> = {
    livekit:async()=> (await import('@/features/livekit/server/config')).health(),
    hocuspocus:async()=>{
        const {controller}=await import('@/features/hocuspocus/server/controller')
        const link=await controller('diagnostic',()=>{},()=>{})
        link.close()
        return 'Saúde e controlador interno verificados. Teste a conexão pública no navegador.'
    },
    opex: testOpex,
    apps_externos: testExternalApps,
    internal_api: testDndicasApi,
    analytics_umami: testUmami,
    telemetria: testTelemetry,
    translation: testTranslation,
}
