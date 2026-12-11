import { logAction } from "@/features/perfix/server/audit"
import { loggerFor } from "@/lib/logger"
import { currentAuditOrigin } from "@/lib/db/audit-origin"

export type AcaoAuditoriaTipo =
    | "LOGIN"
    | "LOGOUT"
    | "CRIAR"
    | "ATUALIZAR"
    | "EXCLUIR"
    | "MOVER"
    | "ATRIBUIR"
    | "APROVAR"
    | "DEVOLVER"
    | "ABORTAR"
    | "IMPORTAR"
    | "OPT_OUT"
    | "EXECUTAR"
    // Central de integrações e módulos da biblioteca `@nandobfer/integracoes` (DND-79).
    | "REVELAR_SEGREDO"
    | "SOLICITAR_REDEFINICAO_SENHA"
    | "REDEFINIR_SENHA"
    | "ENVIAR_CONVITE"
    | "ACEITAR_CONVITE"
    | "ENVIAR_CONFIRMACAO_CADASTRO"
    | "PUBLICAR"
    | "ACEITAR"
    | "DESCARTAR"
    | "RESTAURAR"
    | "DESFAZER_IA"

export interface RecordAuditInput {
    userId: string
    entidade: string
    entidadeId: string
    acao: AcaoAuditoriaTipo
    antes?: Record<string, unknown>
    depois?: Record<string, unknown>
    ipAddress?: string
    userAgent?: string
}

/**
 * Registra um evento de auditoria na trilha do DnDicas (`AuditLog` do core, via `logAction`).
 * Nunca lança: falha de auditoria é logada com Pino e não derruba a operação já persistida.
 */
export async function recordAudit(input: RecordAuditInput): Promise<void> {
    try {
        // DND-28: a mutação feita por uma ferramenta do MCP leva a origem (`via: "mcp"` e o token mascarado).
        const origin = currentAuditOrigin()
        const depois = origin ? { ...(input.depois ?? {}), via: origin.via, ...(origin.token ? { token: origin.token } : {}) } : input.depois
        await logAction(input.acao, input.entidade, input.entidadeId, input.userId, {
            ...(input.antes !== undefined ? { antes: input.antes } : {}),
            ...(depois !== undefined ? { depois } : {}),
            ...(input.ipAddress ? { ipAddress: input.ipAddress } : {}),
            ...(input.userAgent ? { userAgent: input.userAgent } : {}),
        })
    } catch (error) {
        loggerFor({ userId: input.userId }).error(
            { err: error, entidade: input.entidade, entidadeId: input.entidadeId, acao: input.acao },
            "Falha ao gravar auditoria",
        )
    }
}

/** Ações de auditoria como objeto (compatível com o código copiado do Opex). */
export const AcaoAuditoria = {
    LOGIN: "LOGIN",
    LOGOUT: "LOGOUT",
    CRIAR: "CRIAR",
    ATUALIZAR: "ATUALIZAR",
    EXCLUIR: "EXCLUIR",
    MOVER: "MOVER",
    ATRIBUIR: "ATRIBUIR",
    APROVAR: "APROVAR",
    DEVOLVER: "DEVOLVER",
    ABORTAR: "ABORTAR",
    IMPORTAR: "IMPORTAR",
    OPT_OUT: "OPT_OUT",
    EXECUTAR: "EXECUTAR",
    REVELAR_SEGREDO: "REVELAR_SEGREDO",
    SOLICITAR_REDEFINICAO_SENHA: "SOLICITAR_REDEFINICAO_SENHA",
    REDEFINIR_SENHA: "REDEFINIR_SENHA",
    ENVIAR_CONVITE: "ENVIAR_CONVITE",
    ACEITAR_CONVITE: "ACEITAR_CONVITE",
    ENVIAR_CONFIRMACAO_CADASTRO: "ENVIAR_CONFIRMACAO_CADASTRO",
    PUBLICAR: "PUBLICAR",
    ACEITAR: "ACEITAR",
    DESCARTAR: "DESCARTAR",
    RESTAURAR: "RESTAURAR",
    DESFAZER_IA: "DESFAZER_IA",
} as const satisfies Record<string, AcaoAuditoriaTipo>
