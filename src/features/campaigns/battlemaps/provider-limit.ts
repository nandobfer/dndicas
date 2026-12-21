/**
 * Recusa por limite real do provedor de IA (HTTP 429, cota ou plano), distinta de uma falha comum (DND-115). Lê o
 * status estruturado quando existe e, como a lib normaliza as falhas em `AiProviderError(message)`, as mensagens
 * já normalizadas ("HTTP 429", "limite", "cota"). A mensagem original nunca chega à pessoa.
 */
export function providerLimited(error: unknown): boolean {
    for (let e: unknown = error, depth = 0; e && typeof e === "object" && depth < 5; depth++) {
        const item = e as { status?: unknown; statusCode?: unknown; type?: unknown; message?: unknown; cause?: unknown }
        if (item.status === 429 || item.statusCode === 429 || item.type === "provider.quota") return true
        if (typeof item.message === "string" && /HTTP 429|\b429\b|rate.?limit|quota|\bcota\b|limite (do plano|de uso)|limite .* atingido/i.test(item.message))
            return true
        e = item.cause
    }
    return false
}
