import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import { maddoxGameActionSchema, maddoxTalkSchema } from "@/features/maddox/game-schemas"
import { registerCampaignTool, type CampaignMcpContext } from "./context"
import { actionableFor, compactGameState, compactMessage } from "./game-view"
import { campaignIdField, idField, waitSecondsField } from "./schemas"

/** Mesa do jogador pelo terminal (DND-28): estado com espera, mensagens, declarações, conversa com o mestre e testes. */
export function registerGameTools(server: McpServer, context: CampaignMcpContext): void {
    const userId = context.auth.userId
    const game = () => import("@/features/maddox/server/game")

    registerCampaignTool(
        server,
        context,
        "get_game",
        {
            description:
                "Estado da mesa: turno e fase, o mestre (servidor ou o terminal) e se há tarefa do mestre aberta, as últimas mensagens, os seus testes e rolagens pendentes, a vez no combate e `next` (o que fazer agora). Também reavalia o turno (como o `check` da web). Com `waitSeconds`, espera (até 60 s) por algo para você fazer — nova narração, sua vez, teste pedido, tarefa do mestre — antes de responder.",
            input: { campaignId: campaignIdField, waitSeconds: waitSecondsField },
            readOnly: true,
        },
        async ({ campaignId, waitSeconds }) => {
            const { checkTurn, getGameState } = await game()
            // Inscreve antes de ler: uma publicação entre a leitura e a espera acorda a espera (sem perder a narração).
            const { subscribeCampaignChange } = await import("@/features/maddox/server/game-waiters")
            const change = subscribeCampaignChange(campaignId, waitSeconds ?? 0)
            let state = await checkTurn(campaignId, userId)
            if (!waitSeconds || actionableFor(state)) {
                change.cancel()
                return compactGameState(state, userId)
            }
            await change.promise
            // Relê sempre no fim da espera (mudança ou prazo).
            state = await getGameState(campaignId, userId)
            return compactGameState(state, userId)
        },
    )

    registerCampaignTool(
        server,
        context,
        "get_game_messages",
        {
            description: "Mensagens anteriores da mesa (paginação): passe `before` = o `oldestMessageId` de get_game (ou desta mesma ferramenta).",
            input: { campaignId: campaignIdField, before: idField("Id da mensagem mais antiga que você já tem") },
            readOnly: true,
        },
        async ({ campaignId, before }) => {
            const page = await (await game()).listGameMessages(campaignId, before, userId)
            return { messages: page.messages.map(compactMessage), hasMore: page.hasMore, oldestMessageId: page.messages[0]?.id ?? null }
        },
    )

    const declarationShape = (maddoxGameActionSchema.options[0] as unknown as z.ZodObject<{ content: z.ZodString }>).shape
    registerCampaignTool(
        server,
        context,
        "declare_action",
        {
            description:
                "Declara a ação do seu personagem no turno dos jogadores (intenção, ação ou fala, em primeira pessoa do personagem). Nos rigores Rigoroso e Fiel ao D&D o servidor valida a ação antes de gravar (409 `ACTION_INVALID` com o motivo). Erros: `MASTER_TURN` (o mestre está narrando), `ALREADY_DECLARED`, `NEXT_TURN`, `INTERVIEW_REQUIRED`. Para falar com o mestre fora da cena, use talk_to_master.",
            input: { campaignId: campaignIdField, content: declarationShape.content },
        },
        async ({ campaignId, content }) => compactGameState(await (await game()).submitGameAction(campaignId, maddoxGameActionSchema.parse({ kind: "declaration", content }), userId), userId),
    )

    registerCampaignTool(
        server,
        context,
        "pass_turn",
        {
            description: "\"Não fazer nada\" neste turno dos jogadores (no combate tático, encerra a vez do seu personagem).",
            input: { campaignId: campaignIdField },
        },
        async ({ campaignId }) => compactGameState(await (await game()).submitGameAction(campaignId, { kind: "pass" }, userId), userId),
    )

    registerCampaignTool(
        server,
        context,
        "talk_to_master",
        {
            description:
                "\"Conversar com o Mestre\": fala fora da cena (pergunta, lembrete, correção de ficha ou de um teste). Vale em qualquer fase com a campanha em andamento. Com o mestre no terminal, vira uma tarefa `answer` em get_master_task.",
            input: { campaignId: campaignIdField, ...maddoxTalkSchema.shape },
        },
        async ({ campaignId, texto }) => {
            const { submitTalk } = await import("@/features/maddox/server/reminders")
            return compactGameState(await submitTalk(campaignId, maddoxTalkSchema.parse({ texto }), userId), userId)
        },
    )

    registerCampaignTool(
        server,
        context,
        "skip_player",
        {
            description: "Registra \"não fez nada\" no lugar de um Personagem Opex parado neste turno (no combate, pula a vez dele). `memberId` vem de get_game (participants).",
            input: { campaignId: campaignIdField, memberId: idField("Id do membro (Personagem Opex)") },
        },
        async ({ campaignId, memberId }) => compactGameState(await (await game()).skipPlayer(campaignId, { memberId }, userId), userId),
    )

    registerCampaignTool(
        server,
        context,
        "list_pending_checks",
        {
            description: "Os testes (perícia, atributo, salvaguarda) que o mestre pediu e que o seu personagem ainda precisa rolar, com a CD (se visível) e o motivo.",
            input: { campaignId: campaignIdField },
            readOnly: true,
        },
        async ({ campaignId }) => {
            const state = await (await game()).getGameState(campaignId, userId)
            const mine = state.turn.pendingChecks.filter((check) => check.memberId === state.me.memberId).map((check) => check.checkId)
            const cards = state.messages.filter((message) => message.kind === "check" && mine.includes(message.id))
            return { checks: cards.map((message) => ({ checkId: message.id, characterName: message.characterName, check: message.check })) }
        },
    )

    registerCampaignTool(
        server,
        context,
        "roll_check",
        {
            description: "Rola um teste pendente do seu personagem. O servidor rola o d20 com o modificador da ficha, a vantagem/desvantagem e os efeitos ativos: você não envia dados.",
            input: { campaignId: campaignIdField, checkId: idField("Id do teste (de list_pending_checks)") },
        },
        async ({ campaignId, checkId }) => {
            const { rollCheck } = await import("@/features/maddox/server/game-checks")
            const { roll, state } = await rollCheck(campaignId, checkId, userId)
            return { roll, game: compactGameState(state, userId) }
        },
    )

    registerCampaignTool(
        server,
        context,
        "request_scene_image_manual",
        {
            description: "Pede uma imagem da cena atual ao servidor (só com o modelo de imagem configurado e as imagens ligadas na campanha). Sem configuração, a campanha segue sem imagem.",
            input: { campaignId: campaignIdField },
        },
        async ({ campaignId }) => {
            const [{ assertMemberCanPlay }, { requestManualSceneImage }] = await Promise.all([import("@/features/maddox/server/campaigns"), import("@/features/maddox/server/scene-images")])
            await assertMemberCanPlay(campaignId, userId)
            return requestManualSceneImage(campaignId, userId)
        },
    )

    registerCampaignTool(
        server,
        context,
        "request_npc_portrait",
        {
            description: "Pede o retrato de um NPC conhecido (id de get_game › npcs), quando o modelo de imagem está configurado.",
            input: { campaignId: campaignIdField, npcId: idField("Id do NPC") },
        },
        async ({ campaignId, npcId }) => {
            const [{ assertMemberCanPlay }, { requestNpcPortrait }] = await Promise.all([import("@/features/maddox/server/campaigns"), import("@/features/maddox/server/scene-images")])
            await assertMemberCanPlay(campaignId, userId)
            return requestNpcPortrait(campaignId, npcId, userId)
        },
    )

    registerCampaignTool(
        server,
        context,
        "retry_level_up",
        {
            description: "Pede ao Personagem Opex que decida de novo um degrau de subida de nível que falhou (id em get_game › me.levelUps).",
            input: { campaignId: campaignIdField, stepId: idField("Id do degrau de subida de nível") },
        },
        async ({ campaignId, stepId }) => compactGameState(await (await import("@/features/maddox/server/level-up-opex")).retryOpexLevelUp(campaignId, stepId, userId), userId),
    )
}
