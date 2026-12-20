import { it, expect, vi, beforeEach } from "vitest"
import { NextRequest } from "next/server"
import { POST } from "@/app/api/campaigns/[id]/call/mute/route"
import { DomainError } from "@/lib/api/route"
const m = vi.hoisted(() => ({
    target: vi.fn(),
    jwt: vi.fn(),
    access: vi.fn(),
    campaign: vi.fn(),
    member: vi.fn(),
    row: vi.fn(),
    read: vi.fn(),
    mute: vi.fn(),
    audit: vi.fn(),
}))
vi.mock("@/lib/db", () => ({ recordAudit: m.audit, dbConnect: vi.fn() }))
vi.mock("@/features/campaigns/models", () => ({
    CampaignModel: { findById: () => ({ session: m.campaign }) },
    MemberModel: { findOne: (q: { userId?: string }) => (q.userId ? { session: m.member } : m.target(q)) },
}))
vi.mock("@/features/livekit/server/config", () => ({
    config: async () => ({
        prefix: "test:",
        rooms: { getParticipant: m.read, mutePublishedTrack: m.mute },
        sdk: { TrackSource: { MICROPHONE: 2 } },
    }),
}))
vi.mock("@/features/livekit/server/rotation", () => ({
    withGate: (_: boolean, f: (check: () => Promise<void>) => unknown) => f(async () => {}),
}))
vi.mock("@/features/livekit/server/recovery", () => ({ admissions: () => ({ findOne: m.row }) }))
vi.mock("@/features/perfix/server/access", () => ({ requireAccess: m.access }))
vi.mock("@/lib/integrations/deployment", () => ({ deployment: () => ({ origin: "https://test.local" }) }))
vi.mock("next-auth/jwt", () => ({ getToken: m.jwt }))
vi.mock("@/features/auth/auth-options", () => ({ getAuthIntegrationSettings: async () => ({ maxAgeSeconds: 600 }) }))
const target = "a".repeat(24),
    id = "b".repeat(24),
    campaign = { _id: id, status: "active", ownerId: "owner", accessVersion: 1 }
const send = (extra = {}, origin = "https://test.local") =>
    POST(
        new NextRequest("https://test.local/api/campaigns/" + id + "/call/mute", {
            method: "POST",
            headers: { origin },
            body: JSON.stringify({ memberId: target, accessVersion: 1, ...extra }),
        }),
        { params: Promise.resolve({ id }) },
    )
beforeEach(() => {
    vi.resetAllMocks()
    const now = Date.now() / 1000
    m.target.mockResolvedValue({ userId: "player", _id: target })
    m.jwt.mockResolvedValue({ id: "owner", iat: now, exp: now + 300 })
    m.access.mockResolvedValue({ userId: "owner", realUserId: "owner" })
    m.campaign.mockResolvedValue(campaign)
    m.member.mockResolvedValue({ role: "owner" })
    m.row.mockResolvedValue({ identity: "peer", nonce: "n" })
    m.read.mockResolvedValue({
        identity: "peer",
        tracks: [
            { source: 1, sid: "video" },
            { source: 2, sid: "mic" },
        ],
    })
    m.mute.mockResolvedValue({ sid: "mic", muted: true })
})
it("resolve vínculo ativo e silencia somente o microfone, com auditoria", async () => {
    const res = await send()
    expect(res.status).toBe(200)
    expect(res.headers.get("cache-control")).toContain("no-store")
    expect(m.target).toHaveBeenCalledWith({ _id: target, campaignId: id, status: "joined", role: "player" })
    expect(m.row).toHaveBeenCalledWith(expect.objectContaining({ campaign: id, user: "player", closing: false, version: 1 }))
    expect(m.mute).toHaveBeenCalledWith(expect.stringMatching(/^test:campaign:/), "peer", "mic", true)
    expect(m.audit).toHaveBeenCalledOnce()
    expect(JSON.stringify(m.audit.mock.calls)).not.toContain("peer")
})
it.each([
    ["sessão ausente", () => m.jwt.mockResolvedValue(null), 401],
    ["sessão vencida", () => m.jwt.mockResolvedValue({ id: "owner", exp: 1, iat: 1 }), 401],
    ["identidade divergente", () => m.jwt.mockResolvedValue({ id: "other", iat: Date.now() / 1000, exp: Date.now() / 1000 + 300 }), 401],
    ["sem permissão", () => m.access.mockRejectedValue(new DomainError(403, "Sem permissão")), 403],
    ["sem perfil", () => m.access.mockResolvedValue({}), 403],
    ["simulação", () => m.access.mockResolvedValue({ userId: "owner", realUserId: "admin" }), 403],
    ["vínculo inativo", () => m.member.mockResolvedValue(null), 404],
    ["jogador", () => m.member.mockResolvedValue({ role: "player" }), 403],
    [
        "curinga sem propriedade",
        () => {
            m.access.mockResolvedValue({ userId: "owner", realUserId: "owner", effective: new Set(["*"]) })
            m.campaign.mockResolvedValue({ ...campaign, ownerId: "other" })
        },
        403,
    ],
    ["arquivada", () => m.campaign.mockResolvedValue({ ...campaign, status: "archived" }), 409],
    ["admissão encerrada", () => m.row.mockResolvedValue(null), 409],
    ["revogação concorrente", () => m.row.mockResolvedValueOnce({ identity: "peer", nonce: "old" }), 409],
    ["versão antiga", () => m.campaign.mockResolvedValue({ ...campaign, accessVersion: 2 }), 409],
    ["alvo alheio ou ausente", () => m.target.mockResolvedValue(null), 409],
    ["próprio mestre", () => m.target.mockResolvedValue({ userId: "owner" }), 409],
    [
        "alvo removido durante consulta",
        () => m.target.mockResolvedValueOnce({ userId: "player", _id: target }).mockResolvedValue(null),
        409,
    ],
    ["falha do SFU", () => m.read.mockRejectedValue(Error("SEGREDO")), 503],
] as const)("recusa %s", async (_, setup, status) => {
    setup()
    const res = await send()
    expect(res.status).toBe(status)
    expect(await res.text()).not.toContain("SEGREDO")
    expect(m.mute).not.toHaveBeenCalled()
    expect(m.audit).not.toHaveBeenCalled()
})
it("rejeita origem e parâmetros administrativos", async () => {
    expect((await send({}, "https://other.local")).status).toBe(403)
    for (const key of ["room", "identity", "trackSid", "role", "muted"]) expect((await send({ [key]: false })).status).toBe(400)
    expect(m.read).not.toHaveBeenCalled()
    expect(m.mute).not.toHaveBeenCalled()
})
