/** Colisão com parede: o bloqueio normal da mesa, tratado em silêncio pelo cliente. */
export const MOVE_BLOCKED = "MOVE_BLOCKED"

/** Recusa de movimento por parede. O cliente volta à posição oficial sem aviso. */
export class MoveBlocked extends Error {
    constructor() {
        super("Movimento bloqueado.")
        this.name = "MoveBlocked"
    }
}

/** Reconhece a recusa por colisão na resposta HTTP padronizada (`ApiResponse` com `code`). */
export function isMoveBlockedResponse(error: unknown) {
    const response = (error as { response?: { status?: number; data?: { code?: unknown } } } | null)?.response
    return response?.status === 409 && response.data?.code === MOVE_BLOCKED
}
