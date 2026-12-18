import AuditLog from "@/core/database/audit-log"
import type { AcaoAuditoriaTipo } from "@/lib/audit/record"

/**
 * Auditoria estrita dos apps externos (DND-82): grava direto em `auditlogs` e **lança** se a gravação falhar. Usada
 * antes de entregar algo que não pode sair sem registro (revelar a credencial, emitir o token de conexão). O
 * `recordAudit` comum engole a falha e não serve para isso. Nunca recebe segredo, hash, caixa cifrada nem token.
 */
export interface StrictAuditInput {
    /** Identidade efetiva da operação. */
    userId: string
    entidade: string
    entidadeId: string
    acao: AcaoAuditoriaTipo
    depois: Record<string, unknown>
    /** Administrador real quando a operação acontece em "Visualizar como" (Perfix). */
    simulation?: { realActorId: string; effectiveUserId: string; marker: unknown } | null
}

export async function recordAuditStrict(input: StrictAuditInput): Promise<void> {
    const simulation = input.simulation ? { realActorId: input.simulation.realActorId, effectiveUserId: input.simulation.effectiveUserId, simulation: input.simulation.marker } : {}
    await AuditLog.create({
        action: input.acao,
        collectionName: input.entidade,
        documentId: input.entidadeId,
        userId: input.userId,
        details: { depois: input.depois, ...simulation },
        timestamp: new Date(),
    })
}
