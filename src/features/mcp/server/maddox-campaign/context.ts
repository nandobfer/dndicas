import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { z } from "zod"
import { DomainError } from "@/lib/api/route"
import { loggerFor } from "@/lib/logger"
import { withAuditOrigin } from "@/lib/db/audit-origin"
import type { McpAuthContext } from "@/features/mcp/server/mcp-auth-service"
import { MaddoxToolError } from "@/features/maddox/server/master-tools"
import { MaddoxCatalogToolError } from "@/features/maddox/server/catalog-tools"

/**
 * Contexto do MCP das campanhas (`dndicas-campanhas`, DND-28): o usuário do token pessoal, a guarda singleplayer, o sinal do
 * terminal (presença e prazo da reversão), a auditoria `via: "mcp"` e os erros pt-BR com o código de máquina.
 */

const log = loggerFor({ module: "mcp", feature: "maddox-campaign" })

export interface CampaignMcpContext {
    auth: McpAuthContext
    /** Token mascarado (`dndicas_mcp_…abcd`) para a auditoria. */
    maskedToken: string | null
}

export type ToolResult = {
    content: { type: "text"; text: string }[]
    structuredContent?: Record<string, unknown>
    isError?: boolean
}

export function jsonResult(data: unknown): ToolResult {
    const structured = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : { result: data }
    return { content: [{ type: "text", text: JSON.stringify(structured, null, 2) }], structuredContent: structured }
}

export function errorResult(code: string, message: string, status?: number): ToolResult {
    const error = { code, message, ...(status ? { status } : {}) }
    return { content: [{ type: "text", text: JSON.stringify({ error }, null, 2) }], structuredContent: { error }, isError: true }
}

/** Converte a falha em `{ error: { code, message } }` pt-BR (sem stack nem detalhe técnico). */
export function toErrorResult(error: unknown): ToolResult {
    if (error instanceof DomainError) return errorResult(error.code ?? "ERROR", error.message, error.status)
    if (error instanceof MaddoxToolError || error instanceof MaddoxCatalogToolError) return errorResult("TOOL_ERROR", error.message)
    log.warn({ err: error instanceof Error ? error.message : String(error) }, "[mcp] falha numa ferramenta das campanhas")
    return errorResult("INTERNAL_ERROR", "Não foi possível concluir a operação agora. Tente de novo em instantes.")
}

export interface CampaignToolConfig<Shape extends z.ZodRawShape> {
    title?: string
    description: string
    input: Shape
    readOnly?: boolean
    /**
     * A ferramenta opera uma campanha (`campaignId`): aplica a guarda singleplayer, marca a presença pelo terminal e renova
     * o sinal do mestre. Padrão: `true` quando o input tem `campaignId`.
     */
    campaign?: boolean
}

/**
 * Registra uma ferramenta: roda dentro da chamada do terminal (`runInMcpCall`) e da origem de auditoria; erros viram
 * `isError` em pt-BR.
 */
export function registerCampaignTool<Shape extends z.ZodRawShape>(server: McpServer, context: CampaignMcpContext, name: string, config: CampaignToolConfig<Shape>, handler: (args: z.infer<z.ZodObject<Shape>>) => Promise<unknown>): void {
    const withCampaign = config.campaign ?? "campaignId" in config.input
    server.registerTool(
        name,
        {
            title: config.title ?? name,
            description: config.description,
            inputSchema: config.input,
            annotations: { readOnlyHint: Boolean(config.readOnly), openWorldHint: false },
        },
        (async (args: Record<string, unknown>) => {
            const { runInMcpCall } = await import("@/features/maddox/server/run-context")
            return runInMcpCall(context.auth.userId, () =>
                withAuditOrigin({ via: "mcp", token: context.maskedToken }, async () => {
                    try {
                        if (withCampaign) await touchCampaign(context, String(args.campaignId ?? ""))
                        return jsonResult(await handler(args as z.infer<z.ZodObject<Shape>>))
                    } catch (error) {
                        return toErrorResult(error)
                    }
                }),
            )
        }) as never,
    )
}

/** Guarda singleplayer + sinal do terminal (presença e prazo da reversão). */
export async function touchCampaign(context: CampaignMcpContext, campaignId: string): Promise<void> {
    const [{ assertSingleplayerOwner, touchMasterSeat }, { markMcpPresence }, { enforceHarnessDeadline }] = await Promise.all([
        import("@/features/maddox/server/harness-seat"),
        import("@/features/maddox/server/mcp-presence"),
        import("@/features/maddox/server/harness-tasks"),
    ])
    await assertSingleplayerOwner(campaignId, context.auth.userId)
    // O prazo da reversão é conferido ANTES de renovar o sinal: a primeira chamada depois dos 10 minutos não segura a tarefa.
    await enforceHarnessDeadline(campaignId)
    if (markMcpPresence(campaignId, context.auth.userId)) {
        // Entrou agora pelo terminal: a mesa web atualiza a presença (contador e situação do assento).
        const [{ publishGameChanged }, { Types }] = await Promise.all([import("@/features/maddox/server/game"), import("mongoose")])
        await publishGameChanged(new Types.ObjectId(campaignId))
    }
    await touchMasterSeat(campaignId, context.auth.userId)
}

/** Exige uma permissão além de `maddox.play` (ex.: `maddox.opex`). */
export function requirePermission(context: CampaignMcpContext, key: string, message: string): void {
    if (context.auth.permissions.includes("*") || context.auth.permissions.includes(key)) return
    throw new DomainError(403, message, "FORBIDDEN")
}
