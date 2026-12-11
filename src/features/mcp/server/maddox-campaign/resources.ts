import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { CampaignMcpContext } from "./context"
import { compactGameState } from "./game-view"
import { MASTER_GUIDE, PLAYER_GUIDE } from "./guide"

/** Resources do MCP das campanhas (DND-28): o estado da mesa e as regras da campanha (o mesmo das ferramentas). */
export function registerCampaignResources(server: McpServer, context: CampaignMcpContext): void {
    const userId = context.auth.userId
    const guard = async (campaignId: string) => (await import("@/features/maddox/server/harness-seat")).assertSingleplayerOwner(campaignId, userId)

    server.registerResource(
        "campaign-state",
        new ResourceTemplate("maddox://campaign/{campaignId}/state", { list: undefined }),
        { title: "Estado da mesa", description: "O mesmo de get_game (sem espera).", mimeType: "application/json" },
        async (uri, variables) => {
            const campaignId = String(variables.campaignId)
            await guard(campaignId)
            const { getGameState } = await import("@/features/maddox/server/game")
            return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(compactGameState(await getGameState(campaignId, userId), userId), null, 2) }] }
        },
    )

    server.registerResource(
        "campaign-rules",
        new ResourceTemplate("maddox://campaign/{campaignId}/rules", { list: undefined }),
        { title: "Regras da campanha", description: "Rigor da campanha, o cenário combinado e os guias do jogador e do mestre pelo terminal.", mimeType: "text/markdown" },
        async (uri, variables) => {
            const campaign = await guard(String(variables.campaignId))
            const { rigorBlock } = await import("@/features/maddox/server/interview-prompt")
            const text = [`# ${campaign.name}`, rigorBlock(campaign.rigor), campaign.setting ? `## Cenário\n${campaign.setting}` : "", campaign.openingSituation ? `## Situação inicial\n${campaign.openingSituation}` : "", PLAYER_GUIDE, MASTER_GUIDE].filter(Boolean).join("\n\n")
            return { contents: [{ uri: uri.href, mimeType: "text/markdown", text }] }
        },
    )
}
