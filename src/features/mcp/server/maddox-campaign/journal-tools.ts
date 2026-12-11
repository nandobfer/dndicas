import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { DomainError } from "@/lib/api/route"
import { maddoxJournalMemoriesSchema, maddoxJournalNpcsSchema, maddoxJournalSearchSchema } from "@/features/maddox/journal-schemas"
import { registerCampaignTool, type CampaignMcpContext } from "./context"
import { campaignIdField, idField } from "./schemas"

/**
 * Diário da campanha pelo terminal (DND-28): a mesma visão de jogador da web (`journal.ts`) — só NPCs e memórias com
 * visibilidade dos jogadores, sem `masterNotes`. O mestre lê o estado completo pelas ferramentas da tarefa do mestre.
 */
export function registerJournalTools(server: McpServer, context: CampaignMcpContext): void {
    const userId = context.auth.userId
    const journal = () => import("@/features/maddox/server/journal")

    registerCampaignTool(
        server,
        context,
        "get_campaign_diary",
        {
            description:
                "Diário da campanha (visão dos jogadores): cenário, situação atual, missões ativas, contadores e capítulos. Com `kind` (local, missao, evento…), lista as anotações daquele tipo, paginadas por `cursor` (de `nextCursor`).",
            input: { campaignId: campaignIdField, kind: maddoxJournalMemoriesSchema.shape.kind.optional(), status: maddoxJournalMemoriesSchema.shape.status, cursor: maddoxJournalMemoriesSchema.shape.cursor },
            readOnly: true,
        },
        async ({ campaignId, kind, status, cursor }) => {
            const service = await journal()
            if (kind) return service.listJournalMemories(campaignId, { kind, status, cursor }, userId)
            const [summary, chapters] = await Promise.all([service.getJournalSummary(campaignId, userId), service.listJournalChapters(campaignId, userId)])
            const { maddoxAvatarUrl, canManageOpexNpcs, ...rest } = summary
            void maddoxAvatarUrl
            void canManageOpexNpcs
            return { ...rest, chapters: chapters.items }
        },
    )

    registerCampaignTool(
        server,
        context,
        "search_campaign_history",
        { description: "Busca no histórico da campanha (mesa, NPCs e anotações dos jogadores), sem diferenciar acentos e maiúsculas.", input: { campaignId: campaignIdField, ...maddoxJournalSearchSchema.shape }, readOnly: true },
        async ({ campaignId, q }) => (await journal()).searchJournal(campaignId, { q }, userId),
    )

    registerCampaignTool(server, context, "get_party", { description: "O grupo: personagens com o perfil público e o estado atual divulgado.", input: { campaignId: campaignIdField }, readOnly: true }, async ({ campaignId }) => ({
        items: await (await journal()).listJournalParty(campaignId, userId),
    }))

    registerCampaignTool(
        server,
        context,
        "list_known_npcs",
        { description: "NPCs que os jogadores conhecem (do mais recente ao mais antigo), paginados por `cursor`. (Na tarefa do mestre, `list_npcs`/`get_npc` leem a visão completa do mestre.)", input: { campaignId: campaignIdField, ...maddoxJournalNpcsSchema.shape }, readOnly: true },
        async ({ campaignId, cursor }) => (await journal()).listJournalNpcs(campaignId, { cursor }, userId),
    )

    registerCampaignTool(
        server,
        context,
        "get_known_npc",
        { description: "Um NPC conhecido dos jogadores (descrição pública, situação).", input: { campaignId: campaignIdField, npcId: idField("Id do NPC (list_known_npcs)") }, readOnly: true },
        async ({ campaignId, npcId }) => {
            const service = await journal()
            let cursor: string | undefined
            for (let page = 0; page < 20; page++) {
                const result = await service.listJournalNpcs(campaignId, { cursor }, userId)
                const found = result.items.find((item) => item.id === npcId)
                if (found) return found
                if (!result.nextCursor) break
                cursor = result.nextCursor
            }
            throw new DomainError(404, "NPC não encontrado entre os que os jogadores conhecem.", "NOT_FOUND")
        },
    )
}
