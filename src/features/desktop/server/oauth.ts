import type { NextAuthOptions } from "next-auth"
import { getServerSession } from "next-auth"
import { decode, encode } from "next-auth/jwt"
import CredentialsProvider from "next-auth/providers/credentials"
import { cookies, headers } from "next/headers"
import type { NextRequest, NextResponse } from "next/server"
import { readViewAs, VIEW_AS_COOKIE, VIEW_AS_TAB_COOKIE } from "@nandobfer/perfix"
import { authOptions } from "@/features/auth/auth-options"
import { publicPageOf } from "@/features/external-apps/server/request-origin"
import { withBasePath } from "@/lib/base-path"
import { DESKTOP_AUTH_PATH, DESKTOP_FLOW_HEADER, DESKTOP_PROVIDER, desktopAuthPage, LOGIN_LIFETIME_MS, REFERENCE_PATTERN } from "../login-contract"
import { exchangeLogin } from "./login-service"
import { exchangeSchema } from "./schemas"

/**
 * O Google do desktop passa pelo mesmo endereço de retorno do site, mas com cookies próprios: a sessão que a pessoa já
 * tem no navegador não é lida, trocada nem encerrada. A sessão isolada dura o tempo da tentativa e só serve para confirmar.
 */
const NAMES = {
    sessionToken: "dndicas-desktop.session",
    callbackUrl: "dndicas-desktop.callback",
    state: "dndicas-desktop.state",
    pkceCodeVerifier: "dndicas-desktop.pkce",
} as const
const MAX_AGE = LOGIN_LIFETIME_MS / 1000

function isolatedCookies(secure: boolean): NextAuthOptions["cookies"] {
    const options = { httpOnly: true, sameSite: "lax" as const, path: "/", secure }
    return {
        sessionToken: { name: NAMES.sessionToken, options },
        callbackUrl: { name: NAMES.callbackUrl, options },
        state: { name: NAMES.state, options: { ...options, maxAge: MAX_AGE } },
        pkceCodeVerifier: { name: NAMES.pkceCodeVerifier, options: { ...options, maxAge: MAX_AGE } },
    }
}

const secretOf = () => authOptions.secret ?? process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET ?? ""

/** O retorno do Google é do desktop quando o `state` recebido é o que está assinado no cookie isolado. */
async function returnsToDesktop(request: NextRequest) {
    const state = request.nextUrl.searchParams.get("state")
    const token = request.cookies.get(NAMES.state)?.value
    if (!state || !token) return false
    try {
        return (await decode({ token, secret: secretOf(), salt: NAMES.state }))?.value === state
    } catch {
        return false
    }
}

function referenceIn(address: string | null | undefined) {
    try {
        const reference = new URL(address ?? "", "https://interno.invalid").searchParams.get("pedido")
        return reference && REFERENCE_PATTERN.test(reference) ? reference : null
    } catch {
        return null
    }
}

const exchangeProvider = () =>
    CredentialsProvider({
        id: DESKTOP_PROVIDER,
        name: "Dndicas Desktop",
        credentials: { reference: {}, proof: {} },
        async authorize(credentials) {
            const parsed = exchangeSchema.safeParse(credentials)
            return parsed.success ? exchangeLogin(parsed.data.reference, parsed.data.proof) : null
        },
    })

/** Ajusta as opções do Auth.js quando a requisição é do login do desktop. As demais seguem intactas. */
export async function withDesktopFlow(request: NextRequest, [action, provider]: string[], options: NextAuthOptions): Promise<NextAuthOptions> {
    const google = options.providers.some(({ id }) => id === "google")
    if (!google) return options
    // O cliente do Auth.js só usa providers que estão na lista pública.
    if (action === "providers") return { ...options, providers: [...options.providers, exchangeProvider()] }
    if (action === "callback" && provider === DESKTOP_PROVIDER) return { ...options, providers: [exchangeProvider()] }
    if (provider !== "google") return options
    const starting = action === "signin" && request.method === "POST" && request.headers.has(DESKTOP_FLOW_HEADER)
    if (!starting && !(action === "callback" && (await returnsToDesktop(request)))) return options

    const reference = referenceIn(starting ? request.headers.get("referer") : request.cookies.get(NAMES.callbackUrl)?.value)
    const page = withBasePath(reference ? desktopAuthPage(reference) : DESKTOP_AUTH_PATH)
    const signIn = options.callbacks?.signIn
    return {
        ...options,
        providers: options.providers.filter(({ id }) => id === "google"),
        cookies: isolatedCookies(publicPageOf(request).protocol === "https:"),
        session: { ...options.session, maxAge: MAX_AGE },
        jwt: { ...options.jwt, maxAge: MAX_AGE },
        pages: { signIn: page, error: page },
        callbacks: {
            ...options.callbacks,
            async signIn(params) {
                const result = (await signIn?.(params)) ?? true
                if (typeof result !== "string") return result
                // As recusas do login comum voltam para `/sign-in`; aqui, para a página da tentativa.
                const error = new URL(result, "https://interno.invalid").searchParams.get("error") ?? "Callback"
                return `${page}${page.includes("?") ? "&" : "?"}error=${encodeURIComponent(error)}`
            },
        },
    }
}

export interface DesktopIdentity {
    id: string
    name: string
    email: string
    image: string | null
}

/** Conta escolhida no Google para esta autorização. Nunca a sessão comum do navegador. */
export async function desktopIdentity(): Promise<DesktopIdentity | null> {
    const session = await getServerSession({ ...authOptions, cookies: isolatedCookies(true) })
    const user = session?.user
    if (!user?.id || user.status !== "active") return null
    return { id: user.id, name: user.name || user.username || "Sua conta", email: user.email ?? "", image: user.image ?? null }
}

const CONFIRMATION = "dndicas-desktop.confirmation"

/**
 * Prova de que a página mostrou esta conta para esta tentativa. A sessão isolada é uma só por navegador, e outra aba pode
 * trocá-la depois. Vale uma vez porque a tentativa decidida não volta a ficar pendente.
 */
export const signConfirmation = (reference: string, userId: string) => encode({ token: { reference, userId }, secret: secretOf(), salt: CONFIRMATION, maxAge: MAX_AGE })

export async function confirms(token: string, reference: string, userId: string): Promise<boolean> {
    try {
        const shown = await decode({ token, secret: secretOf(), salt: CONFIRMATION })
        return shown?.reference === reference && shown.userId === userId
    } catch {
        return false
    }
}

/** "Visualizar como" ligado nesta aba: a autorização é só da identidade real. */
export async function simulating(): Promise<boolean> {
    const [h, c] = await Promise.all([headers(), cookies()])
    const parsed = readViewAs({ header: h.get("x-perfix-view-as"), tabMapCookie: c.get(VIEW_AS_COOKIE)?.value, tabCookie: c.get(VIEW_AS_TAB_COOKIE)?.value })
    return parsed.invalid || Boolean(parsed.viewAs)
}

export function clearDesktopIdentity(response: NextResponse) {
    for (const name of Object.values(NAMES)) response.cookies.set(name, "", { path: "/", maxAge: 0, httpOnly: true, sameSite: "lax" })
    return response
}
