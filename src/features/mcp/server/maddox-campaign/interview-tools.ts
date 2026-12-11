import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { maddoxAbilityScoresSubmitSchema, maddoxHitPointRollSchema, maddoxHitPointsSubmitSchema, maddoxInterviewMessageSchema } from "@/features/maddox/interview-schemas"
import { registerCampaignTool, type CampaignMcpContext } from "./context"
import { campaignIdField, interviewKindField, waitSecondsField } from "./schemas"

/**
 * Entrevistas pelo terminal (DND-28). O entrevistador é sempre o Maddox do servidor (o harness é só o mestre): cada envio
 * gera a fala dele e devolve o resultado inteiro (fala, cards pedidos, proposta) em vez do stream NDJSON da web.
 */
export function registerInterviewTools(server: McpServer, context: CampaignMcpContext): void {
    const userId = context.auth.userId
    const interviews = () => import("@/features/maddox/server/interviews")
    const sync = () => import("@/features/maddox/server/interview-sync")
    const base = { campaignId: campaignIdField, kind: interviewKindField }

    registerCampaignTool(
        server,
        context,
        "get_interview",
        {
            description:
                "Estado da entrevista (`scenario` = o cenário da campanha, antes de iniciar; `character` = o seu personagem): status, mensagens, cards pendentes (atributos, PV) e se o Maddox já propôs a síntese (`proposed`: chame complete_interview para consolidar). Com `waitSeconds`, espera uma mudança.",
            input: { ...base, waitSeconds: waitSecondsField },
            readOnly: true,
        },
        async ({ campaignId, kind, waitSeconds }) => {
            const { getInterview } = await interviews()
            if (waitSeconds) {
                const { waitForCampaignChange } = await import("@/features/maddox/server/game-waiters")
                await waitForCampaignChange(campaignId, waitSeconds)
            }
            return getInterview(campaignId, kind, userId)
        },
    )

    registerCampaignTool(
        server,
        context,
        "start_interview",
        {
            description:
                "Começa (ou retoma) a entrevista com o Maddox do servidor e devolve a abertura dele. Ordem: o cenário (`scenario`, só o dono, antes de iniciar a campanha) e depois o seu personagem (`character`). Responda com send_interview_message.",
            input: base,
        },
        async ({ campaignId, kind }) => {
            const { startInterview } = await interviews()
            const { interview, turn } = await startInterview(campaignId, kind, userId)
            if (!turn) return { interview, message: null, error: null }
            return (await sync()).runTurnSync(turn)
        },
    )

    registerCampaignTool(
        server,
        context,
        "send_interview_message",
        {
            description: "Responde ao entrevistador (1 a 4.000 caracteres). Devolve a próxima fala do Maddox. Erros: `INTERVIEW_BUSY` (ele ainda responde), `INTERVIEW_DONE`, `INTERVIEW_TOO_LONG`.",
            input: { ...base, ...maddoxInterviewMessageSchema.shape },
        },
        async ({ campaignId, kind, content }) => {
            const turn = await (await interviews()).sendInterviewMessage(campaignId, kind, maddoxInterviewMessageSchema.parse({ content }), userId)
            return (await sync()).runTurnSync(turn)
        },
    )

    registerCampaignTool(
        server,
        context,
        "retry_interview",
        { description: "Gera de novo a última fala do Maddox que falhou.", input: base },
        async ({ campaignId, kind }) => (await sync()).runTurnSync(await (await interviews()).retryInterviewTurn(campaignId, kind, userId)),
    )

    registerCampaignTool(
        server,
        context,
        "complete_interview",
        {
            description:
                "Conclui a entrevista depois da proposta do Maddox: consolida o cenário (ou o personagem e a ficha) pelo servidor e devolve o detalhe da campanha. Erros: `NO_PROPOSAL` (peça a síntese antes), `CONSOLIDATION_FAILED` (tente de novo).",
            input: base,
        },
        async ({ campaignId, kind }) => (await import("@/features/maddox/server/interview-consolidation")).completeInterview(campaignId, kind, userId),
    )

    const scores = () => import("@/features/maddox/server/interview-scores-service")
    registerCampaignTool(server, context, "roll_ability_scores", { description: "Card de atributos (método rolagem): rola o próximo valor (4d6, descarta o menor) no servidor.", input: base }, async ({ campaignId, kind }) => (await scores()).rollAbilityScore(campaignId, kind, userId))
    registerCampaignTool(server, context, "reset_ability_scores", { description: "Card de atributos: recomeça as rolagens.", input: base }, async ({ campaignId, kind }) => {
        await (await scores()).resetAbilityRolls(campaignId, kind, userId)
        return (await interviews()).getInterview(campaignId, kind, userId)
    })
    registerCampaignTool(
        server,
        context,
        "submit_ability_scores",
        { description: "Envia o card de atributos (`method` e os seis valores-base) e devolve a próxima fala do Maddox.", input: { ...base, ...maddoxAbilityScoresSubmitSchema.shape } },
        async ({ campaignId, kind, ...input }) => (await sync()).runTurnSync(await (await scores()).submitAbilityScores(campaignId, kind, maddoxAbilityScoresSubmitSchema.parse(input), userId)),
    )

    const hitPoints = () => import("@/features/maddox/server/interview-hit-points")
    registerCampaignTool(
        server,
        context,
        "roll_hit_points",
        { description: "Card de PV (níveis acima do 1º): rola o dado de vida do `nivel` indicado no servidor.", input: { ...base, ...maddoxHitPointRollSchema.shape } },
        async ({ campaignId, kind, nivel }) => (await hitPoints()).rollHitPoint(campaignId, kind, nivel, userId),
    )
    registerCampaignTool(
        server,
        context,
        "submit_hit_points",
        { description: "Envia o card de PV (`escolhas`: por nível, `media` ou `rolagem`) e devolve a próxima fala do Maddox.", input: { ...base, ...maddoxHitPointsSubmitSchema.shape } },
        async ({ campaignId, kind, escolhas }) => (await sync()).runTurnSync(await (await hitPoints()).submitHitPoints(campaignId, kind, maddoxHitPointsSubmitSchema.parse({ escolhas }), userId)),
    )
}
