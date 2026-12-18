/**
 * Login com o Dungeons & Dicas para apps externos (DND-82). Módulo puro: vale no servidor e no navegador.
 */

/** Integração da central que cadastra os apps (`/integracoes/apps_externos`). */
export const EXTERNAL_APPS_INTEGRATION_ID = "apps_externos"
export const EXTERNAL_APPS_VIEW_PERMISSION = "integrations.apps_externos.view"
export const EXTERNAL_APPS_EDIT_PERMISSION = "integrations.apps_externos.edit"

/** Canal Pusher público e imprevisível do handoff: `app-auth-{channelId}`. */
export const EXTERNAL_APP_AUTH_CHANNEL_PREFIX = "app-auth"
export const EXTERNAL_APP_AUTH_READY_EVENT = "app-auth-ready"
export const EXTERNAL_APP_AUTH_COMPLETED_EVENT = "app-auth-completed"

export function externalAppAuthChannel(channelId: string): string {
    return `${EXTERNAL_APP_AUTH_CHANNEL_PREFIX}-${channelId}`
}

/** Página de conexão aberta pelo app numa aba nova. */
export const EXTERNAL_APP_CONNECT_PATH = "/conectar"

/** `channelId` com pelo menos 128 bits em base64url; `nonce` com pelo menos 16 caracteres. */
export const CHANNEL_ID_PATTERN = /^[A-Za-z0-9_-]{22,128}$/
export const NONCE_PATTERN = /^[A-Za-z0-9_-]{16,128}$/

/** Identificador público do app: slug minúsculo, imutável (ex.: `bardin`). */
export const CLIENT_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/

/** Prefixo da credencial secreta do app. */
export const APP_SECRET_PREFIX = "dndicas_app_"

export const EXTERNAL_APP_TEXTS = {
    invalidLinkTitle: "Link inválido",
    invalidLinkDescription: "Abra a conexão a partir do app novamente.",
    unauthorizedTitle: "App não autorizado",
    unauthorizedDescription: "Este app não está autorizado a usar a sua conta do Dungeons & Dicas.",
    vaultMissing: "Configure a chave de criptografia das integrações (INTEGRATIONS_ENCRYPTION_KEY) para cadastrar apps externos.",
    revealUnavailable: "Não foi possível abrir a credencial guardada. Regenere a credencial.",
} as const
