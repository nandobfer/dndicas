import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import { MADDOX_ABILITY_METHODS } from "@/features/maddox/constants"
import { addMaddoxOpexSchema, approveMaddoxOpexDraftSchema, canAddMaddoxOpex, regenerateMaddoxOpexDraftSchema } from "@/features/maddox/opex-schemas"
import { registerCampaignTool, requirePermission, type CampaignMcpContext } from "./context"
import { compactGameState } from "./game-view"
import { campaignIdField, idField } from "./schemas"

/**
 * Personagens Opex pelo terminal (DND-28). Eles continuam decidindo pelo modelo do servidor (entrevista, vez na mesa,
 * subida de nível); o mestre do terminal narra o efeito das decisões deles como as de qualquer personagem.
 */
export function registerOpexTools(server: McpServer, context: CampaignMcpContext): void {
    const userId = context.auth.userId
    const opexInterview = () => import("@/features/maddox/server/opex-interview")
    const member = { campaignId: campaignIdField, memberId: idField("Id do membro Personagem Opex (get_campaign › members)") }

    registerCampaignTool(
        server,
        context,
        "add_opex_character",
        {
            description:
                "Adiciona um Personagem Opex (um companheiro jogado por IA do servidor) à campanha: `prompt` base opcional e `interviewMode` (`autonomous` = a entrevista dele corre sozinha; `live` = você aprova cada resposta). Exige a permissão de adicionar Personagens Opex (`maddox.opex`).",
            input: { campaignId: campaignIdField, ...addMaddoxOpexSchema.shape },
        },
        async ({ campaignId, ...input }) => {
            if (!canAddMaddoxOpex(context.auth.permissions)) requirePermission(context, "maddox.opex", "Você não tem permissão para adicionar Personagens Opex (`maddox.opex`).")
            return (await import("@/features/maddox/server/opex")).addOpexCharacter(campaignId, addMaddoxOpexSchema.parse(input), userId)
        },
    )

    registerCampaignTool(server, context, "remove_opex_character", { description: "Remove um Personagem Opex da campanha (o canal de memórias dele é arquivado).", input: member }, async ({ campaignId, memberId }) =>
        (await import("@/features/maddox/server/campaigns")).removeMember(campaignId, memberId, userId),
    )

    registerCampaignTool(server, context, "get_opex_interview", { description: "Entrevista do Personagem Opex: mensagens, o rascunho da próxima resposta dele (modo `live`) e a situação.", input: member, readOnly: true }, async ({ campaignId, memberId }) =>
        (await opexInterview()).getOpexInterview(campaignId, memberId, userId),
    )

    registerCampaignTool(
        server,
        context,
        "approve_opex_draft",
        {
            description: "Modo `live`: aprova o rascunho da resposta do Personagem Opex (vazio = como está; `content` = resposta editada; ou o card editado: `method` + `scores`, ou `escolhas` do PV) e devolve a próxima fala do Maddox.",
            input: {
                ...member,
                content: z.string().trim().min(1).max(4_000).optional().describe("Resposta editada"),
                method: z.enum(MADDOX_ABILITY_METHODS).optional().describe("Card de atributos: método"),
                scores: z.record(z.string(), z.number().int().min(1).max(30)).optional().describe("Card de atributos: os seis valores (strength, dexterity, constitution, intelligence, wisdom, charisma)"),
                escolhas: z.record(z.string(), z.enum(["media", "rolagem"])).optional().describe("Card de PV: por nível"),
            },
        },
        async ({ campaignId, memberId, content, method, scores, escolhas }) => {
            const body = method ? { method, scores } : escolhas ? { escolhas } : content ? { content } : {}
            const { turn, after } = await (await opexInterview()).approveOpexDraft(campaignId, memberId, approveMaddoxOpexDraftSchema.parse(body), userId)
            return (await import("@/features/maddox/server/interview-sync")).runTurnSync(turn, after)
        },
    )

    registerCampaignTool(
        server,
        context,
        "regenerate_opex_draft",
        { description: "Modo `live`: pede outro rascunho da resposta do Personagem Opex (com `orientacao` opcional).", input: { ...member, ...regenerateMaddoxOpexDraftSchema.shape } },
        async ({ campaignId, memberId, orientacao }) => (await opexInterview()).regenerateOpexDraft(campaignId, memberId, orientacao || null, userId),
    )

    registerCampaignTool(server, context, "retry_opex_interview", { description: "Tenta de novo a entrevista do Personagem Opex que falhou.", input: member }, async ({ campaignId, memberId }) => (await opexInterview()).retryOpexInterview(campaignId, memberId, userId))

    registerCampaignTool(server, context, "complete_opex_interview", { description: "Conclui a entrevista do Personagem Opex (consolida o personagem e a ficha pelo servidor).", input: member }, async ({ campaignId, memberId }) =>
        (await opexInterview()).completeOpexInterview(campaignId, memberId, userId),
    )

    registerCampaignTool(server, context, "retry_opex_action", { description: "Na mesa: o Personagem Opex parou com falha na vez dele; tenta de novo.", input: member }, async ({ campaignId, memberId }) => {
        await (await import("@/features/maddox/server/opex")).retryOpexTableAction(campaignId, memberId, userId)
        return compactGameState(await (await import("@/features/maddox/server/game")).getGameState(campaignId, userId), userId)
    })

    registerCampaignTool(server, context, "skip_opex_action", { description: "Na mesa: pula a vez do Personagem Opex parado com falha.", input: member }, async ({ campaignId, memberId }) => {
        await (await import("@/features/maddox/server/opex")).skipOpexTableAction(campaignId, memberId, userId)
        return compactGameState(await (await import("@/features/maddox/server/game")).getGameState(campaignId, userId), userId)
    })
}
