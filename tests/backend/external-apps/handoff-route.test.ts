import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { makeRequest, readJson } from "../helpers/http"

vi.mock("@/lib/db", async () => (await import("./mocks")).dbModule)
vi.mock("@/core/realtime/pusher-service", async () => (await import("./mocks")).pusherModule)
vi.mock("@/lib/logger", async () => (await import("./mocks")).loggerModule)
vi.mock("@/core/auth/server", async () => (await import("./mocks")).authModule)

const mocks = await import("./mocks")
const { createExternalApp, updateExternalApp } = await import("@/features/external-apps/server/apps-service")
const { verifyExternalAppHandoffToken } = await import("@/features/external-apps/server/handoff-token")
const handoffRoute = await import("@/app/api/external-apps/handoff/route")
const publicRoute = await import("@/app/api/external-apps/public/[clientId]/route")
const configRoute = await import("@/app/api/external-apps/connect-config/route")

const CHANNEL = "canalAleatorio_0123456789"
const NONCE = "nonce-0123456789"

interface Body {
    success: boolean
    data?: Record<string, unknown>
    code?: string
    error?: string
}

async function postHandoff(body: Record<string, unknown>) {
    const response = await handoffRoute.POST(makeRequest("http://localhost/api/external-apps/handoff", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }), { params: Promise.resolve({}) })
    return { status: response.status, body: await readJson<Body>(response) }
}

beforeAll(async () => {
    await mocks.startMongo("external_apps_handoff_test")
}, 180_000)

afterAll(async () => {
    await mocks.stopMongo()
}, 30_000)

beforeEach(async () => {
    mocks.resetMocks()
    await mocks.clearCollections()
})

describe("POST /api/external-apps/handoff (DND-82)", () => {
    it("sem sessão responde 401 e não publica", async () => {
        await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        const result = await postHandoff({ app: "bardin", channelId: CHANNEL, nonce: NONCE })
        expect(result.status).toBe(401)
        expect(mocks.pusherTrigger).not.toHaveBeenCalled()
    })

    it("app inexistente ou inativo responde 404 e não publica", async () => {
        mocks.session.userId = await mocks.seedUser()
        expect((await postHandoff({ app: "nao-existe", channelId: CHANNEL, nonce: NONCE })).status).toBe(404)
        const { app } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        await updateExternalApp(app.id, { version: app.version, active: false }, mocks.actorId)
        const inactive = await postHandoff({ app: "bardin", channelId: CHANNEL, nonce: NONCE })
        expect(inactive.status).toBe(404)
        expect(inactive.body.code).toBe("APP_NOT_AUTHORIZED")
        expect(mocks.pusherTrigger).not.toHaveBeenCalled()
    })

    it("canal curto ou nonce inválido responde 400", async () => {
        mocks.session.userId = await mocks.seedUser()
        await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        expect((await postHandoff({ app: "bardin", channelId: "curto123", nonce: NONCE })).status).toBe(400)
        expect((await postHandoff({ app: "bardin", channelId: CHANNEL, nonce: "x" })).status).toBe(400)
        expect(mocks.pusherTrigger).not.toHaveBeenCalled()
    })

    it("caminho feliz publica app-auth-ready no canal do app com um token ligado ao app", async () => {
        const userId = await mocks.seedUser()
        mocks.session.userId = userId
        const { app } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        const result = await postHandoff({ app: "bardin", channelId: CHANNEL, nonce: NONCE })
        expect(result).toEqual({ status: 200, body: { success: true, data: { appName: "Bardin" } } })
        expect(mocks.pusherTrigger).toHaveBeenCalledTimes(1)
        const [channel, event, payload] = mocks.pusherTrigger.mock.calls[0]!
        expect(channel).toBe(`app-auth-${CHANNEL}`)
        expect(event).toBe("app-auth-ready")
        const { handoffToken, nonce } = payload as { handoffToken: string; nonce: string }
        expect(nonce).toBe(NONCE)
        expect(verifyExternalAppHandoffToken(handoffToken)).toMatchObject({ userId, appId: app.id, channelId: CHANNEL, nonce: NONCE })
        expect(mocks.everythingLogged()).not.toContain(handoffToken)
    })
})

describe("GET /api/external-apps/public/[clientId] (DND-82)", () => {
    it("devolve só o nome do app ativo; inexistente e inativo respondem 404", async () => {
        const { app } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: ["https://bardin.example.com"] }, mocks.actorId)
        const call = async (clientId: string) => publicRoute.GET(makeRequest(`http://localhost/api/external-apps/public/${clientId}`), { params: Promise.resolve({ clientId }) })
        const okResponse = await call("bardin")
        expect(await readJson(okResponse)).toEqual({ success: true, data: { clientId: "bardin", name: "Bardin" } })
        expect((await call("nao-existe")).status).toBe(404)
        await updateExternalApp(app.id, { version: app.version, active: false }, mocks.actorId)
        expect((await call("bardin")).status).toBe(404)
    })
})

describe("GET /api/external-apps/connect-config (DND-82)", () => {
    const get = (app: string, origin?: string) =>
        configRoute.GET(makeRequest(`https://dndicas.example.com/api/external-apps/connect-config?app=${app}`, { headers: { host: "dndicas.example.com", "x-forwarded-proto": "https", ...(origin ? { origin } : {}) } }))

    it("origem cadastrada recebe CORS e a configuração de conexão", async () => {
        await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: ["https://bardin.example.com"] }, mocks.actorId)
        const response = await get("bardin", "https://bardin.example.com")
        expect(response.status).toBe(200)
        expect(response.headers.get("access-control-allow-origin")).toBe("https://bardin.example.com")
        expect(await readJson(response)).toEqual({
            success: true,
            data: {
                app: { clientId: "bardin", name: "Bardin" },
                pusher: { key: "pk_publica", cluster: "sa1" },
                channelPrefix: "app-auth",
                events: { ready: "app-auth-ready", completed: "app-auth-completed" },
                connectUrl: "https://dndicas.example.com/conectar",
            },
        })
        expect(mocks.pusherClientConfig).toHaveBeenCalledWith(expect.objectContaining({ hostname: "dndicas.example.com", protocol: "https:" }))
    })

    it("origem não cadastrada não recebe CORS, e o preflight é recusado", async () => {
        await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: ["https://bardin.example.com"] }, mocks.actorId)
        const response = await get("bardin", "https://intruso.example.com")
        expect(response.headers.get("access-control-allow-origin")).toBeNull()
        const preflight = await configRoute.OPTIONS(
            makeRequest("https://dndicas.example.com/api/external-apps/connect-config?app=bardin", { method: "OPTIONS", headers: { origin: "https://intruso.example.com" } }),
        )
        expect(preflight.status).toBe(403)
        expect(preflight.headers.get("access-control-allow-origin")).toBeNull()
        const allowed = await configRoute.OPTIONS(makeRequest("https://dndicas.example.com/api/external-apps/connect-config?app=bardin", { method: "OPTIONS", headers: { origin: "https://bardin.example.com" } }))
        expect(allowed.status).toBe(204)
        expect(allowed.headers.get("access-control-allow-origin")).toBe("https://bardin.example.com")
    })

    it("app inativo responde 404 sem CORS", async () => {
        const { app } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: ["https://bardin.example.com"] }, mocks.actorId)
        await updateExternalApp(app.id, { version: app.version, active: false }, mocks.actorId)
        const response = await get("bardin", "https://bardin.example.com")
        expect(response.status).toBe(404)
        expect(response.headers.get("access-control-allow-origin")).toBeNull()
    })
})
