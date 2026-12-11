import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { restExchangeFinishSchema, restExchangeInputSchema } from "@/features/maddox/rest-schemas"
import { registerCampaignTool, type CampaignMcpContext } from "./context"
import { compactGameState } from "./game-view"
import { campaignIdField, idField } from "./schemas"

/** Descanso pelo terminal (DND-58 / DND-28): dados de vida, trocas depois do descanso e a preparação da ficha. */
export function registerRestTools(server: McpServer, context: CampaignMcpContext): void {
    const userId = context.auth.userId
    const rest = () => import("@/features/maddox/server/rest")
    const ids = { campaignId: campaignIdField, restId: idField("Id do balão do descanso (mensagem `rest` em get_game)"), characterId: idField("Id do personagem no descanso") }

    registerCampaignTool(server, context, "roll_rest_hit_die", { description: "Gasta e rola um dado de vida do personagem no descanso curto (o servidor rola e soma a CON).", input: ids }, async ({ campaignId, restId, characterId }) => {
        const { roll, state } = await (await rest()).rollRestHitDie(campaignId, restId, characterId, userId)
        return { roll, game: compactGameState(state, userId) }
    })

    registerCampaignTool(server, context, "decline_rest_hit_dice", { description: "Não gasta mais dados de vida neste descanso (conclui a sua parte dos dados).", input: ids }, async ({ campaignId, restId, characterId }) =>
        compactGameState(await (await rest()).declineRestHitDice(campaignId, restId, characterId, userId), userId),
    )

    registerCampaignTool(
        server,
        context,
        "request_rest_exchange",
        { description: "Pede ao mestre uma troca depois do descanso (ex.: trocar magias preparadas). O mestre avalia pela ficha e pelo catálogo.", input: { ...ids, ...restExchangeInputSchema.shape } },
        async ({ campaignId, restId, characterId, text }) => compactGameState(await (await rest()).submitRestExchange(campaignId, restId, characterId, text, userId), userId),
    )

    registerCampaignTool(
        server,
        context,
        "finish_rest_exchange",
        { description: "Conclui as trocas do personagem neste descanso (`nothing: true` = não quer trocar nada).", input: { ...ids, nothing: restExchangeFinishSchema.shape.nothing } },
        async ({ campaignId, restId, characterId, nothing }) => compactGameState(await (await rest()).finishRestExchange(campaignId, restId, characterId, Boolean(nothing), userId), userId),
    )

    registerCampaignTool(server, context, "retry_rest_prep", { description: "Tenta de novo a preparação da ficha no descanso que falhou.", input: ids }, async ({ campaignId, restId, characterId }) =>
        compactGameState(await (await rest()).retryRestPrep(campaignId, restId, characterId, userId), userId),
    )

    registerCampaignTool(server, context, "skip_rest_prep", { description: "Pula a preparação da ficha no descanso (nada além do PV e dos dados de vida volta).", input: ids }, async ({ campaignId, restId, characterId }) =>
        compactGameState(await (await rest()).skipRestPrep(campaignId, restId, characterId, userId), userId),
    )
}
