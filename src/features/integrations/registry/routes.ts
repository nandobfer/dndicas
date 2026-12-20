import { okResponse, route, type IntegrationRoute } from "@nandobfer/integracoes/server"
import type { IntegrationId } from "@/lib/integrations/catalog"

/**
 * Rotas próprias do dndicas acrescentadas aos adaptadores da central (`/api/integrations/<caminho>`), com a
 * autorização da própria central (a ação da rota, conferida no Perfix por `authorize`).
 */
export const APP_ROUTES: Partial<Record<IntegrationId, readonly IntegrationRoute[]>> = {
    livekit:[route('POST','livekit/diagnostic',async({request})=>(await import('@/features/livekit/server/diagnostics')).diagnostic(request),{action:'test'})],
    hocuspocus:[
        route('GET','hocuspocus/environment',async()=>okResponse((await import('@/features/hocuspocus/server/environment')).environment().label),{action:'view'}),
        route('POST','hocuspocus/diagnostic',async({request})=>(await import('@/features/hocuspocus/server/controller')).diagnostic(request),{action:'test'}),
    ],
    internal_api: [
        // Card "Servidor MCP" da API dndicas: endpoint e tokens MCP ativos (nunca os tokens).
        route("GET", "internal_api/mcp", async () => okResponse(await (await import("@/features/integrations/services/mcp-overview")).getMcpServerOverview()), { action: "view" }),
    ],
    ai_gemini: [
        // Chave do `.env` legado (`GOOGLE_API_KEY`) em uso pelo Gemini sem chaveiro salvo: só se está em uso e o nome da
        // variável (nunca o valor), para o editor avisar que ela é somente leitura.
        route("GET", "ai_gemini/legacy-env-key", async () => okResponse(await (await import("@/lib/integrations/legacy-ai-keys")).legacyEnvKeyStatus("ai_gemini")), { action: "view" }),
    ],
}
