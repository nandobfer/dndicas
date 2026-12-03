import type { AuthEmailsOptions, InviteOptions, SignupEmailOptions } from "@nandobfer/integracoes/auth/server"
import { logger } from "@/lib/logger"
import { APP_NAME, PASSWORD_MIN_LENGTH, appPublicOrigin, setInitialPassword, userAccounts } from "./password-reset-module"

/**
 * Injeções do dndicas no "Convite por e-mail" e na "Confirmação de cadastro" do módulo `@nandobfer/integracoes/auth`
 * (DND-79). A conta é o usuário do dndicas, como no "Esqueci minha senha": definir a senha pelo convite grava o
 * `passwordHash` (bcrypt) e conclui o primeiro acesso (`passwordSetupRequired: false`). Os links apontam para
 * `NEXT_PUBLIC_APP_URL`; sem endereço público (produção sem a variável), os dois e-mails ficam indisponíveis.
 */

export const ACCEPT_INVITE_PATH = "/accept-invite"
export const SIGN_IN_PATH = "/sign-in"
/** Cor primária do dndicas (tema escuro fixo, estilo Glass), no botão dos e-mails. */
const EMAIL_PRIMARY_COLOR = "#3b82f6"

function origin(feature: "invite" | "signup-email"): string | null {
    const value = appPublicOrigin()
    if (!value) logger.warn({ module: "auth", feature }, "[auth] E-mail da Autenticação indisponível: defina NEXT_PUBLIC_APP_URL com o endereço público do DnDicas")
    return value
}

/** Opções do convite, ou `null` sem endereço público (convite indisponível). */
export function inviteModuleOptions(): InviteOptions | null {
    const base = origin("invite")
    if (!base) return null
    return {
        // O convite só define a PRIMEIRA senha: senha já definida (ex.: pela recuperação) não é substituída.
        accounts: { findById: userAccounts.findById, setPassword: (id, password) => setInitialPassword(id, password) },
        inviteUrl: (token) => `${base}${ACCEPT_INVITE_PATH}?token=${encodeURIComponent(token)}`,
        passwordMinLength: PASSWORD_MIN_LENGTH,
        auditEntity: "Usuario",
    }
}

/** Opções da confirmação de cadastro, ou `null` sem endereço público. */
export function signupEmailModuleOptions(): SignupEmailOptions | null {
    const base = origin("signup-email")
    return base ? { signInUrl: `${base}${SIGN_IN_PATH}`, auditEntity: "Usuario" } : null
}

/** Marca dos e-mails: o nome do app, a cor primária e o logo do dndicas. */
export function authEmailsOptions(): AuthEmailsOptions {
    return {
        appName: APP_NAME,
        async brand() {
            const base = appPublicOrigin()
            return { appName: APP_NAME, primaryColor: EMAIL_PRIMARY_COLOR, logoUrl: base ? `${base}/dndicas-192.webp` : null }
        },
    }
}
