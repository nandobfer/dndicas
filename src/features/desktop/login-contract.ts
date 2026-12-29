/** Contrato do login externo do Dndicas Desktop entre a página, o navegador e o servidor. Módulo puro. */

export const LOGIN_LIFETIME_MS = 10 * 60_000
/** Provider interno do Auth.js que troca a autorização pela sessão. */
export const DESKTOP_PROVIDER = "desktop"
/** Marca o início do Google feito pela página de autorização. */
export const DESKTOP_FLOW_HEADER = "x-dndicas-desktop"
export const DESKTOP_AUTH_PATH = "/desktop/auth"

/** Pública: identifica a tentativa e não autentica nada sozinha. */
export const REFERENCE_PATTERN = /^[A-Za-z0-9_-]{32}$/
/** 32 bytes em base64url: a prova e o resumo SHA-256 dela. */
export const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/

export type LoginStatus = "pending" | "approved" | "denied" | "cancelled" | "consumed" | "expired"

export interface StartedLogin {
    reference: string
    /** Mostrado no aplicativo e no navegador, para a pessoa comparar. */
    code: string
    expiresAt: string
}

export const desktopAuthPage = (reference: string) => `${DESKTOP_AUTH_PATH}?pedido=${encodeURIComponent(reference)}`
