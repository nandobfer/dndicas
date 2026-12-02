import { okResponse, route, type IntegrationRoute } from "@nandobfer/integracoes/server"
import type { IntegrationId } from "@/lib/integrations/catalog"

/**
 * Rotas próprias do dndicas acrescentadas aos adaptadores da central (`/api/integrations/<caminho>`), com a
 * autorização da própria central (a ação da rota, conferida no Perfix por `authorize`).
 */
export const APP_ROUTES: Partial<Record<IntegrationId, readonly IntegrationRoute[]>> = {
    internal_api: [
        // Card "Servidor MCP" da API dndicas: endpoint e tokens MCP ativos (nunca os tokens).
        route("GET", "internal_api/mcp", async () => okResponse(await (await import("@/features/integrations/services/mcp-overview")).getMcpServerOverview()), { action: "view" }),
    ],
}
