import { beforeEach, describe, expect, it, vi } from "vitest"

const users = vi.hoisted(() => ({ sessionVersion: 0 as number | undefined, fail: false }))
const authConfig = vi.hoisted(() => ({ value: null as null | Record<string, unknown>, fail: false }))

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn().mockResolvedValue(undefined) }))
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn() } }))
vi.mock("@/features/users/models/user", () => ({
    User: {
        findById: vi.fn(() => ({
            select: () => ({
                lean: async () => {
                    if (users.fail) throw new Error("banco fora")
                    return { sessionVersion: users.sessionVersion }
                },
            }),
        })),
        findOne: vi.fn(() => ({ lean: async () => ({ name: "Herói", username: "hero", email: "hero@example.com", status: "active" }) })),
    },
}))
vi.mock("@/lib/integrations/config", () => ({
    getIntegrationConfig: vi.fn(async () => {
        if (authConfig.fail) throw new Error("central fora")
        return authConfig.value
    }),
}))

import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import { encode } from "next-auth/jwt"
import { afterEach } from "vitest"
import { authOptions, buildAuthOptions, renewSessionWindow, sessionStillValid } from "@/features/auth/auth-options"

const USER_ID = "6650f1a2b3c4d5e6f7a8b9c0"
const jwt = authOptions.callbacks!.jwt!
const session = authOptions.callbacks!.session!

describe("sessionVersion no next-auth (DND-79, D7)", () => {
    beforeEach(() => {
        users.sessionVersion = 0
        users.fail = false
    })

    it("o login grava a versão atual do usuário no token", async () => {
        users.sessionVersion = 4
        const token = await jwt({ token: {}, user: { id: USER_ID, username: "hero", status: "active" } } as never)
        expect(token).toMatchObject({ id: USER_ID, sessionVersion: 4 })
    })

    it("token emitido antes da troca de senha é encerrado; o da versão atual continua", async () => {
        users.sessionVersion = 1
        expect(await jwt({ token: { id: USER_ID, sessionVersion: 0 } } as never)).toEqual({})
        expect(await jwt({ token: { id: USER_ID, sessionVersion: 1 } } as never)).toMatchObject({ id: USER_ID })
    })

    it("tokens de antes da DND-79 (sem versão) continuam valendo enquanto ninguém trocou a senha", async () => {
        users.sessionVersion = undefined
        expect(await sessionStillValid(USER_ID, undefined)).toBe(true)
        users.sessionVersion = 1
        expect(await sessionStillValid(USER_ID, undefined)).toBe(false)
    })

    it("banco fora do ar não derruba as sessões", async () => {
        users.fail = true
        expect(await sessionStillValid(USER_ID, 0)).toBe(true)
    })

    it("token encerrado vira sessão sem usuário (visitante)", async () => {
        const result = await session({ session: { expires: "2099-01-01", user: { name: "x" } }, token: {} } as never)
        expect(result).toEqual({ expires: "2099-01-01" })
    })
})

describe("integração Autenticação no next-auth", () => {
    beforeEach(() => {
        authConfig.fail = false
    })

    it("Google e e-mail e senha seguem os métodos da integração; a sessão usa a duração configurada", async () => {
        authConfig.value = { emailPasswordEnabled: true, googleEnabled: true, clientId: "id", clientSecret: "segredo", sessionMaxAgeDays: 10, sessionUpdateAgeDays: 1 }
        const options = await buildAuthOptions()
        expect(options.providers.map((provider) => provider.id)).toEqual(["credentials", "google"])
        expect(options.session).toMatchObject({ strategy: "jwt", maxAge: 10 * 86_400, updateAge: 86_400 })
    })

    it("Google desligado ou sem credenciais não entra; e-mail e senha não some sem um método alternativo", async () => {
        authConfig.value = { emailPasswordEnabled: true, googleEnabled: false, clientId: "id", clientSecret: "segredo", sessionMaxAgeDays: 7300, sessionUpdateAgeDays: 30 }
        expect((await buildAuthOptions()).providers.map((provider) => provider.id)).toEqual(["credentials"])
        authConfig.value = { emailPasswordEnabled: false, googleEnabled: true, sessionMaxAgeDays: 7300, sessionUpdateAgeDays: 30 }
        expect((await buildAuthOptions()).providers.map((provider) => provider.id)).toEqual(["credentials"])
    })

    it("com a central indisponível, cai no comportamento de antes (e-mail e senha, sessão persistente)", async () => {
        authConfig.fail = true
        const options = await buildAuthOptions()
        expect(options.providers.map((provider) => provider.id)).toEqual(["credentials"])
        expect(options.session?.maxAge).toBe(60 * 60 * 24 * 365 * 20)
    })
})

describe("duração e renovação da sessão pelo endpoint do next-auth (JWT, relógio controlado)", () => {
    const SECRET = "segredo-de-teste-da-sessao"
    const DAY = 86_400
    const COOKIE = "next-auth.session-token"
    const start = new Date("2026-01-01T00:00:00Z")

    beforeEach(() => {
        vi.stubEnv("NEXTAUTH_SECRET", SECRET)
        vi.stubEnv("NEXTAUTH_URL", "http://localhost:4005")
        vi.useFakeTimers({ toFake: ["Date"] })
        vi.setSystemTime(start)
        users.sessionVersion = 0
        users.fail = false
        authConfig.fail = false
        authConfig.value = { emailPasswordEnabled: true, googleEnabled: false, sessionMaxAgeDays: 30, sessionUpdateAgeDays: 7 }
    })
    afterEach(() => {
        vi.useRealTimers()
        vi.unstubAllEnvs()
    })

    // O handler interno do next-auth v4 (o mesmo que responde `/api/auth/session`); o pacote não exporta "./core".
    const authHandler = async () => {
        const core = (await import(join(dirname(createRequire(import.meta.url).resolve("next-auth")), "core/index.js"))) as { AuthHandler: (params: unknown) => Promise<{ body?: unknown; cookies?: { name: string; value: string }[] }> }
        return core.AuthHandler
    }

    async function readSession(token: string) {
        const AuthHandler = await authHandler()
        const options = { ...(await buildAuthOptions()), secret: SECRET }
        const response = await AuthHandler({ req: { action: "session", method: "GET", cookies: { [COOKIE]: token }, headers: {}, origin: "http://localhost:4005" }, options })
        const cookie = response.cookies?.find((item) => item.name === COOKIE && item.value)
        const decoded = cookie ? ((await (await import("next-auth/jwt")).decode({ token: cookie.value, secret: SECRET })) as Record<string, unknown> | null) : null
        return { body: response.body as { user?: unknown } | Record<string, never>, token: cookie?.value ?? null, renewedAt: decoded?.sessionRenewedAt as number | undefined }
    }

    const loginToken = (renewedAt: number) => encode({ secret: SECRET, token: { id: "6650f1a2b3c4d5e6f7a8b9c0", sessionVersion: 0, sessionRenewedAt: renewedAt } })

    it("dentro do intervalo de renovação a leitura não renova; depois dele, renova", async () => {
        const t0 = Math.floor(start.getTime() / 1000)
        let token = await loginToken(t0)

        vi.setSystemTime(new Date(start.getTime() + 60_000))
        let read = await readSession(token)
        expect(read.body.user).toBeDefined()
        expect(read.renewedAt).toBe(t0)

        vi.setSystemTime(new Date(start.getTime() + 8 * DAY * 1000))
        token = read.token!
        read = await readSession(token)
        expect(read.renewedAt).toBe(t0 + 8 * DAY)
    })

    it("expira maxAge depois da última renovação, mesmo com o cookie reemitido a cada leitura", async () => {
        const t0 = Math.floor(start.getTime() / 1000)
        let token = await loginToken(t0)
        // Leituras diárias até o dia 6 (abaixo do intervalo de 7): nenhuma renova, mas o cookie é reemitido em todas.
        for (let day = 1; day <= 6; day++) {
            vi.setSystemTime(new Date(start.getTime() + day * DAY * 1000))
            const read = await readSession(token)
            expect(read.renewedAt, `dia ${day}`).toBe(t0)
            token = read.token!
        }
        // O cookie reemitido no dia 6 ainda seria aceito pelo next-auth (exp no dia 36), mas a sessão venceu no dia 30.
        vi.setSystemTime(new Date(start.getTime() + 31 * DAY * 1000))
        const expired = await readSession(token)
        expect(expired.body).not.toHaveProperty("user")
    })

    it("tela aberta: a revalidação periódica mantém a sessão viva além do prazo original (2 dias, renovação de 1 dia)", async () => {
        const { SESSION_REFETCH_INTERVAL_SECONDS } = await import("@/features/auth/session-refresh")
        authConfig.value = { emailPasswordEnabled: true, googleEnabled: false, sessionMaxAgeDays: 2, sessionUpdateAgeDays: 1 }
        const t0 = Math.floor(start.getTime() / 1000)
        let token = await loginToken(t0)
        // O SessionProvider consulta /api/auth/session a cada intervalo; o navegador guarda o cookie devolvido.
        for (let elapsed = SESSION_REFETCH_INTERVAL_SECONDS; elapsed <= 3 * DAY; elapsed += SESSION_REFETCH_INTERVAL_SECONDS) {
            vi.setSystemTime(new Date((t0 + elapsed) * 1000))
            const read = await readSession(token)
            expect(read.body, `após ${elapsed / 3600} h`).toHaveProperty("user")
            token = read.token!
        }
        // Já no terceiro dia (além dos 2 dias do login), a sessão segue ativa e foi renovada no último dia.
        const final = await readSession(token)
        expect(final.renewedAt).toBeGreaterThan(t0 + 2 * DAY)
    })

    it("tela aberta com uma consulta perdida por falha de rede: a consulta seguinte ainda renova o cookie", async () => {
        const { SESSION_REFETCH_INTERVAL_SECONDS } = await import("@/features/auth/session-refresh")
        authConfig.value = { emailPasswordEnabled: true, googleEnabled: false, sessionMaxAgeDays: 2, sessionUpdateAgeDays: 1 }
        const t0 = Math.floor(start.getTime() / 1000)
        let token = await loginToken(t0)
        const lost = new Set([Math.round((DAY + 3600) / SESSION_REFETCH_INTERVAL_SECONDS)])
        for (let tick = 1; tick * SESSION_REFETCH_INTERVAL_SECONDS <= 3 * DAY; tick++) {
            vi.setSystemTime(new Date((t0 + tick * SESSION_REFETCH_INTERVAL_SECONDS) * 1000))
            if (lost.has(tick)) continue // a consulta não chegou ao servidor; o navegador segue com o cookie de antes
            const read = await readSession(token)
            expect(read.body, `tick ${tick}`).toHaveProperty("user")
            token = read.token!
        }
        expect((await readSession(token)).renewedAt).toBeGreaterThan(t0 + 2 * DAY)
    })

    it("renewSessionWindow: token antigo sem a marca usa o iat", () => {
        expect(renewSessionWindow({ iat: 100 }, 150, { maxAgeSeconds: 1000, updateAgeSeconds: 100 })).toBe(100)
        expect(renewSessionWindow({ iat: 100 }, 250, { maxAgeSeconds: 1000, updateAgeSeconds: 100 })).toBe(250)
        expect(renewSessionWindow({ iat: 100 }, 1200, { maxAgeSeconds: 1000, updateAgeSeconds: 100 })).toBe("expired")
    })
})
