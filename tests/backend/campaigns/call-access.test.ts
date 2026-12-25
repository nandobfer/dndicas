import { NextRequest } from "next/server"
import { afterEach, beforeEach, it, expect, vi } from "vitest"
afterEach(() => vi.unstubAllEnvs())
import { POST } from "@/app/api/campaigns/[id]/call/access/route"
import { DomainError } from "@/lib/api/route"
import { collect, outcomes } from "../telemetry/signals"
const mock = vi.hoisted(() => ({ access: vi.fn(), member: vi.fn(), read: vi.fn(), write: vi.fn(), jwt: vi.fn(), config: vi.fn() }))
vi.mock("@/features/campaigns/server/access", async (orig) => ({
    ...(await orig<typeof import("@/features/campaigns/server/access")>()),
    requireCampaignMember: mock.member,
}))
vi.mock("@/features/campaigns/models", () => ({ MemberModel: { distinct: async () => ["a", "b"] } }))
vi.mock("@/features/livekit/server/recovery", () => ({
    admissions: () => ({
        findOne: mock.read,
        updateOne: mock.write,
        find: () => ({ toArray: async () => [mock.write.mock.lastCall?.[0]] }),
    }),
}))
vi.mock("@/features/livekit/server/config", () => ({ config: mock.config }))
vi.mock("@/features/livekit/server/rotation", () => ({ withGate: (_: boolean, action: () => Promise<unknown>) => action() }))
vi.mock("@/features/perfix/server/access", () => ({ requireAccess: mock.access }))
vi.mock("next-auth/jwt", () => ({ getToken: mock.jwt }))
vi.mock("@/features/auth/auth-options", () => ({ getAuthIntegrationSettings: async () => ({ maxAgeSeconds: 900 }) }))
vi.mock("@/lib/integrations/deployment", () => ({ deployment: () => ({ origin: "https://teste.local" }) }))
const send = (body: unknown = { accessVersion: 1 }, origin = "https://teste.local") =>
    POST(
        new NextRequest("https://teste.local/api/campaigns/abc/call/access", {
            method: "POST",
            headers: { origin },
            body: JSON.stringify(body),
        }),
        { params: Promise.resolve({ id: "abc" }) },
    )
const link = { campaign: { _id: "abc", status: "active", accessVersion: 1 }, member: { _id: "b", role: "player" } }
beforeEach(async () => {
    vi.stubEnv("LIVEKIT_SIGNAL_LOGS_SAFE", "1")
    vi.resetAllMocks()
    mock.access.mockResolvedValue({ userId: "user", realUserId: "user" })
    mock.member.mockResolvedValue(link)
    mock.read.mockResolvedValue(null)
    mock.jwt.mockResolvedValue({ id: "user", iat: Date.now() / 1000, exp: Date.now() / 1000 + 600 })
    mock.write.mockResolvedValue({ acknowledged: true, upsertedCount: 1 })
    mock.config.mockResolvedValue({ prefix: "env:", sdk: await import("livekit-server-sdk"), secret: "s".repeat(48), key: "test" })
})
it.each(["owner", "player"])("admite %s sem depender da presença do mestre e não expõe segredo", async (role) => {
    mock.member.mockResolvedValue({ ...link, member: { ...link.member, role } })
    const r = await send()
    expect(r.status).toBe(200)
    expect(r.headers.get("cache-control")).toContain("no-store")
    const { data } = await r.json()
    expect(data.participants).toContainEqual({ memberId: "b", identity: data.identity })
    expect(JSON.stringify(data)).not.toContain("s".repeat(48))
})
it("não recria uma admissão em encerramento após colisão de chave", async () => {
    const duplicate = Object.assign(Error("colisão"), { code: 11000 })
    mock.write.mockRejectedValueOnce(duplicate)
    expect((await send()).status).toBe(503)
    expect(mock.read).toHaveBeenLastCalledWith(expect.objectContaining({ closing: false }), expect.anything())
    expect(mock.write).toHaveBeenCalledTimes(1)

    mock.read.mockResolvedValueOnce(null).mockResolvedValueOnce({ identity: "outra-aba" })
    mock.write.mockRejectedValueOnce(duplicate).mockResolvedValueOnce({ acknowledged: true, matchedCount: 0 })
    expect((await send()).status).toBe(503)
    expect(mock.write).toHaveBeenLastCalledWith(
        expect.objectContaining({ identity: "outra-aba", closing: { $ne: true } }),
        expect.anything(),
        { upsert: false },
    )
})
it("propaga indisponibilidade do banco sem tentar outra gravação", async () => {
    mock.write.mockRejectedValueOnce(Error("offline"))
    expect((await send()).status).toBe(503)
    expect(mock.read).toHaveBeenCalledTimes(1)
    expect(mock.write).toHaveBeenCalledTimes(1)
})
it("recusa visitante, falta de permissão, versão antiga e administrador sem vínculo", async () => {
    for (const status of [401, 403]) {
        mock.access.mockRejectedValueOnce(new DomainError(status, "Acesso negado"))
        expect((await send()).status).toBe(status)
    }
    expect((await send({ accessVersion: 2 })).status).toBe(409)
    mock.access.mockResolvedValueOnce({ userId: "admin", realUserId: "admin", effective: new Set(["*"]) })
    mock.jwt.mockResolvedValueOnce({ id: "admin", iat: Date.now() / 1000, exp: Date.now() / 1000 + 600 })
    mock.member.mockRejectedValueOnce(new DomainError(404, "Ausente"))
    expect((await send()).status).toBe(404)
    expect(mock.write).not.toHaveBeenCalled()
})
it("recusa origem, corpo arbitrário, impersonação e sessão expirada", async () => {
    expect((await send({ room: "outra", accessVersion: 1 })).status).toBe(400)
    expect((await send(undefined, "https://outra.local")).status).toBe(403)
    mock.access.mockResolvedValueOnce({ userId: "other", realUserId: "user" })
    expect((await send()).status).toBe(403)
    mock.jwt.mockResolvedValueOnce(null)
    expect((await send()).status).toBe(401)
    expect(mock.write).not.toHaveBeenCalled()
})
it("exige identidade efetiva, sessão vigente e titular correspondente antes da emissão", async () => {
    mock.access.mockResolvedValueOnce({})
    expect((await send()).status).toBe(403)
    mock.jwt.mockResolvedValueOnce({ id: "outro", iat: Date.now() / 1000, exp: Date.now() / 1000 + 600 })
    expect((await send()).status).toBe(401)
    mock.jwt.mockResolvedValueOnce({ id: "user", iat: 1, exp: Date.now() / 1000 + 600 })
    expect((await send()).status).toBe(401)
    expect(mock.config).not.toHaveBeenCalled()
    expect(mock.write).not.toHaveBeenCalled()
})
it("revalida remoção durante emissão, campanha arquivada e falha da integração", async () => {
    mock.member.mockResolvedValueOnce(link).mockRejectedValueOnce(new DomainError(404, "Ausente"))
    expect((await send()).status).toBe(404)
    mock.member.mockResolvedValueOnce({ ...link, campaign: { ...link.campaign, status: "archived" } })
    expect((await send()).status).toBe(409)
    mock.config.mockRejectedValueOnce(Error("SEGREDO"))
    const r = await send()
    expect(r.status).toBe(503)
    expect(await r.text()).not.toContain("SEGREDO")
})

it("separa admissão, conflito de versão, falta de acesso e LiveKit ou banco fora do ar (DND-108)", async () => {
    collect()
    expect((await send()).status).toBe(200)
    expect((await send({ accessVersion: 2 })).status).toBe(409)
    mock.member.mockRejectedValueOnce(new DomainError(404, "Ausente"))
    expect((await send()).status).toBe(404)
    mock.config.mockRejectedValueOnce(Error("livekit fora"))
    expect((await send()).status).toBe(503)
    expect(outcomes("call.admit")).toEqual({ ok: 1, conflict: 1, denied: 1, error: 1 })
})
