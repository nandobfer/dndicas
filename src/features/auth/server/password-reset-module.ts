import { hash } from "bcryptjs"
import type { PasswordResetAccounts, PasswordResetOptions } from "@nandobfer/integracoes/auth/server"
import mongoose from "mongoose"
import { dbConnect } from "@/lib/db"
import { logger } from "@/lib/logger"
import { User } from "@/features/users/models/user"

/**
 * Injeções do dndicas no "Esqueci minha senha" do módulo `@nandobfer/integracoes/auth` (DND-79). A conta é o usuário
 * do dndicas (`users`): o hash bcrypt fica no `passwordHash`, definir a senha conclui o primeiro acesso
 * (`passwordSetupRequired: false`) e encerrar as sessões abertas é subir a `sessionVersion` (o callback `jwt` do
 * next-auth derruba os tokens antigos). O link aponta para `NEXT_PUBLIC_APP_URL`, nunca para o `Host` da requisição.
 */

export const APP_NAME = "DnDicas"
export const RESET_PASSWORD_PATH = "/reset-password"
export const PASSWORD_MIN_LENGTH = 6
const BCRYPT_ROUNDS = 12

const activeUser = { status: "active", deleted: { $ne: true } } as const

export const userAccounts: PasswordResetAccounts & { findById(id: string): Promise<{ id: string; email: string; name: string; active: boolean } | null> } = {
    async findByEmail(email) {
        await dbConnect()
        const user = await User.findOne({ email: email.trim().toLowerCase(), deleted: { $ne: true } }).select({ email: 1, name: 1, username: 1, status: 1 }).lean()
        return user ? { id: String(user._id), email: user.email, name: user.name || user.username, active: user.status === "active" } : null
    },
    async findById(id) {
        if (!mongoose.isObjectIdOrHexString(id)) return null
        await dbConnect()
        const user = await User.findOne({ _id: id, deleted: { $ne: true } }).select({ email: 1, name: 1, username: 1, status: 1 }).lean()
        return user ? { id: String(user._id), email: user.email, name: user.name || user.username, active: user.status === "active" } : null
    },
    async setPassword(id, password, { endSessions }) {
        if (!mongoose.isObjectIdOrHexString(id)) return null
        await dbConnect()
        const user = await User.findOne({ _id: id, ...activeUser }).select("+passwordHash").lean()
        if (!user) return null
        const passwordHash = await hash(password, BCRYPT_ROUNDS)
        const result = await User.updateOne({ _id: user._id, ...activeUser }, { $set: { passwordHash, passwordSetupRequired: false }, ...(endSessions ? { $inc: { sessionVersion: 1 } } : {}) })
        if (endSessions && result.matchedCount) {
            (await import('@/features/hocuspocus/server/lifecycle')).invalidateRooms()
            ;(await import('@/features/livekit/server/events')).scheduleReview()
        }
        return result.matchedCount > 0 ? { hadPassword: Boolean(user.passwordHash) } : null
    },
}

/**
 * Primeira senha pelo convite: só grava enquanto a conta ainda está no primeiro acesso (`passwordSetupRequired: true`,
 * no mesmo filtro atômico da gravação). Se a pessoa já definiu a senha (por exemplo, pelo "Esqueci minha senha"), um
 * convite antigo não a substitui: devolve `null` e a biblioteca responde "convite inválido".
 */
export async function setInitialPassword(id: string, password: string): Promise<{ hadPassword: boolean } | null> {
    if (!mongoose.isObjectIdOrHexString(id)) return null
    await dbConnect()
    const passwordHash = await hash(password, BCRYPT_ROUNDS)
    const result = await User.updateOne({ _id: id, ...activeUser, passwordSetupRequired: true }, { $set: { passwordHash, passwordSetupRequired: false } })
    return result.matchedCount > 0 ? { hadPassword: false } : null
}

/** Só em desenvolvimento, sem `NEXT_PUBLIC_APP_URL`, o link aponta para o servidor local. */
const LOCAL_ORIGIN = "http://localhost:4005"

/** Origem pública dos links dos e-mails: `NEXT_PUBLIC_APP_URL`, ou o servidor local fora de produção. */
export function appPublicOrigin(): string | null {
    const configured = (process.env.NEXT_PUBLIC_APP_URL ?? "").trim()
    if (configured) return configured.replace(/\/+$/, "")
    return process.env.NODE_ENV === "production" ? null : LOCAL_ORIGIN
}

/**
 * Opções do módulo, ou `null` sem origem pública (produção sem `NEXT_PUBLIC_APP_URL`): aí a recuperação fica
 * indisponível (sem link na entrada, aviso nas telas) e o log avisa o motivo, em vez de enviar link para `localhost`.
 */
export function passwordResetModuleOptions(): PasswordResetOptions | null {
    const origin = appPublicOrigin()
    if (!origin) {
        logger.warn({ module: "auth", feature: "password-reset" }, '[auth] "Esqueci minha senha" indisponível: defina NEXT_PUBLIC_APP_URL com o endereço público do DnDicas')
        return null
    }
    return {
        accounts: userAccounts,
        resetUrl: (token) => `${origin}${RESET_PASSWORD_PATH}?token=${encodeURIComponent(token)}`,
        appName: APP_NAME,
        passwordMinLength: PASSWORD_MIN_LENGTH,
        auditEntity: "Usuario",
    }
}
