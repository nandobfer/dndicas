import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"
import type { CampaignMcpContext } from "./context"
import { MASTER_GUIDE, PLAYER_GUIDE } from "./guide"

/** Prompts do MCP das campanhas (DND-28): o mesmo conteúdo de `get_started` e de `get_master_task`. */
export function registerCampaignPrompts(server: McpServer, context: CampaignMcpContext): void {
    server.registerPrompt(
        "maddox_player_guide",
        { title: "Guia: jogar Maddox pelo terminal", description: "Como criar a campanha, fazer as entrevistas e jogar sozinho pelo terminal, com a IA deste terminal como mestre." },
        () => ({ messages: [{ role: "user", content: { type: "text", text: PLAYER_GUIDE } }] }),
    )

    server.registerPrompt(
        "maddox_master",
        {
            title: "Mestre Maddox (tarefa atual)",
            description: "Como agir como o mestre da campanha. Com `campaignId`, inclui as instruções e o texto da tarefa do mestre aberta (sem arrendá-la; para trabalhar nela, use get_master_task).",
            argsSchema: { campaignId: z.string().optional() },
        },
        async ({ campaignId }) => {
            let task = ""
            if (campaignId) {
                try {
                    const { assertSingleplayerOwner } = await import("@/features/maddox/server/harness-seat")
                    await assertSingleplayerOwner(campaignId, context.auth.userId)
                    const { MaddoxHarnessTaskModel } = await import("@/features/maddox/models")
                    const open = await MaddoxHarnessTaskModel.findOne({ campaignId, status: { $in: ["pending", "leased"] } })
                        .sort({ createdAt: 1 })
                        .select("kind instructions prompt")
                        .lean<{ kind: string; instructions: string; prompt: string }>()
                    task = open ? `\n\n# Tarefa aberta (${open.kind})\n\n${open.instructions}\n\n---\n\n${open.prompt}` : "\n\n(Nenhuma tarefa do mestre aberta agora.)"
                } catch (error) {
                    task = `\n\n(${error instanceof Error ? error.message : "Campanha indisponível."})`
                }
            }
            return { messages: [{ role: "user", content: { type: "text", text: `${MASTER_GUIDE}${task}` } }] }
        },
    )
}
