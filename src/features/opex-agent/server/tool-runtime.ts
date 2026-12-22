import { dynamicTool, type ToolSet } from "ai"
import { loggerFor } from "@/lib/logger"
import type { OpexConfirmationDto } from "../types"
import { toolErrorMessage, type OpexTool, type OpexToolContext } from "./tools/define"
import { needsConfirmation } from "./tools/registry"
import { OPEX_TOOL_EXECUTE, isOpexMetaTool } from "../dynamic-tools"
import type { OpexDynamicTurn } from "./dynamic-tools"

/** Saída de ferramenta enviada ao modelo (o resto é cortado com aviso). */
export const MAX_TOOL_OUTPUT_CHARS = 30_000
/** Entrada/saída guardadas para exibição no card. */
export const MAX_TOOL_DISPLAY_CHARS = 6000

const log = loggerFor({ module: "opex-agent" })

export function stringifyForDisplay(value: unknown, max = MAX_TOOL_DISPLAY_CHARS): string | null {
    if (value === undefined) return null
    let text: string
    try {
        text = typeof value === "string" ? value : JSON.stringify(value, null, 2)
    } catch {
        text = String(value)
    }
    if (text === undefined) return null
    return text.length > max ? `${text.slice(0, max)}\n…(+${(text.length - max).toLocaleString("pt-BR")} caracteres)` : text
}

/** Resultado grande vira um texto cortado (o modelo é avisado para refinar a consulta). */
export function compactToolOutput(value: unknown): unknown {
    const json = JSON.stringify(value ?? null) ?? "null"
    if (json.length <= MAX_TOOL_OUTPUT_CHARS) return value ?? null
    return {
        truncated: true,
        note: `Resultado com ${json.length.toLocaleString("pt-BR")} caracteres cortado em ${MAX_TOOL_OUTPUT_CHARS.toLocaleString("pt-BR")}: use filtros ou limites menores para ver o resto.`,
        partialJson: json.slice(0, MAX_TOOL_OUTPUT_CHARS),
    }
}

export interface ToolRuntimeHooks {
    /** Grava a ação pendente e devolve o card de confirmação. */
    requestConfirmation: (tool: OpexTool, input: unknown, toolCallId: string) => Promise<OpexConfirmationDto>
    /**
     * Revalida o acesso à ferramenta **imediatamente antes** de executar ou pedir confirmação:
     * no portal, relê a configuração do cliente e o papel do usuário (desligar no meio do turno vale
     * na hora). Ausente = confia no catálogo montado no início do turno (dono).
     */
    authorize?: (tool: OpexTool, input: unknown) => Promise<void>
}

export interface ToolRuntime {
    tools: ToolSet
    /** Confirmações pedidas neste turno, por chamada. */
    confirmations: Map<string, OpexConfirmationDto>
    durations: Map<string, number>
    /** Chamadas que chegaram ao `execute`; o erro de uma chamada da proxy fora daqui é do envelope. */
    executed: Set<string>
}

/**
 * Converte as ferramentas do registro em ferramentas da AI SDK (execução no servidor do app).
 * `confirmationOverrides`: ajuste por ferramenta (dono); vazio = só as destrutivas pedem confirmação.
 * Com `dynamic`, vão ao modelo o núcleo e as meta-ferramentas; a proxy executa a ferramenta real pelo mesmo caminho.
 */
export function buildToolRuntime(list: readonly OpexTool[], context: OpexToolContext, confirmationOverrides: Readonly<Record<string, boolean>>, hooks: ToolRuntimeHooks, dynamic: OpexDynamicTurn | null = null): ToolRuntime {
    const confirmations = new Map<string, OpexConfirmationDto>()
    const durations = new Map<string, number>()
    const executed = new Set<string>()
    const tools: ToolSet = {}

    /** Caminho único da chamada direta e da proxy, sempre com a ferramenta e a entrada reais. */
    const run = async (def: OpexTool, input: unknown, toolCallId: string, signal: AbortSignal | undefined) => {
        const startedAt = Date.now()
        try {
            if (!isOpexMetaTool(def.name)) {
                await hooks.authorize?.(def, def.input.parse(input))
                if (needsConfirmation(def, confirmationOverrides)) {
                    const confirmation = await hooks.requestConfirmation(def, input, toolCallId)
                    confirmations.set(toolCallId, confirmation)
                    return {
                        status: "confirmation_required",
                        actionId: confirmation.actionId,
                        summary: confirmation.summary,
                        instruction: "A ação NÃO foi executada: aguarda o usuário clicar em Confirmar ou Cancelar no chat. Diga em uma frase o que será feito e encerre a resposta.",
                    }
                }
            }
            return compactToolOutput(await def.execute(def.input.parse(input), { ...context, signal: signal ?? context.signal }))
        } catch (error) {
            const message = toolErrorMessage(error)
            log.info({ tool: def.name, sessionId: context.sessionId, err: message }, "[opex] ferramenta falhou")
            throw new Error(message)
        } finally {
            durations.set(toolCallId, Date.now() - startedAt)
        }
    }

    for (const def of dynamic?.tools ?? list) {
        tools[def.name] = dynamicTool({
            description: def.description,
            inputSchema: def.input,
            execute: async (input: unknown, options) => {
                executed.add(options.toolCallId)
                if (dynamic && def.name === OPEX_TOOL_EXECUTE) {
                    const call = dynamic.prepareCall(input)
                    return call.ok ? run(call.tool, call.args, options.toolCallId, options.abortSignal) : call.output
                }
                return run(def, input, options.toolCallId, options.abortSignal)
            },
        })
    }
    return { tools, confirmations, durations, executed }
}
