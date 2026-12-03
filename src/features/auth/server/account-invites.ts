import { logger } from "@/lib/logger"

/**
 * Convite por e-mail (DND-79) para as contas criadas pela administração (`/users`): o envio é do módulo Autenticação
 * da central (`sendInvite`, que nunca lança por falha de envio e audita `ENVIAR_CONVITE`). Aqui ficam a disponibilidade
 * e o resultado em pt-BR para a tela.
 */

async function auth() {
    await import("@/lib/integrations/runtime")
    return import("@nandobfer/integracoes/auth/server")
}

export const INVITE_NOT_CONFIGURED_MESSAGE = "O convite por e-mail não está disponível: o endereço público do DnDicas (NEXT_PUBLIC_APP_URL) não está configurado."

export interface InviteResultDto {
    enviado: boolean
    /** Por que o convite não saiu (a conta continua criada; dá para reenviar). */
    motivo: string | null
}

/** Envia (ou reenvia) o convite de uma conta sem senha. Nunca lança: falha vira `{ enviado: false, motivo }`. */
export async function inviteAccount(accountId: string, inviter: { userId: string; name?: string | null }): Promise<InviteResultDto> {
    try {
        const authModule = await auth()
        if (!authModule.isInviteConfigured()) return { enviado: false, motivo: INVITE_NOT_CONFIGURED_MESSAGE }
        const result = await authModule.sendInvite({ accountId, invitedBy: inviter.userId, invitedByName: inviter.name ?? null })
        return result.sent ? { enviado: true, motivo: null } : { enviado: false, motivo: result.reason }
    } catch (error) {
        logger.error({ errorName: error instanceof Error ? error.name : typeof error, accountId }, "[auth] Falha ao enviar o convite")
        return { enviado: false, motivo: "Não foi possível enviar o convite agora. Tente reenviar." }
    }
}
