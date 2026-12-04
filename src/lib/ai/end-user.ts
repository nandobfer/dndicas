/**
 * Usuário final das gerações (DND-80): o id cru que o provedor customizado com o identificador ligado (ex.: Kado,
 * `safety_identifier`) recebe em SHA-256 — quem faz o hash é a biblioteca `@nandobfer/integracoes`. Ponto ÚNICO de
 * montagem do valor: rotas, ferramentas e jobs passam por aqui (ou por `maddoxEndUser`, que resolve o dono da campanha).
 *
 * - Usuário do app: o `User._id` (hex), sem espaços e em minúsculas — o mesmo usuário gera sempre o mesmo valor, em
 *   qualquer campanha, sessão ou conversa.
 * - Visitante sem login do Agente Opex: `anon:<id do cookie>` (sem minúsculas: o id do cookie diferencia caixa).
 * - Sem usuário (vazio, `system`, ids sintéticos `opex:` do Personagem Opex): `null`, e a geração cai no gancho
 *   `endUserId` de `configureIaServer`, que devolve `AI_SYSTEM_END_USER`. Nunca se cria um id artificial por agente,
 *   feature ou sessão (os Termos do Kado proíbem multiplicar a cota).
 *
 * Módulo puro (sem SDK): os testes que mockam `@/lib/ai/stream` não perdem esta função.
 */

/** Usuário final das gerações sem um usuário por trás (rotinas, migrações, teste de agentes). */
export const AI_SYSTEM_END_USER = "dndicas:system"

export type AiEndUserSubject = { kind: "user"; userId: string } | { kind: "anonymous"; anonymousId: string }

/** Ids que não são de um usuário real: o ator de sistema e os Personagens Opex (`opex:<memberId>`). */
const isSyntheticUserId = (id: string) => id === "system" || id.startsWith("opex:") || id.startsWith("anon:")

export function aiEndUser(subject: AiEndUserSubject | null | undefined): string | null {
    if (!subject) return null
    if (subject.kind === "anonymous") {
        const anonymousId = subject.anonymousId?.trim()
        return anonymousId ? `anon:${anonymousId}` : null
    }
    const userId = subject.userId?.trim().toLowerCase()
    if (!userId || isSyntheticUserId(userId)) return null
    return userId
}

/** Atalho para um id de usuário do app (ausente ou sintético = `null`). */
export const aiEndUserOf = (userId: string | null | undefined): string | null => (userId ? aiEndUser({ kind: "user", userId }) : null)
