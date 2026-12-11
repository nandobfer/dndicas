import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { APP_VERSION } from "@/lib/config/version"
import { MADDOX_CAMPAIGN_MCP_SERVER_NAME, MADDOX_PLAY_PERMISSION } from "@/features/maddox/constants"
import { McpAuthError, resolveMcpAuthContext, type McpAuthContext } from "@/features/mcp/server/mcp-auth-service"
import { MCP_TOKEN_PREFIX } from "@/features/mcp/server/mcp-token-service"
import { registerCampaignTools } from "./campaign-tools"
import { registerCharacterTools } from "./character-tools"
import { registerCombatTools } from "./combat-tools"
import { registerCampaignTool, type CampaignMcpContext } from "./context"
import { registerGameTools } from "./game-tools"
import { MASTER_GUIDE, PLAYER_GUIDE } from "./guide"
import { registerInterviewTools } from "./interview-tools"
import { registerJournalTools } from "./journal-tools"
import { registerMemoryTools } from "./memory-tools"
import { registerOpexTools } from "./opex-tools"
import { registerCampaignPrompts } from "./prompts"
import { registerCampaignResources } from "./resources"
import { registerRestTools } from "./rest-tools"
import { registerTaskTools } from "./task-tools"

/**
 * MCP das campanhas Maddox (`dndicas-campanhas`, DND-28): jogar uma campanha singleplayer inteira pelo terminal, com a IA
 * do harness como mestre. Autenticado só pelo token pessoal `dndicas_mcp_*` (Bearer) e a permissão `maddox.play`.
 * Independente do MCP público (`/api/mcp`) e do MCP do narrador do servidor (`/api/maddox/mcp`, token de turno).
 */

export const MCP_INSTRUCTIONS = `${PLAYER_GUIDE}\n\n${MASTER_GUIDE}`

export function maskToken(headers: Headers): string | null {
    const match = headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)
    const token = match?.[1]?.trim()
    if (!token?.startsWith(MCP_TOKEN_PREFIX)) return null
    return `${MCP_TOKEN_PREFIX}…${token.slice(-4)}`
}

export type CampaignMcpAuthResult = { ok: true; context: CampaignMcpContext } | { ok: false; status: 401 | 403; code: string; message: string }

/** Autenticação antes do transporte: 401 sem token (ou inválido/revogado), 403 sem `maddox.play`. */
export async function authenticateCampaignMcp(headers: Headers): Promise<CampaignMcpAuthResult> {
    let auth: McpAuthContext | null
    try {
        auth = await resolveMcpAuthContext(headers)
    } catch (error) {
        if (error instanceof McpAuthError) return { ok: false, status: 401, code: error.code, message: "Token MCP inválido ou revogado. Gere um novo em /profile (Perfil › Token MCP) e envie no cabeçalho `Authorization: Bearer dndicas_mcp_…`." }
        throw error
    }
    if (!auth) return { ok: false, status: 401, code: "MCP_TOKEN_REQUIRED", message: "Token MCP obrigatório. Gere o seu em /profile (Perfil › Token MCP) e envie no cabeçalho `Authorization: Bearer dndicas_mcp_…`." }
    if (!auth.permissions.some((key) => key === "*" || key === MADDOX_PLAY_PERMISSION))
        return { ok: false, status: 403, code: "MCP_FORBIDDEN", message: `Você não tem a permissão para jogar Campanhas Maddox (\`${MADDOX_PLAY_PERMISSION}\`). Peça a um administrador para incluí-la no seu perfil.` }
    return { ok: true, context: { auth, maskedToken: maskToken(headers) } }
}

export function createMaddoxCampaignMcpServer(context: CampaignMcpContext): McpServer {
    const server = new McpServer({ name: MADDOX_CAMPAIGN_MCP_SERVER_NAME, version: APP_VERSION }, { instructions: MCP_INSTRUCTIONS })

    registerCampaignTool(
        server,
        context,
        "get_started",
        {
            description: "Comece por aqui: o guia de como jogar uma campanha Maddox pelo terminal (você joga, a IA deste terminal é o mestre) e o estado das suas campanhas singleplayer.",
            input: {},
            readOnly: true,
        },
        async () => {
            const [{ listMyCampaigns }, { singleplayerCampaignIds }] = await Promise.all([import("@/features/maddox/server/campaigns"), import("@/features/maddox/server/harness-seat")])
            const all = await listMyCampaigns(context.auth.userId)
            const eligible = await singleplayerCampaignIds(context.auth.userId, all.map((item) => item.id))
            const campaigns = all.filter((item) => eligible.has(item.id)).map((item) => ({ id: item.id, name: item.name, status: item.status, scenarioStatus: item.scenarioStatus, masterEngine: item.masterEngine ?? "server", myCharacterReady: item.myCharacter?.interviewStatus === "done" }))
            return { guide: PLAYER_GUIDE, master: MASTER_GUIDE, campaigns }
        },
    )

    registerCampaignTools(server, context)
    registerCharacterTools(server, context)
    registerInterviewTools(server, context)
    registerOpexTools(server, context)
    registerGameTools(server, context)
    registerCombatTools(server, context)
    registerRestTools(server, context)
    registerJournalTools(server, context)
    registerMemoryTools(server, context)
    registerTaskTools(server, context)
    registerCampaignPrompts(server, context)
    registerCampaignResources(server, context)
    return server
}
