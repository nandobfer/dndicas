import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { makeRequest, readJson } from "../helpers/http"

vi.mock("@/lib/db", async () => (await import("./mocks")).dbModule)
vi.mock("@/core/realtime/pusher-service", async () => (await import("./mocks")).pusherModule)
vi.mock("@/lib/logger", async () => (await import("./mocks")).loggerModule)

const mocks = await import("./mocks")
const { createExternalApp, regenerateExternalAppSecret, updateExternalApp } = await import("@/features/external-apps/server/apps-service")
const { publishExternalAppHandoff } = await import("@/features/external-apps/server/handoff-service")
const { ExternalAppModel } = await import("@/features/external-apps/models/external-app")
const secretBox = await import("@/lib/crypto/secretBox")
const route = await import("@/app/api/external-apps/exchange/route")

const CHANNEL = "canalAleatorio_0123456789"
const NONCE = "nonce-0123456789"

interface ExchangeBody {
    success: boolean
    data?: Record<string, unknown>
    code?: string
    error?: string
}

async function exchange(handoffToken: string, secret: string | null) {
    const response = await route.POST(
        makeRequest("http://localhost/api/external-apps/exchange", {
            method: "POST",
            headers: { "content-type": "application/json", ...(secret ? { authorization: `Bearer ${secret}` } : {}) },
            body: JSON.stringify({ handoffToken }),
        }),
    )
    return { status: response.status, body: await readJson<ExchangeBody>(response), headers: response.headers }
}

async function issueToken(userId: string, clientId: string): Promise<string> {
    mocks.pusherTrigger.mockClear()
    await publishExternalAppHandoff({ authorizer: { userId }, clientId, channelId: CHANNEL, nonce: NONCE })
    const payload = mocks.pusherTrigger.mock.calls[0]?.[2] as { handoffToken: string }
    return payload.handoffToken
}

beforeAll(async () => {
    await mocks.startMongo("external_apps_exchange_test")
}, 180_000)

afterAll(async () => {
    await mocks.stopMongo()
}, 30_000)

beforeEach(async () => {
    mocks.resetMocks()
    await mocks.clearCollections()
})

describe("POST /api/external-apps/exchange (DND-82)", () => {
    it("caminho feliz: devolve só { userId, name, email, image }, marca o uso e confirma no canal sem o token", async () => {
        const userId = await mocks.seedUser()
        const { app, secret } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        const token = await issueToken(userId, "bardin")
        mocks.pusherTrigger.mockClear()
        mocks.recordAudit.mockClear()

        const result = await exchange(token, secret)

        expect(result.status).toBe(200)
        expect(result.body).toEqual({ success: true, data: { userId, name: "Ana Aventureira", email: "ana@example.com", image: "https://cdn.example.com/ana.png" } })
        expect(result.headers.get("access-control-allow-origin")).toBeNull()
        expect((await ExternalAppModel.findById(app.id).lean())?.lastUsedAt).toBeInstanceOf(Date)
        expect(mocks.pusherTrigger).toHaveBeenCalledWith(`app-auth-${CHANNEL}`, "app-auth-completed", { nonce: NONCE, ok: true })
        expect(mocks.recordAudit).toHaveBeenCalledWith(expect.objectContaining({ userId, entidade: "AppExterno", acao: "LOGIN", depois: { app: "bardin", conexao: expect.any(String) } }))
        expect(mocks.everythingLogged()).not.toContain(token)
        expect(mocks.everythingLogged()).not.toContain(secret)
        expect(JSON.stringify(mocks.pusherTrigger.mock.calls)).not.toContain(token)
    })

    it("usuário sem nome usa o username, e sem avatar devolve image null", async () => {
        const userId = await mocks.seedUser({ name: undefined, avatarUrl: undefined, username: "bruno" })
        const { secret } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        const result = await exchange(await issueToken(userId, "bardin"), secret)
        expect(result.body.data).toMatchObject({ name: "bruno", image: null })
    })

    it("aceita o token uma única vez", async () => {
        const userId = await mocks.seedUser()
        const { secret } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        const token = await issueToken(userId, "bardin")
        expect((await exchange(token, secret)).status).toBe(200)
        const again = await exchange(token, secret)
        expect(again.status).toBe(409)
        expect(again.body.code).toBe("TOKEN_ALREADY_USED")
    })

    it("uso único sem depender de índice secundário: duas trocas simultâneas na coleção recém-criada, só uma passa", async () => {
        const userId = await mocks.seedUser()
        const { secret } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        const token = await issueToken(userId, "bardin")
        const { ExternalAppHandoffUseModel } = await import("@/features/external-apps/models/handoff-use")
        await ExternalAppHandoffUseModel.collection.drop().catch(() => undefined)

        const results = await Promise.all([exchange(token, secret), exchange(token, secret), exchange(token, secret)])

        expect(results.map((result) => result.status).sort()).toEqual([200, 409, 409])
        const indexes = await ExternalAppHandoffUseModel.collection.indexes().catch(() => [])
        expect(indexes.filter((index) => index.unique && index.name !== "_id_")).toEqual([])
    })

    it("recusa token expirado", async () => {
        const userId = await mocks.seedUser()
        const { secret } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        const now = Date.now()
        const spy = vi.spyOn(Date, "now").mockReturnValue(now - 6 * 60 * 1000)
        const token = await issueToken(userId, "bardin")
        spy.mockRestore()
        const result = await exchange(token, secret)
        expect(result.status).toBe(400)
        expect(result.body.code).toBe("INVALID_TOKEN")
    })

    it("recusa token adulterado ou de outro formato", async () => {
        const { secret } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        const result = await exchange("abc.def", secret)
        expect(result.status).toBe(400)
        expect(result.body.code).toBe("INVALID_TOKEN")
    })

    it("recusa token emitido para outro app", async () => {
        const userId = await mocks.seedUser()
        await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        const other = await createExternalApp({ clientId: "outro-app", name: "Outro", allowedOrigins: [] }, mocks.actorId)
        const token = await issueToken(userId, "bardin")
        const result = await exchange(token, other.secret)
        expect(result.status).toBe(403)
        expect(result.body.code).toBe("WRONG_APP")
    })

    it("recusa credencial ausente, inválida ou anterior à regeneração", async () => {
        const userId = await mocks.seedUser()
        const { app, secret } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        const token = await issueToken(userId, "bardin")
        expect((await exchange(token, null)).body.code).toBe("INVALID_CREDENTIAL")
        expect((await exchange(token, "dndicas_app_inexistente")).status).toBe(401)
        expect((await exchange(token, "outro_formato")).status).toBe(401)
        await regenerateExternalAppSecret(app.id, mocks.actorId)
        const stale = await exchange(token, secret)
        expect(stale.status).toBe(401)
        expect(stale.body.code).toBe("INVALID_CREDENTIAL")
    })

    it("recusa app inativo", async () => {
        const userId = await mocks.seedUser()
        const { app, secret } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        const token = await issueToken(userId, "bardin")
        await updateExternalApp(app.id, { version: app.version, active: false }, mocks.actorId)
        const result = await exchange(token, secret)
        expect(result.status).toBe(403)
        expect(result.body.code).toBe("APP_INACTIVE")
    })

    it.each([
        ["inativo", { status: "inactive" }],
        ["excluído", { deleted: true }],
    ])("recusa usuário %s e consome o token mesmo assim", async (_label, overrides) => {
        const userId = await mocks.seedUser(overrides)
        const { secret } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        const token = await issueToken(userId, "bardin")
        const result = await exchange(token, secret)
        expect(result.status).toBe(403)
        expect(result.body.code).toBe("USER_INACTIVE")
        expect((await exchange(token, secret)).body.code).toBe("TOKEN_ALREADY_USED")
    })

    it("a autenticação compara só o hash: nunca decifra a credencial guardada", async () => {
        const userId = await mocks.seedUser()
        const { secret } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        const token = await issueToken(userId, "bardin")
        const decrypt = vi.spyOn(secretBox.secretBox, "decrypt")
        expect((await exchange(token, secret)).status).toBe(200)
        expect(decrypt).not.toHaveBeenCalled()
        decrypt.mockRestore()
    })

    it("erro inesperado não leva o corpo, o token nem a credencial para o log", async () => {
        const userId = await mocks.seedUser()
        const { secret } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        const token = await issueToken(userId, "bardin")
        const spy = vi.spyOn(ExternalAppModel, "findOne").mockImplementationOnce(() => {
            throw new Error("falha do banco")
        })
        const result = await exchange(token, secret)
        spy.mockRestore()
        expect(result.status).toBe(500)
        expect(mocks.logApiError).toHaveBeenCalled()
        expect(mocks.everythingLogged()).not.toContain(token)
        expect(mocks.everythingLogged()).not.toContain(secret)
    })

    it("recusa o preflight do navegador, sem cabeçalhos CORS", async () => {
        const response = route.OPTIONS()
        expect(response.status).toBe(405)
        expect(response.headers.get("access-control-allow-origin")).toBeNull()
    })
})
