import { it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest"
import { NextRequest } from "next/server"
import * as sdk from "livekit-server-sdk"
import { POST } from "@/app/api/campaigns/[id]/call/access/route"
import { DELETE } from "@/app/api/campaigns/[id]/members/[memberId]/route"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { diagnostic } from "@/features/livekit/server/diagnostics"
import { runs } from "@/features/livekit/server/egress"
import { liveKitCron } from "@/lib/integrations/livekit-cron"
import { LIVEKIT_JOB } from "@/lib/integrations/catalog"
import { scopedService } from "@/lib/integrations/scoped"
import { mongoosePersistence } from "@nandobfer/integracoes/mongoose"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { admissions, review, revoke, rotate, recover } from "@/features/livekit/server/recovery"
import { deployment } from "@/lib/integrations/deployment"
const remove = vi.hoisted(() => vi.fn())
vi.mock("@/lib/db", () => ({ dbConnect: async () => {}, recordAudit: vi.fn() }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn() }))
vi.mock("@/features/hocuspocus/server/lifecycle", () => ({ invalidateRooms: vi.fn() }))
vi.mock("@/features/campaigns/server/tool-realtime", () => ({ clearTools: vi.fn() }))
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: async () => ({ id: "owner" }) }))
vi.mock("@/features/auth/auth-options", () => ({ getAuthIntegrationSettings: async () => ({ maxAgeSeconds: 900 }) }))
vi.mock("next-auth/jwt", () => ({ getToken: async () => ({ id: "player", iat: Date.now() / 1000, exp: Date.now() / 1000 + 600 }) }))
vi.mock("@/features/perfix/server/access", () => ({
    requireAccess: async () => ({ userId: "player", realUserId: "player" }),
    resolveAccess: async () => ({ userId: "player" }),
    requirePermissions: vi.fn(),
}))
vi.mock("@/features/users/models/user", () => ({
    User: { findById: () => ({ select: () => ({ lean: async () => ({ sessionVersion: 0 }) }) }) },
}))
import { config } from "@/features/livekit/server/config"
vi.mock("@/features/livekit/server/config", () => ({
    validateEndpoints: vi.fn(),
    config: async () => ({
        ...deployment("livekit"),
        version: "a",
        prefix: "test:",
        sdk,
        key: "test",
        secret: "s".repeat(48),
        rooms: { removeParticipant: remove, listRooms: async () => [] },
    }),
}))
let repl: MongoMemoryReplSet
beforeEach(async () => {
    vi.stubEnv("LIVEKIT_SIGNAL_LOGS_SAFE", "1")
    remove.mockReset()
    await admissions().deleteMany({})
})
afterEach(() => vi.unstubAllEnvs())
beforeAll(async () => {
    repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(repl.getUri())
    await import("@/lib/integrations/runtime")
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await repl?.stop()
})
it("recupera revogação interrompida sem remover participante de outra prévia", async () => {
    const row = {
        _id: "id",
        instance: deployment("livekit").instance,
        campaign: "c",
        user: "a",
        identity: "p",
        version: 1,
        sessionVersion: 0,
        expires: 0,
        revision: "a",
        viewAs: "none",
        nonce: "abc",
        closing: false,
    }
    await admissions().insertMany([row, { ...row, _id: "other", instance: "other" }])
    remove.mockRejectedValueOnce(Error("offline"))
    await expect(review("c")).rejects.toThrow()
    expect((await admissions().findOne({ _id: "id" }))?.closing).toBe(true)
    await review()
    await review()
    expect(remove).toHaveBeenCalledTimes(2)
    expect(remove).toHaveBeenCalledWith(expect.stringMatching(/^test:campaign:/), "p", { revokeTokenTs: expect.any(BigInt) })
    expect(await admissions().countDocuments()).toBe(1)
})

async function fixture() {
    const campaign = await CampaignModel.create({ name: "Teste", ownerId: "owner" })
    const id = String(campaign._id)
    const [, player] = await MemberModel.create(
        (["owner", "player"] as const).map((role) => ({ role, userId: role, campaignId: campaign._id, primaryColor: "#aabbcc" })),
    )
    const origin = deployment("livekit").origin
    const enter = () =>
        POST(
            new NextRequest(`${origin}/api/campaigns/${id}/call/access`, {
                method: "POST",
                headers: { origin },
                body: JSON.stringify({ accessVersion: 1 }),
            }),
            { params: Promise.resolve({ id }) },
        )
    return { id, memberId: String(player._id), enter, origin }
}
it("POST → DELETE do mestre expulsa sem cron e bloqueia reentrada", async () => {
    const { id, memberId, enter, origin } = await fixture()
    const response = await enter()
    expect(response.status).toBe(200)
    const { data } = await response.json()
    await review(id)
    expect(remove).not.toHaveBeenCalled()
    const result = await DELETE(new NextRequest(`${origin}/api/campaigns/${id}/members/${memberId}`, { method: "DELETE" }), {
        params: Promise.resolve({ id, memberId }),
    })
    expect(result.status).toBe(200)
    await vi.waitFor(
        async () => {
            expect(remove).toHaveBeenCalledWith(expect.stringMatching(/^test:campaign:/), data.identity, {
                revokeTokenTs: expect.any(BigInt),
            })
            expect(await admissions().countDocuments({ campaign: id })).toBe(0)
        },
        { timeout: 4000 },
    )
    expect((await enter()).status).toBe(404)
})
it("bloqueia ingresso e diagnóstico até a remoção da configuração terminar e preserva a chave em falha", async () => {
    const { enter, origin } = await fixture()
    expect((await enter()).status).toBe(200)
    const started = Promise.withResolvers<void>(),
        done = Promise.withResolvers<void>()
    const base = mongoosePersistence()
    base.configs.remove = vi.fn(async () => {
        started.resolve()
        await done.promise
    })
    const scoped = scopedService(async () => base, "livekit", vi.fn(), vi.fn(), rotate)
    remove.mockRejectedValueOnce(Error("offline"))
    await expect(scoped.configs.remove("livekit")).rejects.toThrow()
    expect(base.configs.remove).not.toHaveBeenCalled()
    const pending = scoped.configs.remove("livekit")
    await started.promise
    try {
        expect((await enter()).status).toBe(503)
        expect(
            (await diagnostic(new Request(origin, { method: "POST", headers: { origin }, body: JSON.stringify({ action: "open" }) })))
                .status,
        ).toBe(503)
        expect(await admissions().countDocuments()).toBe(0)
        expect(await runs().countDocuments()).toBe(0)
    } finally {
        done.resolve()
        await pending
    }
})
it("um único revisor expulsa e o snapshot antigo não alcança a readmissão", async () => {
    const { enter, id } = await fixture()
    expect((await enter()).status).toBe(200)
    const row = await admissions().findOne({ campaign: id })
    const c = await config()
    const started = Promise.withResolvers<void>(),
        done = Promise.withResolvers<void>()
    remove.mockImplementationOnce(async () => {
        started.resolve()
        await done.promise
    })
    const pending = revoke(row!, c)
    await started.promise
    try {
        await revoke(row!, c)
        expect(remove).toHaveBeenCalledTimes(1)
        expect((await enter()).status).toBe(503)
    } finally {
        done.resolve()
        await pending
    }
    expect((await enter()).status).toBe(200)
    await revoke(row!, c)
    expect(remove).toHaveBeenCalledTimes(1)
    expect((await admissions().findOne({ campaign: id }))?.nonce).not.toBe(row!.nonce)
})
it("dois projetos compartilham Mongo e recuperam somente suas próprias pendências no mesmo minuto", async () => {
    const base = mongoosePersistence()
    const now = new Date()
    await base.cronStates.ensure("shared", { scheduleSignature: "minute", nextRunAt: now })
    for (const project of ["preview-a", "preview-b"]) {
        vi.stubEnv("OPEX_PREVIEW", "1")
        vi.stubEnv("COMPOSE_PROJECT_NAME", project)
        vi.stubEnv("OPEX_PREVIEW_URL", `https://${project}.example.org`)
        const instance = deployment("livekit").instance
        await runs().insertOne({ _id: instance, owner: "admin", id: crypto.randomUUID(), deadline: 0, capturing: false })
        await admissions().insertOne({
            _id: project,
            instance,
            campaign: "test",
            user: "player",
            identity: project,
            version: 1,
            sessionVersion: 0,
            expires: 0,
            revision: "a",
            viewAs: "",
            nonce: "old",
            closing: true,
            claimUntil: 1,
        })
    }
    for (const project of ["preview-a", "preview-b"]) {
        vi.stubEnv("COMPOSE_PROJECT_NAME", project)
        vi.stubEnv("OPEX_PREVIEW_URL", `https://${project}.example.org`)
        const states = liveKitCron(async () => base)
        const claim = { now, due: true, lockedBy: project, lockedUntil: new Date(+now + 60000), nextRunAt: new Date(+now + 60000) }
        await states.ensure(LIVEKIT_JOB, { scheduleSignature: "minute", nextRunAt: now })
        expect(await states.claim(LIVEKIT_JOB, claim)).toBe(true)
        expect(await states.claim(LIVEKIT_JOB, claim)).toBe(false)
        expect(await states.claim("shared", claim)).toBe(false)
        await recover()
        expect(remove).toHaveBeenLastCalledWith(expect.any(String), project, expect.anything())
        expect(await runs().countDocuments()).toBe(project === "preview-a" ? 1 : 0)
        expect((await states.list()).map((s) => s.jobId).sort()).toEqual([LIVEKIT_JOB, "shared"])
        await states.finish(LIVEKIT_JOB, project, { lastFinishedAt: now, lastStatus: "ok", lastError: null, lastDurationMs: 1 })
        expect(await states.claim(LIVEKIT_JOB, claim)).toBe(false)
        expect(await states.claim(LIVEKIT_JOB, { ...claim, now: new Date(+now + 60000) })).toBe(true)
    }
    expect(await admissions().countDocuments()).toBe(0)
})
