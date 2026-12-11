import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { maddoxCombatActionSchema, maddoxCombatAdjustmentSchema, maddoxCombatPrepAnswerSchema, maddoxEndCombatTurnSchema, maddoxReactionChoiceSchema, maddoxSneakChoiceSchema } from "@/features/maddox/combat-schemas"
import { registerCampaignTool, type CampaignMcpContext } from "./context"
import { compactGameState } from "./game-view"
import { campaignIdField, idField } from "./schemas"

/**
 * Combate tático do lado do jogador pelo terminal (DND-28): as mesmas opções da mesa web (motor do Maddox 7). As regras,
 * os dados e o dano são do servidor; o jogador só escolhe.
 */
export function registerCombatTools(server: McpServer, context: CampaignMcpContext): void {
    const userId = context.auth.userId
    const actions = () => import("@/features/maddox/server/tactical-actions")

    registerCampaignTool(
        server,
        context,
        "get_combat_state",
        {
            description:
                "Combate em andamento: ordem de iniciativa, PV/condições visíveis, de quem é a vez e, na vez do seu personagem, as opções de Ação, Ação bônus e reações (com os ids para combat_action), as ações pendentes de rolagem e a preparação da sua ficha (perguntas da preparação para answer_combat_prep).",
            input: { campaignId: campaignIdField },
            readOnly: true,
        },
        async ({ campaignId }) => {
            const game = await (await import("@/features/maddox/server/game")).getGameState(campaignId, userId)
            return { combat: game.combat, myCombat: game.me.combat, combatActor: game.turn.combatActor ?? null, pendingCombat: game.turn.pendingCombat ?? [], turn: { number: game.turn.number, phase: game.turn.phase } }
        },
    )

    registerCampaignTool(
        server,
        context,
        "combat_action",
        {
            description:
                "Usa uma opção na vez do seu personagem: `economy` (action|bonus), `optionId` (de get_combat_state), `targets` (ids dos alvos), `spellLevel`, `skill`, `freeText` (\"Outra ação\") ou preparar (`readyOptionId` + `readyTrigger`). O servidor resolve ataque, salvaguarda e dano; depois role com roll_combat_action quando a ação pedir.",
            input: { campaignId: campaignIdField, ...maddoxCombatActionSchema.shape },
        },
        async ({ campaignId, ...input }) => compactGameState(await (await actions()).submitCombatAction(campaignId, maddoxCombatActionSchema.parse(input), userId), userId),
    )

    registerCampaignTool(
        server,
        context,
        "roll_combat_action",
        {
            description: "Rola a ação de combate pendente do seu personagem (ataque, dano): o servidor rola com os modificadores da ficha.",
            input: { campaignId: campaignIdField, actionId: idField("Id da ação pendente (card de ação)") },
        },
        async ({ campaignId, actionId }) => {
            const { roll, state: game } = await (await actions()).rollCombatAction(campaignId, actionId, userId)
            return { roll, game: compactGameState(game, userId) }
        },
    )

    registerCampaignTool(
        server,
        context,
        "choose_sneak_attack",
        {
            description: "Depois do acerto, decide somar (`add: true`) ou não o ataque furtivo ao dano da ação.",
            input: { campaignId: campaignIdField, actionId: idField("Id da ação"), ...maddoxSneakChoiceSchema.shape },
        },
        async ({ campaignId, actionId, add }) => compactGameState(await (await actions()).chooseSneakAttack(campaignId, actionId, add, userId), userId),
    )

    registerCampaignTool(
        server,
        context,
        "cancel_combat_action",
        {
            description: "Cancela uma ação de combate do seu personagem que ainda não foi rolada.",
            input: { campaignId: campaignIdField, actionId: idField("Id da ação") },
        },
        async ({ campaignId, actionId }) => compactGameState(await (await actions()).cancelCombatAction(campaignId, actionId, userId), userId),
    )

    registerCampaignTool(
        server,
        context,
        "roll_combat_roll",
        {
            description: "Rola um dado pedido no combate (iniciativa, salvaguarda, dano pedido pelo mestre, teste de morte): o servidor rola.",
            input: { campaignId: campaignIdField, rollId: idField("Id da rolagem pendente (pendingCombat)") },
        },
        async ({ campaignId, rollId }) => {
            const { roll, state: game } = await (await actions()).rollCombatRoll(campaignId, rollId, userId)
            return { roll, game: compactGameState(game, userId) }
        },
    )

    registerCampaignTool(
        server,
        context,
        "decide_reaction",
        {
            description: "Responde a uma janela de reação oferecida ao seu personagem (`escolha` = o id da reação ou `nenhuma`).",
            input: { campaignId: campaignIdField, reactionId: idField("Id da janela de reação"), ...maddoxReactionChoiceSchema.shape },
        },
        async ({ campaignId, reactionId, escolha }) => compactGameState(await (await import("@/features/maddox/server/combat-reactions")).decideReaction(campaignId, reactionId, escolha, userId), userId),
    )

    registerCampaignTool(
        server,
        context,
        "end_combat_turn",
        {
            description: "Encerra a vez do seu personagem no combate (opcional: `movimento`, para onde ele se move).",
            input: { campaignId: campaignIdField, ...maddoxEndCombatTurnSchema.shape },
        },
        async ({ campaignId, ...input }) => compactGameState(await (await actions()).endCombatTurn(campaignId, maddoxEndCombatTurnSchema.parse(input), userId), userId),
    )

    registerCampaignTool(
        server,
        context,
        "request_combat_adjustment",
        {
            description: "Pede ao mestre o ajuste de uma opção de combate que parece errada pela ficha (cite a regra). O mestre examina pelo catálogo e aceita ou recusa com o motivo.",
            input: { campaignId: campaignIdField, ...maddoxCombatAdjustmentSchema.shape },
        },
        async ({ campaignId, ...input }) => compactGameState(await (await import("@/features/maddox/server/combat-adjustments")).requestCombatAdjustment(campaignId, maddoxCombatAdjustmentSchema.parse(input), userId), userId),
    )

    const prep = () => import("@/features/maddox/server/combat-prep")
    registerCampaignTool(
        server,
        context,
        "answer_combat_prep",
        {
            description: "Responde à pergunta da preparação da sua ficha para o combate (escolha que só o jogador faz, ex.: atributo de conjuração).",
            input: { campaignId: campaignIdField, prepId: idField("Id da preparação"), ...maddoxCombatPrepAnswerSchema.shape },
        },
        async ({ campaignId, prepId, text }) => (await prep()).answerCombatPrep(campaignId, prepId, text, userId),
    )

    for (const [name, action, description] of [
        ["retry_combat_prep", "retryCombatPrep", "Tenta de novo a preparação de uma ficha que falhou."],
        ["restart_combat_prep", "restartCombatPrep", "Recomeça a preparação de uma ficha (dono)."],
        ["skip_combat_prep", "skipCombatPrep", "Pula a preparação de uma ficha: o combate segue com as opções calculadas pelo servidor."],
    ] as const) {
        registerCampaignTool(server, context, name, { description, input: { campaignId: campaignIdField, prepId: idField("Id da preparação") } }, async ({ campaignId, prepId }) => (await prep())[action](campaignId, prepId, userId))
    }
}
