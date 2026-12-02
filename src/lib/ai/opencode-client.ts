/**
 * Cliente oficial do OpenCode 2.x (`@opencode/client`) — SOMENTE servidor. DND-79: vem do módulo `/ia` da biblioteca
 * `@nandobfer/integracoes`, com a conexão da integração OpenCode. Usado pelas sessões longas (ex.: as do Agente
 * Maddox), que precisam criar, retomar e excluir sessões. A SDK entra sob demanda.
 */
export * from "@nandobfer/integracoes/modules/integrations/ia/ai/opencode-client"

/** A sessão já não existe no OpenCode (excluir conta como sucesso). */
export async function isOpencodeSessionNotFound(error: unknown): Promise<boolean> {
    const { isSessionNotFoundError } = await import("@opencode/client")
    return isSessionNotFoundError(error)
}
