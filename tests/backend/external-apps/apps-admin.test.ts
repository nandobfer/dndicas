import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { makeRequest, readJson } from "../helpers/http"

vi.mock("@/lib/db", async () => (await import("./mocks")).dbModule)
vi.mock("@/core/realtime/pusher-service", async () => (await import("./mocks")).pusherModule)
vi.mock("@/lib/logger", async () => (await import("./mocks")).loggerModule)
vi.mock("@/features/auth/server/actor", async () => (await import("./mocks")).actorModule)

const mocks = await import("./mocks")
const { ExternalAppModel } = await import("@/features/external-apps/models/external-app")
const listRoute = await import("@/app/api/external-apps/admin/route")
const itemRoute = await import("@/app/api/external-apps/admin/[id]/route")
const secretRoute = await import("@/app/api/external-apps/admin/[id]/secret/route")
const revealRoute = await import("@/app/api/external-apps/admin/[id]/secret/reveal/route")

const VIEW = "integrations.apps_externos.view"
const EDIT = "integrations.apps_externos.edit"
const NO_PARAMS = { params: Promise.resolve({}) }
const idParams = (id: string) => ({ params: Promise.resolve({ id }) })

interface AppBody {
    id: string
    clientId: string
    name: string
    allowedOrigins: string[]
    active: boolean
    version: number
    secretSuffix: string
}
interface Body<T> {
    success: boolean
    data: T
    code?: string
    error?: string
}

const json = (url: string, method: string, body?: unknown) => makeRequest(url, { method, headers: { "content-type": "application/json" }, ...(body !== undefined ? { body: JSON.stringify(body) } : {}) })

async function createApp(body: Record<string, unknown> = { clientId: "bardin", name: "Bardin", allowedOrigins: ["https://bardin.example.com/"] }) {
    const response = await listRoute.POST(json("http://localhost/api/external-apps/admin", "POST", body), NO_PARAMS)
    return { status: response.status, body: await readJson<Body<{ app: AppBody; secret: string }>>(response), headers: response.headers }
}

const reveal = async (id: string) => {
    const response = await revealRoute.POST(json(`http://localhost/api/external-apps/admin/${id}/secret/reveal`, "POST"), idParams(id))
    return { status: response.status, body: await readJson<Body<{ app: AppBody; secret: string }>>(response), headers: response.headers }
}

beforeAll(async () => {
    await mocks.startMongo("external_apps_admin_test")
}, 180_000)

afterAll(async () => {
    await mocks.stopMongo()
}, 30_000)

beforeEach(async () => {
    mocks.resetMocks()
    await mocks.clearCollections()
    mocks.session.userId = mocks.actorId
})

describe("cadastro dos apps externos (DND-82)", () => {
    it("sem view a lista responde 403; sem edit criar, editar, regenerar e revelar respondem 403", async () => {
        const denied = await listRoute.GET(makeRequest("http://localhost/api/external-apps/admin"), NO_PARAMS)
        expect(denied.status).toBe(403)

        mocks.permissions.add(EDIT)
        const { body } = await createApp()
        mocks.permissions.clear()
        mocks.permissions.add(VIEW)
        const id = body.data.app.id

        expect((await createApp({ clientId: "outro-app", name: "Outro", allowedOrigins: [] })).status).toBe(403)
        expect((await itemRoute.PATCH(json(`http://localhost/api/external-apps/admin/${id}`, "PATCH", { version: 1, name: "Novo" }), idParams(id))).status).toBe(403)
        expect((await secretRoute.POST(json(`http://localhost/api/external-apps/admin/${id}/secret`, "POST"), idParams(id))).status).toBe(403)
        expect((await reveal(id)).status).toBe(403)
    })

    it("cria com a credencial na resposta; a lista não traz credencial, hash nem caixa cifrada", async () => {
        mocks.permissions.add(VIEW).add(EDIT)
        const created = await createApp()
        expect(created.status).toBe(201)
        expect(created.headers.get("cache-control")).toBe("no-store")
        const { app, secret } = created.body.data
        expect(secret).toMatch(/^dndicas_app_/)
        expect(app).toMatchObject({ clientId: "bardin", name: "Bardin", allowedOrigins: ["https://bardin.example.com"], active: true, secretSuffix: secret.slice(-4) })

        const stored = await ExternalAppModel.findById(app.id).select("+secretHash +secretEncrypted").lean()
        expect(stored?.secretHash).toMatch(/^[a-f0-9]{64}$/)
        expect(JSON.stringify(stored?.secretEncrypted)).not.toContain(secret)

        const listResponse = await listRoute.GET(makeRequest("http://localhost/api/external-apps/admin"), NO_PARAMS)
        const listText = await listResponse.text()
        expect(JSON.parse(listText)).toMatchObject({ success: true, data: { vaultConfigured: true, apps: [expect.objectContaining({ clientId: "bardin" })] } })
        expect(listText).not.toContain(secret)
        expect(listText).not.toContain(stored!.secretHash)
        expect(listText).not.toContain("secretEncrypted")
        expect(listText).not.toContain("secretHash")
    })

    it("recusa identificador repetido ou inválido e origem com caminho", async () => {
        mocks.permissions.add(EDIT)
        await createApp()
        expect((await createApp()).body.code).toBe("CLIENT_ID_TAKEN")
        expect((await createApp({ clientId: "Bardin App", name: "X", allowedOrigins: [] })).status).toBe(400)
        expect((await createApp({ clientId: "novo-app", name: "X", allowedOrigins: ["https://x.example.com/caminho"] })).status).toBe(400)
    })

    it("revelar devolve a mesma credencial da criação; regenerar troca e a revelação passa a devolver a nova", async () => {
        mocks.permissions.add(EDIT)
        const { app, secret } = (await createApp()).body.data
        const first = await reveal(app.id)
        expect(first.status).toBe(200)
        expect(first.headers.get("cache-control")).toBe("no-store")
        expect(first.body.data.secret).toBe(secret)

        const regenerated = await secretRoute.POST(json(`http://localhost/api/external-apps/admin/${app.id}/secret`, "POST"), idParams(app.id))
        const next = (await readJson<Body<{ app: AppBody; secret: string }>>(regenerated)).data.secret
        expect(next).not.toBe(secret)
        expect((await reveal(app.id)).body.data.secret).toBe(next)
    })

    it("edita nome e origens, desativa e reativa com versão otimista", async () => {
        mocks.permissions.add(EDIT)
        const { app } = (await createApp()).body.data
        const patch = async (body: Record<string, unknown>) => {
            const response = await itemRoute.PATCH(json(`http://localhost/api/external-apps/admin/${app.id}`, "PATCH", body), idParams(app.id))
            return { status: response.status, body: await readJson<Body<AppBody>>(response) }
        }
        const renamed = await patch({ version: 1, name: "Bardin Taverna", allowedOrigins: ["https://a.example.com", "https://a.example.com/"] })
        expect(renamed.body.data).toMatchObject({ name: "Bardin Taverna", allowedOrigins: ["https://a.example.com"], version: 2 })
        expect((await patch({ version: 1, active: false })).body.code).toBe("VERSION_CONFLICT")
        expect((await patch({ version: 2, active: false })).body.data.active).toBe(false)
        expect((await patch({ version: 3, active: true })).body.data.active).toBe(true)
    })

    it("sem o cofre configurado, criar e regenerar respondem 409 e nada é gravado", async () => {
        mocks.permissions.add(EDIT)
        const { app } = (await createApp()).body.data
        const before = await ExternalAppModel.findById(app.id).select("+secretHash").lean()
        vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", "")

        const created = await createApp({ clientId: "outro-app", name: "Outro", allowedOrigins: [] })
        expect(created.status).toBe(409)
        expect(created.body.code).toBe("VAULT_NOT_CONFIGURED")
        expect(created.body.error).toContain("INTEGRATIONS_ENCRYPTION_KEY")
        expect(await ExternalAppModel.countDocuments()).toBe(1)

        const regenerated = await secretRoute.POST(json(`http://localhost/api/external-apps/admin/${app.id}/secret`, "POST"), idParams(app.id))
        expect(regenerated.status).toBe(409)
        expect((await ExternalAppModel.findById(app.id).select("+secretHash").lean())?.secretHash).toBe(before?.secretHash)
    })

    it("caixa que não abre (chave trocada): revelar responde 409 orientando regenerar", async () => {
        mocks.permissions.add(EDIT)
        const { app } = (await createApp()).body.data
        vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", Buffer.alloc(32, 9).toString("base64"))
        const result = await reveal(app.id)
        expect(result.status).toBe(409)
        expect(result.body.code).toBe("SECRET_UNAVAILABLE")
        expect(result.body.error).toContain("Regenere a credencial")
    })

    it("a auditoria registra criar, atualizar, regenerar e revelar sem a credencial, o hash ou a caixa", async () => {
        mocks.permissions.add(EDIT)
        const { app, secret } = (await createApp()).body.data
        await itemRoute.PATCH(json(`http://localhost/api/external-apps/admin/${app.id}`, "PATCH", { version: 1, active: false }), idParams(app.id))
        const regenerated = await readJson<Body<{ secret: string }>>(await secretRoute.POST(json(`http://localhost/api/external-apps/admin/${app.id}/secret`, "POST"), idParams(app.id)))
        await reveal(app.id)

        const actions = mocks.recordAudit.mock.calls.map(([input]) => (input as { acao: string }).acao)
        expect(actions).toEqual(["CRIAR", "ATUALIZAR", "ATUALIZAR"])
        const reveals = await mocks.auditRows({ action: "REVELAR_SEGREDO" })
        expect(reveals).toHaveLength(1)
        expect(reveals[0]).toMatchObject({ collectionName: "AppExterno", documentId: app.id, userId: mocks.actorId, details: { depois: { clientId: "bardin", sufixo: regenerated.data.secret.slice(-4) } } })
        const stored = await ExternalAppModel.findById(app.id).select("+secretHash +secretEncrypted").lean()
        const audited = `${mocks.everythingLogged()} ${JSON.stringify(await mocks.auditRows())}`
        for (const value of [secret, regenerated.data.secret, stored!.secretHash, (stored!.secretEncrypted as { ct: string }).ct]) expect(audited).not.toContain(value)
    })

    it("se a auditoria da revelação não puder ser gravada, a credencial não sai", async () => {
        mocks.permissions.add(EDIT)
        const { app, secret } = (await createApp()).body.data
        const AuditLog = (await import("@/core/database/audit-log")).default
        const spy = vi.spyOn(AuditLog, "create").mockRejectedValueOnce(new Error("auditlogs indisponível"))
        const response = await revealRoute.POST(json(`http://localhost/api/external-apps/admin/${app.id}/secret/reveal`, "POST"), idParams(app.id))
        spy.mockRestore()
        const text = await response.text()
        expect(response.status).toBe(503)
        expect(JSON.parse(text)).toMatchObject({ success: false, code: "AUDIT_UNAVAILABLE" })
        expect(text).not.toContain(secret)
        expect(await mocks.auditRows({ action: "REVELAR_SEGREDO" })).toHaveLength(0)
    })
})
