import type { NextAuthOptions, Session } from "next-auth"
import CredentialsProvider from "next-auth/providers/credentials"
import GoogleProvider from "next-auth/providers/google"
import { compare } from "bcryptjs"
import { dbConnect } from "@/lib/db"
import { User } from "@/features/users/models/user"
import { logger } from "@/lib/logger"
import { withBasePath } from '@/lib/base-path'

const DAY_SECONDS = 60 * 60 * 24
const PERSISTENT_SESSION_MAX_AGE_SECONDS = DAY_SECONDS * 365 * 20
const SESSION_UPDATE_AGE_SECONDS = DAY_SECONDS * 30
const USERNAME_SUFFIX_MAX_ATTEMPTS = 50
/** Código de erro da tela de login quando o cadastro está bloqueado por falta de perfil padrão. */
export const SIGNUP_UNAVAILABLE_ERROR = "SignupUnavailable"
/** Código de erro da tela de login quando o primeiro acesso com Google falha no servidor. */
export const GOOGLE_SIGNIN_FAILED_ERROR = "GoogleSignInFailed"

function normalizeIdentifier(identifier: string) {
    return identifier.trim().toLowerCase()
}

export async function authorizeCredentials(credentials: { identifier?: string | null; password?: string | null } | undefined) {
    const identifier = normalizeIdentifier(credentials?.identifier ?? "")
    const password = credentials?.password ?? ""

    if (!identifier || !password) return null

    await dbConnect()
    const user = await User.findOne({
        deleted: { $ne: true },
        $or: [{ email: identifier }, { username: identifier }],
    }).select("+passwordHash")

    if (!user || user.status !== "active" || user.passwordSetupRequired || !user.passwordHash) {
        return null
    }

    const passwordMatches = await compare(password, user.passwordHash)
    if (!passwordMatches) return null

    user.lastLoginAt = new Date()
    await user.save()

    return {
        id: user._id.toString(),
        email: user.email,
        name: user.name || user.username,
        image: user.avatarUrl,
        username: user.username,
        status: user.status,
    }
}

export interface GoogleOAuthCredentials {
    clientId: string
    clientSecret: string
}

/**
 * Providers do login. O Google só entra com as credenciais da integração "Autenticação Google"
 * (Integrações, banco → `.env` legado), resolvidas a cada requisição da rota do NextAuth.
 */
export function buildAuthProviders(google: GoogleOAuthCredentials | null = null, emailPassword = true) {
    const providers: NextAuthOptions["providers"] = emailPassword
        ? [
              CredentialsProvider({
                  name: "Email e senha",
                  credentials: {
                      identifier: { label: "Email ou usuario", type: "text" },
                      password: { label: "Senha", type: "password" },
                  },
                  authorize: authorizeCredentials,
              }),
          ]
        : []

    if (google?.clientId && google.clientSecret) {
        providers.push(GoogleProvider({
            clientId: google.clientId,
            clientSecret: google.clientSecret,
        }))
    }

    return providers
}

/** Metadados seguros do erro para o log: nome, código e nomes dos campos do índice, nunca valores. */
function errorMetadata(error: unknown) {
    const record = error && typeof error === "object" ? (error as { code?: unknown; keyPattern?: unknown; name?: unknown }) : null
    const fields = record?.keyPattern && typeof record.keyPattern === "object" ? Object.keys(record.keyPattern) : undefined

    return {
        errorName: typeof record?.name === "string" ? record.name : typeof error,
        code: record?.code ?? null,
        ...(fields?.length ? { fields } : {}),
    }
}

function normalizeEmail(email: string) {
    return email.trim().toLowerCase()
}

function normalizeUsernameCandidate(value: string) {
    const normalized = value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_]/g, "_")
        .replace(/_+/g, "_")
        .replace(/^_+|_+$/g, "")

    return normalized.length >= 3 ? normalized.slice(0, 40) : `user_${normalized || "google"}`
}

async function buildUniqueUsername(email: string, name?: string | null) {
    const [emailPrefix] = email.split("@")
    const base = normalizeUsernameCandidate(name || emailPrefix || "google_user")

    for (let attempt = 0; attempt < USERNAME_SUFFIX_MAX_ATTEMPTS; attempt += 1) {
        const candidate = attempt === 0 ? base : `${base}_${attempt}`
        const existing = await User.findOne({ username: candidate, deleted: { $ne: true } }).select("_id").lean()
        if (!existing) return candidate
    }

    return `${base}_${Date.now().toString(36)}`
}

async function findOrCreateGoogleUser(profile: { email?: string | null; name?: string | null; image?: string | null }) {
    const email = normalizeEmail(profile.email ?? "")
    if (!email) return null

    await dbConnect()

    const existingUser = await User.findOne({ email, deleted: { $ne: true } })
    if (existingUser) {
        if (existingUser.status !== "active") return null
        if (profile.image && !existingUser.avatarUrl) existingUser.avatarUrl = profile.image
        existingUser.lastLoginAt = new Date()
        await existingUser.save()
        return existingUser
    }

    const username = await buildUniqueUsername(email, profile.name)
    return User.create({
        username,
        email,
        name: profile.name || undefined,
        avatarUrl: profile.image || undefined,
        passwordSetupRequired: true,
        roles: await (await import("@/features/perfix/server/settings")).signupRoleIds(),
        status: "active",
        deleted: false,
        lastLoginAt: new Date(),
    })
}

/**
 * Opções estáticas (sessão JWT, callbacks e login por senha) — suficientes para `getServerSession`.
 * A rota `/api/auth/[...nextauth]` usa `buildAuthOptions()`, que acrescenta o Google configurado.
 */
export const authOptions: NextAuthOptions = {
    secret: process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET,
    session: {
        strategy: "jwt",
        maxAge: PERSISTENT_SESSION_MAX_AGE_SECONDS,
        updateAge: SESSION_UPDATE_AGE_SECONDS,
    },
    pages: {
        signIn: withBasePath('/sign-in'),
    },
    providers: buildAuthProviders(),
    callbacks: {
        async signIn({ account, profile, user }) {
            if (account?.provider !== "google") return true

            const googleProfile = profile as { email?: string | null; name?: string | null; picture?: string | null } | undefined
            let localUser: Awaited<ReturnType<typeof findOrCreateGoogleUser>>
            try {
                localUser = await findOrCreateGoogleUser({
                    email: googleProfile?.email ?? user.email,
                    name: googleProfile?.name ?? user.name,
                    image: googleProfile?.picture ?? user.image,
                })
            } catch (error) {
                if ((error as { code?: unknown } | null)?.code === "SIGNUP_UNAVAILABLE") {
                    logger.warn({ code: "SIGNUP_UNAVAILABLE", provider: "google" }, "Primeiro login Google bloqueado: perfil padrão Perfix indisponível")
                    return withBasePath(`/sign-in?error=${SIGNUP_UNAVAILABLE_ERROR}`)
                }
                // O NextAuth engole o erro lançado aqui e cai na página genérica de erro dele. Loga
                // só metadados (o E11000 carrega o valor duplicado, que pode ser o email) e devolve
                // o usuário para a nossa tela de login com uma mensagem em pt-BR.
                logger.error({ provider: "google", ...errorMetadata(error) }, "Falha no login com Google")
                return withBasePath(`/sign-in?error=${GOOGLE_SIGNIN_FAILED_ERROR}`)
            }

            if (!localUser) return false


            user.id = localUser._id.toString()
            user.email = localUser.email
            user.name = localUser.name || localUser.username
            user.image = localUser.avatarUrl
            user.username = localUser.username
            user.status = localUser.status

            return true
        },
        async jwt({ token, user }) {
            delete token.role
            if (user) {
                token.id = user.id
                token.username = user.username
                token.status = user.status
                token.sessionVersion = await currentSessionVersion(user.id)
                token.sessionRenewedAt = nowSeconds()
                return token
            }
            // DND-79: trocar a senha (recuperação, convite) sobe a `sessionVersion` do usuário e encerra os tokens
            // emitidos antes. Token antigo sem a versão vale como 0 (as sessões abertas antes da DND-79 continuam).
            if (typeof token.id === "string" && !(await sessionStillValid(token.id, token.sessionVersion))) return {}
            // Duração e renovação da integração Autenticação. Na estratégia JWT, o next-auth v4 reemite o cookie a cada
            // leitura e ignora o `updateAge`: o prazo real fica no token (`sessionRenewedAt`), renovado no máximo uma vez
            // por intervalo de renovação, e a sessão expira `maxAge` depois da última renovação.
            if (typeof token.id === "string") {
                const { maxAgeSeconds, updateAgeSeconds } = await getAuthIntegrationSettings()
                const renewal = renewSessionWindow(token, nowSeconds(), { maxAgeSeconds, updateAgeSeconds })
                if (renewal === "expired") return {}
                token.sessionRenewedAt = renewal
            }
            return token
        },
        async session({ session, token }) {
            // Token encerrado (`jwt` devolveu vazio): sem usuário, a pessoa volta a ser visitante.
            if (typeof token.id !== "string") return { expires: session.expires } as Session
            if (session.user) {
                const userId = typeof token.id === "string" ? token.id : null
                session.user.id = String(token.id)
                session.user.username = typeof token.username === "string" ? token.username : null
                session.user.status = token.status === "inactive" ? "inactive" : "active"

                if (userId) {
                    await dbConnect()
                    const user = await User.findOne({ _id: userId, deleted: { $ne: true } }).lean()
                    if (user) {
                        session.user.name = user.name || user.username
                        session.user.email = user.email
                        session.user.image = user.avatarUrl || null
                        session.user.username = user.username
                        session.user.status = user.status
                    }
                }
            }
            return session
        },
    },
}

const nowSeconds = () => Math.floor(Date.now() / 1000)

/**
 * Janela da sessão JWT: `"expired"` quando passou `maxAge` desde a última renovação; senão, o novo instante de
 * renovação (o mesmo de antes até completar o intervalo de renovação). Token sem a marca (emitido antes da DND-79) usa
 * o `iat` do próprio token.
 */
export function renewSessionWindow(token: { sessionRenewedAt?: unknown; iat?: unknown }, now: number, window: { maxAgeSeconds: number; updateAgeSeconds: number }): number | "expired" {
    const renewedAt = typeof token.sessionRenewedAt === "number" ? token.sessionRenewedAt : typeof token.iat === "number" ? token.iat : now
    if (now - renewedAt > window.maxAgeSeconds) return "expired"
    return now - renewedAt >= window.updateAgeSeconds ? now : renewedAt
}

/** Versão das sessões do usuário (0 sem o campo). */
export async function currentSessionVersion(userId: string): Promise<number> {
    const mongoose = (await import("mongoose")).default
    if (!mongoose.isObjectIdOrHexString(userId)) return 0
    await dbConnect()
    const user = await User.findById(userId).select({ sessionVersion: 1 }).lean()
    return user?.sessionVersion ?? 0
}

/** O token ainda vale? A versão gravada nele precisa ser a do usuário (ausente nos dois = 0). */
export async function sessionStillValid(userId: string, tokenVersion: unknown): Promise<boolean> {
    try {
        return (typeof tokenVersion === "number" ? tokenVersion : 0) === (await currentSessionVersion(userId))
    } catch (error) {
        // Banco fora do ar: não derruba todas as sessões; a leitura seguinte confere de novo.
        logger.warn({ errorName: error instanceof Error ? error.name : typeof error }, "[auth] Versão da sessão não conferida")
        return true
    }
}

/** Configuração da integração Autenticação resolvida para o NextAuth. */
export interface AuthIntegrationSettings {
    google: GoogleOAuthCredentials | null
    emailPassword: boolean
    maxAgeSeconds: number
    updateAgeSeconds: number
}

/**
 * Integração Autenticação (`auth`, DND-79; antes "Autenticação Google"): Google, métodos de entrada e duração da
 * sessão. Indisponível (banco fora do ar), cai no comportamento de antes: e-mail e senha, sem Google, sessão
 * persistente. SOMENTE servidor.
 */
export async function getAuthIntegrationSettings(): Promise<AuthIntegrationSettings> {
    try {
        const [{ getIntegrationConfig }, { effectiveSignInMethods }] = await Promise.all([import("@/lib/integrations/config"), import("@nandobfer/integracoes/auth")])
        const config = await getIntegrationConfig("auth")
        const googleConfigured = Boolean(config.clientId && config.clientSecret)
        const methods = effectiveSignInMethods({ emailPasswordEnabled: config.emailPasswordEnabled, googleEnabled: config.googleEnabled, googleConfigured })
        return {
            google: methods.google && config.clientId && config.clientSecret ? { clientId: config.clientId, clientSecret: config.clientSecret } : null,
            emailPassword: methods.emailPassword,
            maxAgeSeconds: Math.round(config.sessionMaxAgeDays * DAY_SECONDS),
            updateAgeSeconds: Math.round(config.sessionUpdateAgeDays * DAY_SECONDS),
        }
    } catch (error) {
        logger.error({ errorName: error instanceof Error ? error.name : typeof error }, "[auth] Configuração da Autenticação indisponível")
        return { google: null, emailPassword: true, maxAgeSeconds: PERSISTENT_SESSION_MAX_AGE_SECONDS, updateAgeSeconds: SESSION_UPDATE_AGE_SECONDS }
    }
}

/** Credenciais do Google da integração; `null` quando desligado, incompleto ou indisponível. SOMENTE servidor. */
export async function getGoogleOAuthCredentials(): Promise<GoogleOAuthCredentials | null> {
    return (await getAuthIntegrationSettings()).google
}

/** Opções completas da rota do NextAuth, com os providers e a sessão resolvidos na hora. */
export async function buildAuthOptions(): Promise<NextAuthOptions> {
    const settings = await getAuthIntegrationSettings()
    return {
        ...authOptions,
        session: { strategy: "jwt", maxAge: settings.maxAgeSeconds, updateAge: settings.updateAgeSeconds },
        providers: buildAuthProviders(settings.google, settings.emailPassword),
    }
}
