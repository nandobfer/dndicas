"use client"

import { AcceptInviteForm, ForgotPasswordForm, ResetPasswordForm } from "@nandobfer/integracoes/auth/react"
import type { InvitePublicSettings, PasswordResetPublicSettings } from "@nandobfer/integracoes/auth"
import { withBasePath } from "@/lib/base-path"
import { PASSWORD_RESET_SLOTS } from "./password-reset-slots"

/**
 * Telas públicas da Autenticação (DND-79) com as peças do dndicas: "Esqueci minha senha", nova senha pelo link e o
 * aceite do convite. Sem a recuperação disponível (SMTP ou URL pública ausentes), a tela explica em vez do formulário.
 */

/** Cliente das rotas públicas da central (`/api/integrations/auth/*`), sem o axios autenticado do app. */
const publicApi = {
    async post<T>(url: string, body: unknown): Promise<{ data: T }> {
        const response = await fetch(withBasePath(`/api${url}`), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" })
        const data = (await response.json().catch(() => null)) as T
        if (!response.ok) throw Object.assign(new Error(`HTTP ${response.status}`), { response: { status: response.status, data } })
        return { data }
    },
}

const UNAVAILABLE_MESSAGE = "A recuperação de senha está indisponível no momento. Fale com um administrador."

function Unavailable({ message }: { message: string }) {
    const Frame = PASSWORD_RESET_SLOTS.Frame!
    const Heading = PASSWORD_RESET_SLOTS.Heading!
    const Message = PASSWORD_RESET_SLOTS.Message!
    const BackLink = PASSWORD_RESET_SLOTS.BackLink!
    return (
        <Frame testId="password-reset-unavailable">
            <Heading title="Recuperar acesso" />
            <Message tone="info">{message}</Message>
            <BackLink href="/sign-in">Voltar para a entrada</BackLink>
        </Frame>
    )
}

export function PasswordResetScreen({ kind, settings, token = null }: { kind: "forgot" | "reset"; settings: PasswordResetPublicSettings; token?: string | null }) {
    if (!settings.available) return <Unavailable message={UNAVAILABLE_MESSAGE} />
    if (kind === "forgot") return <ForgotPasswordForm texts={settings.texts} api={publicApi} slots={PASSWORD_RESET_SLOTS} signInHref="/sign-in" />
    return <ResetPasswordForm token={token} texts={settings.texts} passwordMinLength={settings.passwordMinLength} api={publicApi} slots={PASSWORD_RESET_SLOTS} signInHref="/sign-in" forgotHref="/forgot-password" />
}

export function AcceptInviteScreen({ settings, token }: { settings: InvitePublicSettings; token: string | null }) {
    if (!settings.acceptable) return <Unavailable message="O convite está indisponível no momento. Fale com quem convidou você." />
    return <AcceptInviteForm token={token} texts={settings.texts} passwordMinLength={settings.passwordMinLength} api={publicApi} slots={PASSWORD_RESET_SLOTS} signInHref="/sign-in" />
}
