import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { registerCampaignTool, type CampaignMcpContext } from "./context"
import { campaignIdField } from "./schemas"

/**
 * Personagem pelo terminal (DND-28). O nome e o perfil saem da entrevista de personagem (não há edição avulsa); o retrato é
 * gerado ao concluir a entrevista e pode ser pedido de novo. A ficha D&D é só leitura (editar a ficha fica na web).
 */
export function registerCharacterTools(server: McpServer, context: CampaignMcpContext): void {
    const userId = context.auth.userId
    const detail = async (campaignId: string) => (await import("@/features/maddox/server/campaigns")).getCampaignDetail(campaignId, userId)

    registerCampaignTool(
        server,
        context,
        "get_my_character",
        {
            description: "O seu personagem nesta campanha: nome e perfil combinados na entrevista, situação da entrevista (`interviewStatus`), retrato e a ficha D&D ligada (`sheetSlug`). Sem personagem ainda: comece a entrevista com `start_interview` kind `character`.",
            input: { campaignId: campaignIdField },
            readOnly: true,
        },
        async ({ campaignId }) => {
            const campaign = await detail(campaignId)
            return { character: campaign.myCharacter, ready: campaign.members.find((member) => member.userId === userId)?.ready ?? false }
        },
    )

    registerCampaignTool(
        server,
        context,
        "set_character_portrait",
        {
            description: "Pede de novo o retrato do seu personagem (gerado pelo servidor quando o modelo de imagem está configurado). Só depois de concluir a entrevista de personagem.",
            input: { campaignId: campaignIdField },
        },
        async ({ campaignId }) => (await import("@/features/maddox/server/character-portrait")).retryCharacterPortrait(campaignId, userId),
    )

    registerCampaignTool(
        server,
        context,
        "list_campaign_characters",
        {
            description: "Personagens da mesa (o seu e os Personagens Opex) com o perfil público e se estão prontos para jogar. NPCs conhecidos: list_known_npcs.",
            input: { campaignId: campaignIdField },
            readOnly: true,
        },
        async ({ campaignId }) => {
            const campaign = await detail(campaignId)
            return { characters: campaign.members.map((member) => ({ memberId: member.id, kind: member.kind ?? "human", opexStatus: member.opex?.status ?? null, ready: member.ready, character: member.character })) }
        },
    )

    registerCampaignTool(
        server,
        context,
        "get_my_sheet",
        {
            description: "Lê a ficha D&D (atributos, PV, CA, itens, magias, traços, talentos, ataques) do seu personagem ou, com `characterId`, de um Personagem Opex da sua campanha. Só leitura.",
            input: { campaignId: campaignIdField, characterId: z.string().trim().max(64).optional().describe("Id do personagem (padrão: o seu)") },
            readOnly: true,
        },
        async ({ campaignId, characterId }) => {
            const campaign = await detail(campaignId)
            const member = characterId ? campaign.members.find((item) => item.character?.id === characterId) : campaign.members.find((item) => item.userId === userId)
            if (!member?.character) throw new DomainError(404, "Personagem não encontrado nesta campanha.", "NOT_FOUND")
            const { MaddoxCharacterModel } = await import("@/features/maddox/models")
            const character = await MaddoxCharacterModel.findById(member.character.id).select("sheetId").lean<{ sheetId?: unknown }>()
            if (!character?.sheetId) throw new DomainError(404, "Este personagem ainda não tem ficha D&D (a entrevista cria a ficha nos graus com ficha).", "SHEET_NOT_FOUND")
            const { getSheetById } = await import("@/features/character-sheets/api/character-sheets-service")
            const sheet = await getSheetById(String(character.sheetId))
            if (!sheet) throw new DomainError(404, "Ficha não encontrada.", "SHEET_NOT_FOUND")
            return { characterName: member.character.name, sheet }
        },
    )
}
