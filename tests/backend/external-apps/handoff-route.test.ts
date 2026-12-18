import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { makeRequest, readJson } from "../helpers/http"

vi.mock("@/lib/db", async () => (await import("./mocks")).dbModule)
vi.mock("@/core/realtime/pusher-service", async () => (await import("./mocks")).pusherModule)
vi.mock("@/lib/logger", async () => (await import("./mocks")).loggerModule)
vi.mock("@/features/perfix/server/auth", async () => (await import("./mocks")).perfixAuthModule)

const mocks = await import("./mocks")
const { createExternalApp, updateExternalApp } = await import("@/features/external-apps/server/apps-service")
const { verifyExternalAppHandoffToken } = await import("@/features/external-apps/server/handoff-token")
const handoffRoute = await import("@/app/api/external-apps/handoff/route")
const publicRoute = await import("@/app/api/external-apps/public/[clientId]/route")
const configRoute = await import("@/app/api/external-apps/connect-config/route")
const exchangeRoute = await import("@/app/api/external-apps/exchange/route")
const consentRoute = await import("@/app/api/external-apps/consent/route")
const { createConsentToken, verifyConsentToken } = await import("@/features/external-apps/server/consent-token")

const APP_ORIGIN = "http://localhost"

const CHANNEL = "canalAleatorio_0123456789"
const NONCE = "nonce-0123456789"

interface Body {
    success: boolean
    data?: Record<string, unknown>
    code?: string
    error?: string
}

/** Prova de consentimento desta sessão e desta tentativa, como a página obtém em `/consent`. */
function consentFor(body: Record<string, unknown>) {
    return createConsentToken({
        userId: mocks.session.userId ?? "ninguem",
        realUserId: mocks.session.realUserId ?? mocks.session.userId ?? "ninguem",
        clientId: String(body.app),
        channelId: String(body.channelId),
        nonce: String(body.nonce),
    })
}

async function postHandoff(body: Record<string, unknown>, options: { headers?: Record<string, string>; rawBody?: string } = {}) {
    const payload = "consentToken" in body ? body : { ...body, consentToken: consentFor(body) }
    const headers = { "content-type": "application/json", origin: APP_ORIGIN, ...options.headers }
    const response = await handoffRoute.POST(makeRequest("http://localhost/api/external-apps/handoff", { method: "POST", headers, body: options.rawBody ?? JSON.stringify(payload) }), { params: Promise.resolve({}) })
    return { status: response.status, body: await readJson<Body>(response) }
}

async function postConsent(body: Record<string, unknown>, headers: Record<string, string> = {}) {
    const response = await consentRoute.POST(makeRequest("http://localhost/api/external-apps/consent", { method: "POST", headers: { "content-type": "application/json", origin: APP_ORIGIN, ...headers }, body: JSON.stringify(body) }), { params: Promise.resolve({}) })
    return { status: response.status, body: await readJson<Body>(response), headers: response.headers }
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
        const [approval] = await mocks.auditRows({ action: "APROVAR" })
        expect(approval).toMatchObject({ collectionName: "AppExterno", documentId: app.id, userId, details: { depois: { app: "bardin", conexao: verifyExternalAppHandoffToken(handoffToken)!.jti } } })
        expect(JSON.stringify(approval)).not.toContain(handoffToken)
    })

    it("em 'Visualizar como', a autorização registra o administrador real, e o LOGIN da troca aponta quem autorizou", async () => {
        const ana = await mocks.seedUser()
        const adminId = "665f1c2a9b1e8a00000000ff"
        mocks.session.userId = ana
        mocks.session.realUserId = adminId
        mocks.session.simulation = { kind: "user", targetId: ana }
        const { app, secret } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)

        expect((await postHandoff({ app: "bardin", channelId: CHANNEL, nonce: NONCE })).status).toBe(200)
        const { handoffToken } = mocks.pusherTrigger.mock.calls[0]![2] as { handoffToken: string }
        const [approval] = await mocks.auditRows({ action: "APROVAR" })
        expect(approval).toMatchObject({ userId: ana, documentId: app.id, details: { realActorId: adminId, effectiveUserId: ana, simulation: { kind: "user", targetId: ana } } })

        mocks.recordAudit.mockClear()
        const exchanged = await exchangeRoute.POST(
            makeRequest("http://localhost/api/external-apps/exchange", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${secret}` }, body: JSON.stringify({ handoffToken }) }),
        )
        expect(exchanged.status).toBe(200)
        expect(mocks.recordAudit).toHaveBeenCalledWith(expect.objectContaining({ userId: ana, acao: "LOGIN", depois: expect.objectContaining({ app: "bardin", autorizadoPor: adminId }) }))
    })

    it("sem conseguir auditar a autorização, não publica o token", async () => {
        mocks.session.userId = await mocks.seedUser()
        await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: [] }, mocks.actorId)
        const AuditLog = (await import("@/core/database/audit-log")).default
        const spy = vi.spyOn(AuditLog, "create").mockRejectedValueOnce(new Error("auditlogs indisponível"))
        const result = await postHandoff({ app: "bardin", channelId: CHANNEL, nonce: NONCE })
        spy.mockRestore()
        expect(result.status).toBe(503)
        expect(result.body.code).toBe("AUDIT_UNAVAILABLE")
        expect(mocks.pusherTrigger).not.toHaveBeenCalled()
    })
})

describe("proteção CSRF da autorização (DND-82)", () => {
    const ATTEMPT = { app: "bardin", channelId: CHANNEL, nonce: NONCE }

    beforeEach(async () => {
        mocks.session.userId = await mocks.seedUser()
        await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: ["https://bardin.example.com"] }, mocks.actorId)
    })

    it.each([
        ["outra origem do mesmo site (subdomínio)", { origin: "http://evil.localhost" }],
        ["origem do app cadastrado", { origin: "https://bardin.example.com" }],
        ["Sec-Fetch-Site same-site", { "sec-fetch-site": "same-site" }],
        ["sem Origin", { origin: "" }],
    ])("recusa %s mesmo com sessão e consentimento válidos, sem publicar nem auditar", async (_label, headers) => {
        const result = await postHandoff(ATTEMPT, { headers })
        expect(result.status).toBe(403)
        expect(result.body.code).toBe("CROSS_ORIGIN_FORBIDDEN")
        expect(mocks.pusherTrigger).not.toHaveBeenCalled()
        expect(await mocks.auditRows({ action: "APROVAR" })).toHaveLength(0)
    })

    it("recusa corpo que não é JSON (formulário simples, sem preflight)", async () => {
        const result = await postHandoff(ATTEMPT, { headers: { "content-type": "text/plain" } })
        expect(result.status).toBe(415)
        expect(mocks.pusherTrigger).not.toHaveBeenCalled()
    })

    it("exige a prova de consentimento desta sessão e desta tentativa", async () => {
        expect((await postHandoff({ ...ATTEMPT, consentToken: "" })).status).toBe(400)
        const otherUser = createConsentToken({ userId: "665f1c2a9b1e8a00000000ee", realUserId: "665f1c2a9b1e8a00000000ee", clientId: "bardin", channelId: CHANNEL, nonce: NONCE })
        const otherAttempt = createConsentToken({ userId: mocks.session.userId!, realUserId: mocks.session.userId!, clientId: "bardin", channelId: CHANNEL, nonce: "outro-nonce-000000" })
        for (const consentToken of [otherUser, otherAttempt, "forjado.assinatura"]) {
            const result = await postHandoff({ ...ATTEMPT, consentToken })
            expect(result.status).toBe(403)
            expect(result.body.code).toBe("CONSENT_INVALID")
        }
        expect(mocks.pusherTrigger).not.toHaveBeenCalled()
    })

    it("/consent só entrega a prova à origem do D&Dicas, sem CORS, e ela vale para a publicação", async () => {
        const denied = await postConsent(ATTEMPT, { origin: "http://evil.localhost" })
        expect(denied.status).toBe(403)
        expect(denied.headers.get("access-control-allow-origin")).toBeNull()

        const granted = await postConsent(ATTEMPT)
        expect(granted.status).toBe(200)
        expect(granted.headers.get("access-control-allow-origin")).toBeNull()
        const consentToken = String(granted.body.data?.consentToken)
        expect(verifyConsentToken(consentToken, { userId: mocks.session.userId!, realUserId: mocks.session.userId!, clientId: "bardin", channelId: CHANNEL, nonce: NONCE })).toBe(true)
        expect((await postHandoff({ ...ATTEMPT, consentToken })).status).toBe(200)

        mocks.session.userId = null
        expect((await postConsent(ATTEMPT)).status).toBe(401)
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

    it("com o Pusher indisponível, a origem cadastrada recebe o 503 com CORS para ler a mensagem", async () => {
        await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: ["https://bardin.example.com"] }, mocks.actorId)
        mocks.pusherClientConfig.mockRejectedValueOnce(new Error("Pusher sem configuração"))
        const response = await get("bardin", "https://bardin.example.com")
        expect(response.status).toBe(503)
        expect(response.headers.get("access-control-allow-origin")).toBe("https://bardin.example.com")
        expect(await readJson(response)).toMatchObject({ success: false, code: "REALTIME_UNAVAILABLE" })
        mocks.pusherClientConfig.mockRejectedValueOnce(new Error("Pusher sem configuração"))
        expect((await get("bardin", "https://intruso.example.com")).headers.get("access-control-allow-origin")).toBeNull()
    })

    it("app inativo responde 404 sem CORS", async () => {
        const { app } = await createExternalApp({ clientId: "bardin", name: "Bardin", allowedOrigins: ["https://bardin.example.com"] }, mocks.actorId)
        await updateExternalApp(app.id, { version: app.version, active: false }, mocks.actorId)
        const response = await get("bardin", "https://bardin.example.com")
        expect(response.status).toBe(404)
        expect(response.headers.get("access-control-allow-origin")).toBeNull()
    })
})
