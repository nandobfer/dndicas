import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { createMaddoxCampaignSchema, updateMaddoxCampaignSchema } from "@/features/maddox/campaign-schemas"
import { registerCampaignTool, type CampaignMcpContext } from "./context"
import { campaignIdField } from "./schemas"

/** Campanhas pelo terminal (DND-28): lista, criação (nasce com o mestre no terminal), detalhe, edição e o assento do mestre. */
export function registerCampaignTools(server: McpServer, context: CampaignMcpContext): void {
    const userId = context.auth.userId

    registerCampaignTool(
        server,
        context,
        "list_campaigns",
        {
            description:
                "Lista as suas campanhas Maddox que dá para jogar pelo terminal: só as singleplayer (você é o dono e o único humano; Personagens Opex podem participar). Cada item traz o motor do mestre (`masterEngine`: `harness` = você narra pelo terminal; `server` = o Maddox do servidor), a fase e o turno. Campanhas com outros jogadores humanos aparecem só na web.",
            input: {},
            readOnly: true,
        },
        async () => {
            const [{ listMyCampaigns }, { singleplayerCampaignIds }] = await Promise.all([import("@/features/maddox/server/campaigns"), import("@/features/maddox/server/harness-seat")])
            const all = await listMyCampaigns(userId)
            const eligible = await singleplayerCampaignIds(userId, all.map((item) => item.id))
            return {
                items: all
                    .filter((item) => eligible.has(item.id))
                    .map((item) => ({ id: item.id, name: item.name, rigor: item.rigor, status: item.status, scenarioStatus: item.scenarioStatus, masterEngine: item.masterEngine ?? "server", turnNumber: item.turnNumber, turnPhase: item.turnPhase, myCharacter: item.myCharacter, members: item.members.map((member) => ({ id: member.id, kind: member.kind ?? "human", name: member.name, role: member.role, ready: member.ready, character: member.character?.name ?? null })) })),
            }
        },
    )

    registerCampaignTool(
        server,
        context,
        "create_campaign",
        {
            description:
                "Cria uma campanha Maddox SINGLEPLAYER jogada pelo terminal: você é o único humano e a IA deste terminal é o mestre (motor `harness`). Exige o Agente Maddox configurado (409 `MADDOX_UNAVAILABLE`): se você sumir por 10 minutos com uma tarefa do mestre aberta, o Maddox do servidor assume. Rigor: narrativo, equilibrado, rigoroso ou fiel-dnd. Próximo passo: `start_interview` com kind `scenario`.",
            input: createMaddoxCampaignSchema.shape,
        },
        async (args) => {
            const { createCampaign } = await import("@/features/maddox/server/campaigns")
            return createCampaign(createMaddoxCampaignSchema.parse(args), userId, { engine: "harness" })
        },
    )

    registerCampaignTool(
        server,
        context,
        "get_campaign",
        {
            description: "Detalhe da campanha: membros e personagens (com o pronto para jogar), fase, cenário combinado, o motor do mestre (`masterEngine`) e a última volta ao Maddox do servidor (`masterRevertedAt`).",
            input: { campaignId: campaignIdField },
            readOnly: true,
        },
        async ({ campaignId }) => (await import("@/features/maddox/server/campaigns")).getCampaignDetail(campaignId, userId),
    )

    registerCampaignTool(
        server,
        context,
        "update_campaign",
        {
            description: "Altera as configurações da campanha (nome; o rigor só no lobby antes da entrevista de cenário; CD visível, imagens, densidade, dificuldade dos combates…).",
            input: { campaignId: campaignIdField, ...updateMaddoxCampaignSchema.shape },
        },
        async ({ campaignId, ...input }) => (await import("@/features/maddox/server/campaigns")).updateCampaign(campaignId, updateMaddoxCampaignSchema.parse(input), userId),
    )

    registerCampaignTool(
        server,
        context,
        "take_master_seat",
        {
            description:
                "Assume o mestre da campanha pelo terminal (motor `harness`): a partir do próximo turno, a narração, as respostas e as avaliações do mestre viram tarefas para você (`get_master_task`). Serve para campanhas criadas na web e para voltar ao assento depois de o Maddox do servidor assumir por ausência. Exige a campanha singleplayer e o Agente Maddox configurado. Uma geração do servidor já em andamento termina antes.",
            input: { campaignId: campaignIdField },
        },
        async ({ campaignId }) => (await import("@/features/maddox/server/harness-seat")).takeMasterSeat(campaignId, userId),
    )

    registerCampaignTool(
        server,
        context,
        "start_campaign",
        {
            description: "Inicia a campanha (sai do lobby). Exige cenário e personagem concluídos e, quando houver preparação, `preparation.ready`. O turno 1 do mestre (a abertura) vira a primeira tarefa do mestre: chame `get_master_task`.",
            input: { campaignId: campaignIdField },
        },
        async ({ campaignId }) => {
            const { startCampaign } = await import("@/features/maddox/server/game")
            const { compactGameState } = await import("./game-view")
            return compactGameState(await startCampaign(campaignId, userId), userId)
        },
    )
}
