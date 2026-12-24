/**
 * Histórico enviado ao modelo (módulo puro). Cada mensagem guardada carrega as mensagens da AI SDK
 * do seu turno inteiro (pedido do usuário, chamadas de ferramenta e resultados), então o corte é
 * sempre por turno — nunca separa uma chamada do resultado dela.
 */

/** Orçamento do histórico em caracteres de JSON (~100 mil tokens). */
export const OPEX_HISTORY_CHAR_BUDGET = 400_000

export interface StoredTurnMessages {
    role: "user" | "assistant"
    modelMessages: unknown[]
}

/** Aviso no lugar do que foi dito com outra campanha aberta (DND-144). */
export const OTHER_CAMPAIGN_TEXT = "(Mensagem de uma campanha que não é a desta tela: conteúdo indisponível aqui. Para retomar o assunto, a pessoa precisa abrir essa campanha.)"

interface CampaignOrigin {
    campaignId?: string | null
    journalRefs?: { campaigns?: string[] } | null
}

/** A mensagem nasceu de uma campanha que não é a aberta agora? */
export function fromOtherCampaign(origin: CampaignOrigin, campaignId: string | null): boolean {
    return [origin.campaignId, ...(origin.journalRefs?.campaigns ?? [])].some((id) => Boolean(id) && id !== campaignId)
}

/**
 * O mesmo para o título automático e o resumo da sessão. Os gravados antes de `summaryCampaigns` não dizem de onde saíram, e as
 * mensagens antigas também não: contam como de outra campanha até serem refeitos. Visitante nunca esteve numa campanha.
 */
export function summaryFromOtherCampaign(session: { summaryCampaigns?: string[]; journalRefs?: { campaigns?: string[] } | null; anonymousId?: string | null }, campaignId: string | null): boolean {
    if (!session.summaryCampaigns && !session.anonymousId) return true
    return [...(session.summaryCampaigns ?? []), ...(session.journalRefs?.campaigns ?? [])].some((id) => id !== campaignId)
}

type StoredOrigin = CampaignOrigin & { role: "user" | "assistant" }

/** Resposta que diz de onde veio uma pergunta antiga, de quando só a resposta guardava a campanha. */
const answerTo = <M extends StoredOrigin>(stored: readonly M[], index: number): M | null => {
    const item = stored[index]!
    const next = stored[index + 1]
    return item.role === "user" && item.campaignId === undefined && next?.role === "assistant" ? next : null
}

/** A mensagem (ou, na pergunta antiga, a resposta dela) nasceu de outra campanha? */
export function messageFromOtherCampaign(stored: readonly StoredOrigin[], index: number, campaignId: string | null): boolean {
    const answer = answerTo(stored, index)
    return fromOtherCampaign(stored[index]!, campaignId) || Boolean(answer && fromOtherCampaign(answer, campaignId))
}

/** Dá para dizer de qual campanha (ou de nenhuma) a mensagem veio? */
export function messageOriginKnown(stored: readonly StoredOrigin[], index: number): boolean {
    return [stored[index]!, answerTo(stored, index)].some((item) => Boolean(item) && (item!.campaignId !== undefined || Boolean(item!.journalRefs)))
}

/**
 * Isola as campanhas no que vai ao modelo (DND-144): mensagem de outra campanha vira um aviso neutro, sem texto, arquivos,
 * resultados de ferramenta nem fontes a herdar. Na tela a conversa continua inteira. Perguntas antigas não guardavam a
 * campanha: valem pela resposta que receberam.
 */
export function omitOtherCampaigns<M extends StoredOrigin & { modelMessages: string }>(stored: readonly M[], campaignId: string | null): M[] {
    return stored.map((item, index) =>
        messageFromOtherCampaign(stored, index, campaignId) ? { ...item, modelMessages: JSON.stringify([{ role: item.role, content: OTHER_CAMPAIGN_TEXT }]), journalRefs: null } : item,
    )
}

export interface SelectedHistory {
    messages: unknown[]
    /** Mensagens antigas que ficaram de fora (o resumo da sessão entra no lugar delas). */
    omitted: number
}

/** Tamanho em JSON, somando o peso dos arquivos (os marcadores `opex-file` carregam `weight`). */
export function historySize(value: unknown): number {
    let weights = 0
    const json =
        JSON.stringify(value, (_key, item: unknown) => {
            if (item && typeof item === "object" && (item as { type?: unknown }).type === "opex-file") weights += Number((item as { weight?: unknown }).weight) || 0
            return item
        }) ?? ""
    return json.length + weights
}

const sizeOf = historySize

export function selectHistory(stored: readonly StoredTurnMessages[], summary: string, budget = OPEX_HISTORY_CHAR_BUDGET): SelectedHistory {
    const kept: StoredTurnMessages[] = []
    let used = 0
    for (let index = stored.length - 1; index >= 0; index--) {
        const item = stored[index]!
        const size = sizeOf(item.modelMessages)
        if (kept.length > 0 && used + size > budget) break
        kept.unshift(item)
        used += size
    }
    // O histórico precisa começar por uma mensagem do usuário.
    while (kept.length > 1 && kept[0]!.role !== "user") kept.shift()
    const omitted = stored.length - kept.length
    const messages = kept.flatMap((item) => item.modelMessages)
    if (omitted > 0 && summary.trim()) {
        messages.unshift({ role: "user", content: `(Contexto: ${omitted} mensagens antigas desta sessão foram omitidas. Resumo da sessão até aqui: ${summary.trim()})` }, { role: "assistant", content: "Entendido." })
    }
    return { messages, omitted }
}

/**
 * Tira o raciocínio dos turnos já gravados. A Anthropic assina cada bloco de raciocínio e recusa
 * o bloco reenviado com outro modelo ou outro prompt de sistema; o raciocínio de turnos passados
 * nem entra no contexto do modelo, então descartá-lo não perde nada. Mensagens do assistente que
 * ficam vazias saem do histórico.
 */
export function stripPastReasoning(messages: readonly unknown[]): unknown[] {
    return messages.flatMap((message) => {
        if (!message || typeof message !== "object") return [message]
        const typed = message as { role?: string; content?: unknown }
        if (typed.role !== "assistant" || !Array.isArray(typed.content)) return [message]
        const content = typed.content.filter((part: unknown) => {
            const type = part && typeof part === "object" ? (part as { type?: unknown }).type : null
            return type !== "reasoning" && type !== "redacted-reasoning"
        })
        if (content.length === typed.content.length) return [message]
        return content.length ? [{ ...typed, content }] : []
    })
}

/**
 * Acrescenta o contexto do turno (data e hora) à última mensagem do usuário, só no envio. Fora do
 * prompt de sistema, ele fica estável entre os turnos (e o cache do provedor é reaproveitado).
 */
export function withTurnContext(messages: readonly unknown[], context: string): unknown[] {
    const index = messages.findLastIndex((message) => !!message && typeof message === "object" && (message as { role?: unknown }).role === "user")
    if (index < 0) return [...messages]
    const message = messages[index] as { role: "user"; content?: unknown }
    const note = { type: "text", text: `(${context})` }
    const content =
        typeof message.content === "string" ? [...(message.content ? [{ type: "text", text: message.content }] : []), note] : Array.isArray(message.content) ? [...message.content, note] : [note]
    return messages.map((item, position) => (position === index ? { ...message, content } : item))
}

/**
 * Troca a entrada das chamadas de ferramenta pela versão sem segredos. `errorText` substitui o erro de uma chamada quando a
 * mensagem original repete a entrada (`null` = mantém).
 */
export function redactToolCalls(
    messages: readonly unknown[],
    redact: (toolName: string, input: unknown) => unknown,
    errorText: (toolName: string, toolCallId: string | undefined) => string | null = () => null,
): unknown[] {
    return messages.map((message) => {
        if (!message || typeof message !== "object") return message
        const typed = message as { role?: string; content?: unknown }
        if (typed.role === "tool" && Array.isArray(typed.content)) {
            return {
                ...typed,
                content: typed.content.map((part: unknown) => {
                    const result = part as { type?: string; toolName?: string; toolCallId?: string; output?: { type?: string } } | null
                    if (result?.type !== "tool-result" || !result.toolName || !result.output?.type?.startsWith("error")) return part
                    const text = errorText(result.toolName, result.toolCallId)
                    return text === null ? part : { ...result, output: { type: "error-text", value: text } }
                }),
            }
        }
        if (typed.role !== "assistant" || !Array.isArray(typed.content)) return message
        return {
            ...typed,
            content: typed.content.map((part: unknown) => {
                if (!part || typeof part !== "object") return part
                const call = part as { type?: string; toolName?: string; input?: unknown }
                return call.type === "tool-call" && call.toolName ? { ...call, input: redact(call.toolName, call.input) } : part
            }),
        }
    })
}
