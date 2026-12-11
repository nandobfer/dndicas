import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { authenticateCampaignMcp, createMaddoxCampaignMcpServer } from "@/features/mcp/server/maddox-campaign/server"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

/**
 * MCP das campanhas Maddox (`dndicas-campanhas`, DND-28): Streamable HTTP sem sessão. Só `Authorization: Bearer
 * dndicas_mcp_*` (nunca por query string): 401 sem token ou com token inválido, 403 sem `maddox.play`.
 */
async function handle(request: Request): Promise<Response> {
    const auth = await authenticateCampaignMcp(request.headers)
    if (!auth.ok) {
        return Response.json({ jsonrpc: "2.0", error: { code: auth.status === 401 ? -32001 : -32003, message: auth.message, data: { code: auth.code } }, id: null }, { status: auth.status, headers: auth.status === 401 ? { "WWW-Authenticate": 'Bearer realm="dndicas-campanhas"' } : {} })
    }
    const server = createMaddoxCampaignMcpServer(auth.context)
    const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    await server.connect(transport)
    return transport.handleRequest(request)
}

export const GET = handle
export const POST = handle
export const DELETE = handle
