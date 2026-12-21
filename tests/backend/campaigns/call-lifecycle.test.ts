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
import { persistence } from "@nandobfer/integracoes/server"
import { encryptSecret } from "@/lib/crypto/secretBox"
import { roster } from "@/features/campaigns/server/call/access"
import { mongoosePersistence } from "@nandobfer/integracoes/mongoose"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { admissions, review, revoke, recover } from "@/features/livekit/server/recovery"
import { deployment } from "@/lib/integrations/deployment"
const remove = vi.hoisted(() => vi.fn())
// O limite de ingressos por usuário sobrevive entre casos no mesmo processo.
let playerId: string
vi.mock("@/lib/db", () => ({ dbConnect: async () => {}, recordAudit: vi.fn() }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn() }))
vi.mock("@/features/hocuspocus/server/lifecycle", () => ({ invalidateRooms: vi.fn() }))
vi.mock("@/features/campaigns/server/tool-realtime", () => ({ clearTools: vi.fn() }))
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: async () => ({ id: "owner" }) }))
vi.mock("@/features/auth/auth-options", () => ({ getAuthIntegrationSettings: async () => ({ maxAgeSeconds: 900 }) }))
vi.mock("next-auth/jwt", () => ({ getToken: async () => ({ id: playerId, iat: Date.now() / 1000, exp: Date.now() / 1000 + 600 }) }))
vi.mock("@/features/perfix/server/access", () => ({
    requireAccess: async () => ({ userId: playerId, realUserId: playerId }),
    resolveAccess: async () => ({ userId: playerId }),
    requirePermissions: vi.fn(),
}))
vi.mock("@/features/users/models/user", () => ({
    User: { findById: () => ({ select: () => ({ lean: async () => ({ sessionVersion: 0 }) }) }) },
}))
import { config } from "@/features/livekit/server/config"
import { createHash } from "node:crypto"
import { invalidateStoredIntegrations } from "@nandobfer/integracoes/server"
async function seed(env = deployment("livekit")) {
    const { configs } = mongoosePersistence()
    if (!(await configs.exists(env.storage))) await configs.create(env.storage, "admin")
    await configs.set(
        env.storage,
        {
            "publicValues.namespace": env.namespace,
            "publicValues.internalUrl": "http://livekit:7880",
            "publicValues.publicUrl": "wss://livekit.nandoburgos.dev",
            "secretValues.apiKey": encryptSecret(env.namespace),
            "secretValues.apiSecret": encryptSecret("s".repeat(48)),
        },
        "admin",
    )
}
let repl: MongoMemoryReplSet
beforeEach(async () => {
    playerId = new mongoose.Types.ObjectId().toString()
    vi.stubEnv("LIVEKIT_SIGNAL_LOGS_SAFE", "1")
    vi.stubEnv("INTEGRATIONS_ENCRYPTION_KEY", Buffer.alloc(32, 9).toString("base64"))
    vi.spyOn(sdk.RoomServiceClient.prototype, "removeParticipant").mockImplementation(remove)
    vi.spyOn(sdk.RoomServiceClient.prototype, "listRooms").mockResolvedValue([])
    await seed()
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
    expect(remove).toHaveBeenCalledWith(expect.stringContaining(":campaign:"), "p", { revokeTokenTs: expect.any(BigInt) })
    expect(await admissions().countDocuments()).toBe(1)
})

async function fixture() {
    const campaign = await CampaignModel.create({ name: "Teste", ownerId: "owner" })
    const id = String(campaign._id)
    const [, player] = await MemberModel.create(
        (["owner", "player"] as const).map((role) => ({
            role,
            userId: role === "player" ? playerId : role,
            campaignId: campaign._id,
            primaryColor: "#aabbcc",
        })),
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
it("preserva admissão anterior à retenção até uma troca real do segredo", async () => {
    const { id, enter } = await fixture()
    expect((await enter()).status).toBe(200)
    const { namespace, storage } = deployment("livekit")
    const legacy = {
        internalUrl: "http://livekit:7880",
        publicUrl: "wss://livekit.nandoburgos.dev",
        namespace,
        apiKey: namespace,
        apiSecret: "s".repeat(48),
    }
    const revision = createHash("sha1").update(JSON.stringify(legacy)).digest("hex").slice(0, 12)
    await admissions().updateOne({ campaign: id }, { $set: { revision } })
    await review(id)
    expect(remove).not.toHaveBeenCalled()
    await mongoosePersistence().configs.set(storage, { "publicValues.recordingRetentionDays": 45 }, "admin")
    invalidateStoredIntegrations()
    await review(id)
    expect(remove).not.toHaveBeenCalled()
    await mongoosePersistence().configs.set(storage, { "secretValues.apiSecret": encryptSecret("x".repeat(48)) }, "admin")
    invalidateStoredIntegrations()
    try {
        await review(id)
        expect(remove).toHaveBeenCalledOnce()
    } finally {
        await seed()
        invalidateStoredIntegrations()
    }
})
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
            expect(remove).toHaveBeenCalledWith(expect.stringContaining(":campaign:"), data.identity, {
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
    const other = deployment("livekit", { OPEX_PREVIEW: "1", OPEX_PREVIEW_URL: "https://other.example.org", COMPOSE_PROJECT_NAME: "other" })
    await seed(other)
    const documents = mongoose.connection.collection("integration_configs")
    const local = { integrationId: deployment("livekit").storage },
        foreign = { integrationId: other.storage }
    const before = await documents.findOne(local),
        preserved = await documents.findOne(foreign)
    expect(before).toBeTruthy()
    expect(preserved).toBeTruthy()
    const scoped = await persistence()
    remove.mockRejectedValueOnce(Error("offline")).mockImplementationOnce(async () => {
        started.resolve()
        await done.promise
    })
    await expect(scoped.configs.remove("livekit")).rejects.toThrow()
    expect(await documents.findOne(local)).toEqual(before)
    expect(await documents.findOne(foreign)).toEqual(preserved)
    const pending = scoped.configs.remove("livekit")
    await started.promise
    try {
        expect((await enter()).status).toBe(503)
        expect(
            (await diagnostic(new Request(origin, { method: "POST", headers: { origin }, body: JSON.stringify({ action: "open" }) })))
                .status,
        ).toBe(503)
        expect(await documents.findOne(local)).toEqual(before)
        expect(await runs().countDocuments()).toBe(0)
    } finally {
        done.resolve()
        await pending
    }
    expect(await admissions().countDocuments()).toBe(0)
    expect(await documents.findOne(local)).toBeNull()
    expect(await documents.findOne(foreign)).toEqual(preserved)
    await expect(config()).rejects.toThrow()
})
it("dois primeiros POSTs sobrepostos recebem JWTs da mesma admissão", async () => {
    const { enter, id, memberId } = await fixture()
    const both = Promise.withResolvers<void>()
    const sign = sdk.AccessToken.prototype.toJwt
    let arrivals = 0
    // Sincroniza depois das leituras iniciais, antes de qualquer gravação. A assinatura é real.
    const barrier = vi.spyOn(sdk.AccessToken.prototype, "toJwt").mockImplementation(async function (this: sdk.AccessToken) {
        if (++arrivals === 2) both.resolve()
        await both.promise
        return sign.call(this)
    })
    try {
        const responses = await Promise.all([enter(), enter()])
        expect(responses.map((r) => r.status)).toEqual([200, 200])
        const rows = await admissions().find({ campaign: id }).toArray()
        expect(rows).toHaveLength(1)
        const { identity } = rows[0]
        const c = await config()
        const verifier = new sdk.TokenVerifier(c.key, c.secret)
        for (const response of responses) {
            const { data } = await response.json()
            expect(data.identity).toBe(identity)
            expect(data.participants).toEqual([{ memberId, identity }])
            expect((await verifier.verify(data.token)).sub).toBe(identity)
        }
    } finally {
        barrier.mockRestore()
    }
})
it.each(["closing", "excluída"])("após E11000, a aba atrasada não reabre nem recria a admissão %s", async (state) => {
    const { enter, id } = await fixture()
    const firstRead = Promise.withResolvers<void>()
    const allowInsert = Promise.withResolvers<void>()
    const reread = Promise.withResolvers<void>()
    const allowRetry = Promise.withResolvers<void>()
    const sign = sdk.AccessToken.prototype.toJwt
    let calls = 0
    // A outra aba grava entre a leitura vazia e o upsert. Só o caminho de E11000 assina novamente.
    const barrier = vi.spyOn(sdk.AccessToken.prototype, "toJwt").mockImplementation(async function (this: sdk.AccessToken) {
        const attempt = ++calls
        const token = await sign.call(this)
        if (attempt === 1) {
            firstRead.resolve()
            await allowInsert.promise
        } else if (attempt === 3) {
            reread.resolve()
            await allowRetry.promise
        }
        return token
    })
    const delayed = enter()
    try {
        await firstRead.promise
        expect((await enter()).status).toBe(200)
        allowInsert.resolve()
        await Promise.race([
            reread.promise,
            delayed.then(() => {
                throw Error("Ingresso terminou antes da releitura")
            }),
        ])
        const row = await admissions().findOne({ campaign: id, closing: false })
        expect(row).toBeTruthy()
        const c = await config()
        if (state === "closing") {
            remove.mockRejectedValueOnce(Error("offline"))
            await expect(revoke(row!, c)).rejects.toThrow("offline")
        } else {
            await revoke(row!, c)
        }
        const expected = state === "closing" ? [{ ...row, closing: true, revokedAt: expect.any(Number) }] : []
        expect(await admissions().find({ campaign: id }).toArray()).toEqual(expected)
        allowRetry.resolve()
        const response = await delayed
        expect(response.status).toBe(503)
        expect(await response.text()).not.toMatch(/"token"|eyJ[\w-]+\.[\w-]+\.[\w-]+/)
        expect(await admissions().find({ campaign: id }).toArray()).toEqual(expected)
    } finally {
        allowInsert.resolve()
        allowRetry.resolve()
        barrier.mockRestore()
        await delayed
    }
})
it("remoção atrasada após expiração do lease só alcança a geração anterior", async () => {
    const { enter, id, memberId } = await fixture()
    const first = (await (await enter()).json()).data
    const row = await admissions().findOne({ campaign: id })
    const c = await config()
    const connected = new Set([first.identity])
    const paused = Promise.withResolvers<void>(),
        resume = Promise.withResolvers<void>()
    remove
        .mockImplementationOnce(async (_, identity) => {
            paused.resolve()
            await resume.promise
            connected.delete(identity)
        })
        .mockImplementationOnce(async (_, identity) => {
            connected.delete(identity)
        })
    const late = revoke(row!, c)
    await paused.promise
    let current: string
    try {
        await admissions().updateOne({ _id: row!._id }, { $set: { claimUntil: Date.now() - 1 } })
        await review(id)
        expect(connected.size).toBe(0)
        current = (await (await enter()).json()).data.identity
        connected.add(current)
    } finally {
        resume.resolve()
        await late
    }
    expect(current).not.toBe(first.identity)
    expect(connected).toEqual(new Set([current]))
    expect(await roster(id, playerId)).toEqual([{ memberId, identity: current }])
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
        await seed()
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
        expect(await states.claim("shared", claim)).toBe(project === "preview-a")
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
