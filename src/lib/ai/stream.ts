import type { ModelMessage } from "ai"
import { randomUUID } from "node:crypto"
import {
    describeAiError as libDescribeAiError,
    samplingOptions as libSamplingOptions,
    type AiStreamRequest as LibAiStreamRequest,
    type AiStreamEvent,
    type AiUsage,
    type PreparedModel,
} from "@nandobfer/integracoes/modules/integrations/ia/ai/stream"
import { loggerFor } from "@/lib/logger"
import { AiProviderError } from "./errors"
import type { AiProviderId } from "./providers"

/**
 * Geração em streaming pela Vercel AI SDK — SOMENTE servidor. Ponto único das features do dndicas.
 *
 * DND-79: provedores, chaveiro (rodízio e troca de chave em 401/402/403/429), custos e consumo vêm do módulo `/ia` da
 * biblioteca `@nandobfer/integracoes` (`prepareModel`, `recordAiConsumption`). O app acrescenta o que a biblioteca não
 * tem: a conversa em `messages` e a sessão do OpenCode fixada (`sessionMode: existing`, Agente Maddox), que guarda o
 * histórico no servidor OpenCode.
 *
 * A SDK `ai` e os clientes dos provedores entram sob demanda (`await import`).
 */

export type { AiStreamEvent, AiUsage, PreparedModel } from "@nandobfer/integracoes/modules/integrations/ia/ai/stream"

export interface AiStreamRequest extends Omit<LibAiStreamRequest, "session" | "provider"> {
    dispatch?: () => Promise<void>
    provider: AiProviderId
    /** Conversa (histórico + última mensagem do usuário), alternativa ao `prompt`. */
    messages?: ModelMessage[]
    /**
     * Só OpenCode: fixa uma sessão existente (modo `existing`). O OpenCode guarda o histórico e só a
     * última mensagem do usuário é enviada; a sessão não é excluída no `dispose`.
     */
    opencodeSessionId?: string | null
    /**
     * Só OpenCode Go: chave estável da conversa (ex.: `opex:<sessão>`), que vira o `x-opencode-session`
     * (roteamento e cache de prompt no Go). Ausente = um id novo por geração.
     */
    sessionKey?: string | null
    /** Identidade do consumo (`dedupKey`) quando o chamador já tem uma estável; ausente = uma por geração. */
    consumptionKey?: string | null
}

const log = loggerFor({ module: "ai" })

/**
 * `endUser` (DND-80): o id cru do usuário final (`aiEndUser`, em `./end-user`); a biblioteca envia o SHA-256 dele aos
 * provedores customizados com o identificador ligado. `consumption.origin` vai junto para o gancho `endUserId`.
 */
type PrepareRequest = Pick<AiStreamRequest, "provider" | "model" | "variant" | "agent" | "title" | "opencodeSessionId" | "sessionKey" | "signal" | "endUser" | "consumption">

/** Modelo da AI SDK pronto para o provedor (exportado para os loops de ferramentas do Agente Opex e do Maddox). */
export async function prepareModel(request: PrepareRequest): Promise<PreparedModel> {
    const pinned = request.provider === "opencode" ? request.opencodeSessionId || null : null
    if (pinned) {
        const [{ createOpencodeProvider }, { opencodeSessionStepCost }] = await Promise.all([import("./opencode"), import("@nandobfer/integracoes/modules/integrations/ia/ai/provider-cost")])
        const { provider, directory } = await createOpencodeProvider()
        const model = provider(request.model, {
            agent: request.agent || undefined,
            variant: request.variant || undefined,
            sessionTitle: request.title ?? "DnDicas",
            location: directory ? { directory } : undefined,
            sessionId: pinned,
            sessionMode: "existing",
            createNewSession: false,
            // Formulários (pergunta do agente) não têm quem responda: cancela e encerra o turno.
            formPolicy: "cancel",
            logger: false,
        })
        return { model, apiKeyId: null, takeStepCost: opencodeSessionStepCost, dispose: () => provider.dispose() }
    }
    if (request.provider === "jev") throw new AiProviderError("O JEV decide de forma estruturada e não gera texto")
    const { prepareModel: libPrepareModel } = await import("@nandobfer/integracoes/modules/integrations/ia/ai/stream")
    return libPrepareModel({
        provider: request.provider,
        model: request.model,
        variant: request.variant,
        agent: request.agent,
        title: request.title,
        session: request.sessionKey ?? null,
        signal: request.signal,
        endUser: request.endUser ?? null,
        ...(request.consumption ? { consumption: request.consumption } : {}),
    })
}

/** Temperatura e máximo de tokens só nos provedores com amostragem. */
export const samplingOptions = libSamplingOptions

/** Mensagem acionável (pt-BR) de uma falha de geração, pelo status estruturado do provedor. */
export function describeAiError(error: unknown, context?: { provider?: AiProviderId; model?: string }): string {
    return libDescribeAiError(error, context?.provider, context?.model)
}

/** Erro de um passo do OpenCode (`providerMetadata.opencode.error`), classificado pelo `type`/`status` estruturados. */
export interface OpencodeStepError {
    type?: unknown
    message?: unknown
    status?: unknown
}

/** Mensagem acionável do erro de um passo do OpenCode; tipos sem tratamento próprio mantêm a mensagem original. */
export function describeOpencodeStepError(error: OpencodeStepError, model: string): string {
    const message = typeof error.message === "string" && error.message ? error.message : "O modelo terminou com erro"
    if (error.type === "provider.quota") {
        const status = typeof error.status === "number" ? ` (HTTP ${error.status})` : ""
        return `O provedor recusou o modelo ${model} por cota ou plano${status}: ${message} Troque o modelo nas configurações do agente ou confira o plano do provedor no OpenCode.`
    }
    return message
}

function numberOrNull(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) ? value : null
}

/** Gera em streaming; nunca lança — falhas viram um evento `error` final. */
export async function* streamAi(request: AiStreamRequest): AsyncGenerator<AiStreamEvent> {
    const startedAt = Date.now()
    // Identidade única por geração: o caminho de streaming gera no máximo um `done` por chamada.
    const consumptionKey = request.consumption ? (request.consumptionKey ?? `stream:${randomUUID()}`) : null
    let prepared: PreparedModel
    try {
        prepared = await prepareModel(request)
    } catch (error) {
        yield { type: "error", message: describeAiError(error, request) }
        return
    }
    let reasoningAnnounced = false
    let failed = false
    let cost: Awaited<ReturnType<PreparedModel["takeStepCost"]>> = null
    // OpenCode informa falhas do modelo só nos metadados do passo (`outcome: failed`), sem parte `error`.
    let stepError: OpencodeStepError | null = null
    try {
        const [{ streamText }, { addStepCost }, { recordAiConsumption }, { tokenDetailsOf, tokensFromUsage }] = await Promise.all([
            import("ai"),
            import("@nandobfer/integracoes/modules/integrations/ia/ai/provider-cost"),
            import("./consumption"),
            import("@nandobfer/integracoes/modules/integrations/ia/ai/pricing/usage"),
        ])
        const files = request.files ?? []
        const conversation: { messages: ModelMessage[] } | { prompt: string } = request.messages?.length
            ? { messages: request.messages }
            : files.length
              ? { messages: [{ role: "user", content: [{ type: "text", text: request.prompt }, ...files.map((file) => ({ type: "file" as const, data: file.data, mediaType: file.mediaType, ...(file.filename ? { filename: file.filename } : {}) }))] }] }
              : { prompt: request.prompt }
        await request.dispatch?.()
        const result = streamText({
            ...(request.dispatch ? { maxRetries: 0 } : {}),
            model: prepared.model,
            instructions: request.instructions,
            ...conversation,
            abortSignal: request.signal,
            providerOptions: prepared.providerOptions,
            ...(prepared.reasoning ? { reasoning: prepared.reasoning } : {}),
            ...samplingOptions(request),
        })
        for await (const part of result.fullStream) {
            switch (part.type) {
                case "text-delta":
                    if (part.text) yield { type: "delta", text: part.text }
                    break
                case "reasoning-delta":
                    if (!reasoningAnnounced) {
                        reasoningAnnounced = true
                        yield { type: "reasoning" }
                    }
                    break
                case "tool-call":
                    yield { type: "tool", id: part.toolCallId, name: part.toolName, state: "running" }
                    break
                case "tool-result":
                    yield { type: "tool", id: part.toolCallId, name: part.toolName, state: "done" }
                    break
                case "tool-error":
                    yield { type: "tool", id: part.toolCallId, name: part.toolName, state: "error" }
                    break
                case "tool-approval-request":
                    yield { type: "notice", message: "O agente pediu aprovação para usar uma ferramenta; aprovações não são suportadas aqui. Ajuste as permissões do agente no OpenCode." }
                    break
                case "finish-step": {
                    const meta = part.providerMetadata?.opencode as { error?: OpencodeStepError } | undefined
                    cost = addStepCost(cost, prepared.takeStepCost(part.providerMetadata))
                    if (meta?.error && typeof meta.error === "object") stepError = meta.error
                    break
                }
                case "error":
                    failed = true
                    yield { type: "error", message: describeAiError(part.error, request) }
                    break
                case "abort":
                    failed = true
                    break
                case "finish":
                    if (!failed && part.finishReason === "error") {
                        failed = true
                        yield { type: "error", message: describeAiError(new Error(stepError ? describeOpencodeStepError(stepError, request.model) : "O modelo terminou com erro")) }
                    } else if (!failed) {
                        const usage: AiUsage = {
                            inputTokens: numberOrNull(part.totalUsage.inputTokens),
                            outputTokens: numberOrNull(part.totalUsage.outputTokens),
                            totalTokens: numberOrNull(part.totalUsage.totalTokens),
                            costUsd: cost?.costUsd ?? null,
                        }
                        if (consumptionKey && request.consumption) {
                            await recordAiConsumption({
                                dedupKey: consumptionKey,
                                provider: request.provider,
                                origin: request.consumption.origin,
                                subject: request.consumption.subject ?? null,
                                model: request.model,
                                ...usage,
                                apiKeyId: prepared.apiKeyId,
                                billing: cost?.billing ?? null,
                                tokenDetails: tokenDetailsOf(tokensFromUsage(part.totalUsage)),
                            })
                        }
                        yield { type: "done", finishReason: part.finishReason, durationMs: Date.now() - startedAt, usage }
                    }
                    break
            }
        }
    } catch (error) {
        if (!request.signal?.aborted) {
            log.warn({ provider: request.provider, model: request.model, err: request.dispatch ? 'Falha de geração privada' : error instanceof Error ? error.message : error }, "[ai] falha na geração")
            yield { type: "error", message: describeAiError(error, request) }
        }
    } finally {
        await prepared.dispose().catch(() => undefined)
    }
}

/**
 * Geração sem streaming sobre o `streamAi` (mesmo caminho, mesma medição de consumo): junta os deltas e devolve o
 * texto. Lança `AiProviderError` com a mensagem do provedor quando a geração falha — para usos em lote (ex.: tradução
 * do Importador 5etools).
 */
export async function generateAiText(request: AiStreamRequest): Promise<{ text: string; usage: AiUsage | null; durationMs: number; /** `length`: o modelo parou no limite de saída e o texto está incompleto. */ finishReason: string | null }> {
    let text = ""
    for await (const event of streamAi(request)) {
        if (event.type === "delta") text += event.text
        else if (event.type === "error") throw new AiProviderError(event.message)
        else if (event.type === "done") return { text, usage: event.usage, durationMs: event.durationMs, finishReason: event.finishReason ?? null }
    }
    if (request.signal?.aborted) throw new AiProviderError("Geração interrompida")
    return { text, usage: null, durationMs: 0, finishReason: null }
}
