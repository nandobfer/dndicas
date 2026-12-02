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
        findOne: vi.fn(),
    },
}))
vi.mock("@/lib/integrations/config", () => ({
    getIntegrationConfig: vi.fn(async () => {
        if (authConfig.fail) throw new Error("central fora")
        return authConfig.value
    }),
}))

import { authOptions, buildAuthOptions, sessionStillValid } from "@/features/auth/auth-options"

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
