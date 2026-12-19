import { beforeEach, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { POST } from "@/app/api/campaigns/[id]/table/realtime/access/route"
const f = vi.hoisted(() => ({ admit: vi.fn(), token: vi.fn(), access: vi.fn() }))
vi.mock("@/features/campaigns/server/realtime/room", () => ({ admit: f.admit }))
vi.mock("@/features/auth/auth-options", () => ({ getAuthIntegrationSettings: async () => ({ maxAgeSeconds: 60 }) }))
vi.mock("@/features/perfix/server/access", () => ({ requireAccess: f.access }))
vi.mock("@/features/hocuspocus/server/environment", () => ({ environment: () => ({ origin: "https://mesa.test" }) }))
vi.mock("next-auth/jwt", () => ({ getToken: f.token }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn() }))
const scope = { version: 1, accessVersion: 1, sceneId: "a".repeat(24), clientId: 42, cursor: false }
const call = (origin = "https://mesa.test", data: object = scope) =>
    POST(new NextRequest("https://mesa.test/api/", { method: "POST", headers: { origin }, body: JSON.stringify(data) }), {
        params: Promise.resolve({ id: "campaign" }),
    })
beforeEach(() => {
    vi.clearAllMocks()
    f.admit.mockResolvedValue({ token: "ticket" })
    f.access.mockResolvedValue({ userId: "player", realUserId: "admin", viewAsHeader: "simulation" })
    f.token.mockResolvedValue({ id: "admin", sessionVersion: 2, iat: Date.now() / 1000, exp: Date.now() / 1000 + 120 })
})
it("confere origem, identidade efetiva e validade do JWT e não permite cache", async () => {
    const response = await call()
    expect(response.status).toBe(200)
    expect(response.headers.get("cache-control")).toContain("no-store")
    expect(f.access).toHaveBeenCalledWith("campaigns.play")
    expect(f.admit).toHaveBeenCalledWith(
        expect.objectContaining({ id: "campaign" }),
        expect.objectContaining({ id: "player", realUserId: "admin", viewAs: "simulation", sessionVersion: 2 }),
        42,
        false,
    )
})
it("recusa outra origem, corpo forjado, expiração e troca de usuário", async () => {
    expect((await call("https://mesa.test.example")).status).toBe(404)
    expect((await call(undefined, { ...scope, owner: true })).status).toBe(400)
    f.token.mockResolvedValueOnce({ id: "admin", iat: 1, exp: Date.now() / 1000 + 120 })
    expect((await call()).status).toBe(404)
    f.token.mockResolvedValueOnce({ id: "player" })
    expect((await call()).status).toBe(404)
    expect(f.admit).not.toHaveBeenCalled()
})
it("oculta falhas técnicas da integração", async () => {
    f.admit.mockRejectedValueOnce(Error("endereço interno"))
    const response = await call()
    expect(response.status).toBe(503)
    expect(await response.text()).not.toContain("endereço interno")
})
