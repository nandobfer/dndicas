import { afterAll, beforeAll, beforeEach, it, expect, vi } from "vitest"
import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { POST } from "@/app/api/campaigns/[id]/recordings/[[...parts]]/route"
import { execute } from "@/features/campaigns/server/recordings/commands"
import { step } from "@/features/campaigns/server/recordings/recovery"
import { read } from "@/features/campaigns/server/recordings/queries"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { sessions, people, segments, events, indexes } from "@/features/campaigns/models/recordings"
import { deployment } from "@/lib/integrations/deployment"
import { campaignRoom } from "@/features/livekit/server/tokens"
import { admissionKey } from "@/features/campaigns/server/call/access"
import { admissions } from "@/features/livekit/server/recovery"
import * as sdk from "livekit-server-sdk"
import { POST as webhook } from "@/app/api/livekit/webhook/route"
import { wake, recoverRecordings } from "@/features/campaigns/server/recordings/recovery"
import { scopedService } from "@/lib/integrations/scoped"
import type { IntegrationsPersistence } from "@nandobfer/integracoes/server"
const mock = vi.hoisted(() => ({
    remove: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    list: vi.fn(),
    peers: vi.fn(),
    auth: vi.fn(),
    jwt: vi.fn(),
    files: vi.fn(),
    notify: vi.fn(),
}))
vi.mock("@/features/campaigns/server/recordings/recovery", async (original) => ({
    ...(await original<typeof import("@/features/campaigns/server/recordings/recovery")>()),
    wake: vi.fn(),
}))
vi.mock("@/lib/db", () => ({
    dbConnect: vi.fn(),
    recordAudit: vi.fn(async () => {}),
}))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: mock.notify }))
vi.mock("@/features/auth/auth-options", () => ({
    getAuthIntegrationSettings: async () => ({ maxAgeSeconds: 900 }),
}))
vi.mock("next-auth/jwt", () => ({ getToken: mock.jwt }))
vi.mock("@/features/perfix/server/access", () => ({
    requireAccess: mock.auth,
}))
vi.mock("@/features/campaigns/server/dto", () => ({
    userLabels: async () => new Map(),
}))
vi.mock("@/features/livekit/server/recovery", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/features/livekit/server/recovery")>()),
    authorized: async () => true,
}))
vi.mock("@/features/livekit/server/rotation", () => ({
    withGate: (_: boolean, f: (g: () => void) => unknown) => f(() => {}),
}))
vi.mock("@/features/livekit/server/egress", () => ({
    client: () => ({
        startTrackEgress: mock.start,
        listEgress: mock.list,
        stopEgress: mock.stop,
    }),
    outputFor: (_: unknown, s: unknown, path: string) => path,
}))
vi.mock("@/features/livekit/server/config", () => ({
    config: async () => ({
        sdk,
        instance: deployment("livekit").instance,
        key: "test",
        secret: "test-secret",
        prefix: "test:",
        rooms: {
            listRooms: async () => [{ name: room }],
            listParticipants: mock.peers,
        },
    }),
}))
vi.mock("@/lib/integrations/config", () => ({
    getIntegration: async () => ({ values: { endpoint: "https://storage.test", bucket: "test", accessKey: "test", secretKey: "test" } }),
}))
vi.mock("@/lib/storage/s3", () => ({
    storageTarget: () => "s",
    recordingStorage: async () => ({ remove: mock.remove }),
    getFileObject: mock.files,
    headFile: async () => ({ contentLength: 100 }),
}))
vi.mock("@/features/livekit/server/audio-processing", () => ({
    processAudio: async () => ({ length: 50, bytes: 100 }),
}))
let repl: MongoMemoryReplSet, id: string, room: string
const req = new NextRequest("http://localhost:4005/"),
    op = (revision = 0) => ({ operation: randomUUID(), revision })
beforeAll(async () => {
    repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(repl.getUri())
    await indexes()
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await repl?.stop()
})
beforeEach(async () => {
    vi.clearAllMocks()
    await sessions().deleteMany({})
    mock.auth.mockResolvedValue({ userId: "a", realUserId: "a" })
    mock.jwt.mockResolvedValue({
        id: "a",
        iat: Date.now() / 1000,
        exp: Date.now() / 1000 + 300,
    })
    id = String((await CampaignModel.create({ name: "Teste", ownerId: "a" }))._id)
    room = campaignRoom("test:", id, 1)
    for (const userId of ["a", "b"])
        await MemberModel.create({
            campaignId: id,
            userId,
            role: userId === "a" ? "owner" : "player",
            primaryColor: "#abcdef",
        })
    mock.list.mockResolvedValue([])
    mock.peers.mockResolvedValue([])
})
it("rejeita assinatura ausente ou inválida e deduplica notificações verificadas", async () => {
    const { id: rid } = await execute(id, "a", "start", op())
    vi.mocked(wake).mockClear()
    const request = (token?: string) =>
        new Request("http://localhost/api/livekit/webhook", { method: "POST", headers: token ? { authorization: token } : {}, body: "{}" })
    expect((await webhook(request())).status).toBe(401)
    expect((await webhook(request("invalid"))).status).toBe(403)
    expect(wake).not.toHaveBeenCalled()
    const receive = vi
        .spyOn(sdk.WebhookReceiver.prototype, "receive")
        .mockResolvedValue({ id: "one", room: { name: room }, event: "track_published" } as sdk.WebhookEvent)
    try {
        await webhook(request("ok"))
        await webhook(request("ok"))
        expect(wake).toHaveBeenCalledOnce()
        expect(await events().countDocuments({ session: rid, kind: "track_published" })).toBe(1)
    } finally {
        receive.mockRestore()
    }
})
it("recupera finalização órfã e preserva faixas válidas ao perder outra", async () => {
    const { id: session } = await execute(id, "a", "start", op())
    const now = Date.now()
    await sessions().updateOne({ _id: session }, { $set: { startedAt: now - 2000, intervals: [{ start: now - 2000 }] } })
    const row = { session, member: "b", identity: "i", room, interval: 0, requested: now - 2000, start: now - 1000, end: now + 3000 }
    await segments().insertMany([
        { ...row, _id: randomUUID(), sid: "ok", state: "process" },
        { ...row, _id: randomUUID(), sid: "bad", state: "gap" },
    ])
    await execute(id, "a", "end", op(1), session)
    await sessions().updateOne({ _id: session }, { $set: { claim: "dead", until: 1 } })
    await recoverRecordings()
    const r = await sessions().findOne({ _id: session })
    expect(r).toMatchObject({ status: "partial", audioStatus: "available", open: false, days: 30 })
    expect(r!.expiresAt - r!.endedAt).toBe(30 * 86400000)
    const input = op(r!.revision)
    await execute(id, "a", "delete", input, session)
    await execute(id, "a", "delete", input, session)
    await recoverRecordings()
    expect((await sessions().findOne({ _id: session }))?.audioStatus).toBe("deleted")
    expect(await segments().countDocuments({ session })).toBe(2)
})
it("a retenção isolada dispensa rotação e aceita somente inteiros de 1 a 365", async () => {
    const rotate = vi.fn(),
        set = vi.fn(),
        invalidate = vi.fn()
    const service = scopedService(
        async () => ({ configs: { list: async () => [], set } }) as unknown as IntegrationsPersistence,
        "livekit",
        () => {},
        invalidate,
        rotate,
    )
    const save = (days: number) => service.configs.set("livekit", { "publicValues.recordingRetentionDays": days }, "admin")
    await save(40)
    expect(set).toHaveBeenCalledOnce()
    expect(rotate).not.toHaveBeenCalled()
    expect(invalidate).not.toHaveBeenCalled()
    for (const n of [0, 1.5, 366]) await expect(save(n)).rejects.toThrow()
})
async function advance() {
    const r = await sessions().findOneAndUpdate(
        { campaignId: id },
        { $set: { claim: randomUUID(), until: Date.now() + 60000 } },
        { returnDocument: "after" },
    )
    await step(r!)
    return (await sessions().findOne({ campaignId: id }))!
}
it("reserva uma vez, preserva marcador e bloqueia comandos fora de ordem", async () => {
    const input = op(),
        a = await execute(id, "a", "start", input)
    expect(await execute(id, "a", "start", input)).toEqual(a)
    await expect(execute(id, "a", "start", op())).rejects.toMatchObject({
        status: 409,
    })
    const r = await advance()
    expect(r.status).toBe("recording")
    expect(mock.start).not.toHaveBeenCalled()
    const m = await execute(id, "a", "markers", { ...op(r.revision), at: Date.now(), title: "Segredo" }, a.id)
    const p = await execute(id, "a", "pause", op(m.revision!), a.id)
    await expect(execute(id, "a", "resume", op(p.revision!), a.id)).rejects.toMatchObject({ status: 409 })
    const paused = await advance()
    expect(paused.status).toBe("paused")
    const current = await (await read(req, id, "b", ["current"])).text()
    expect(current).not.toContain("Segredo")
    expect(current).not.toContain(a.id)
    await execute(id, "a", "resume", op(paused.revision), a.id)
    const resumed = await advance()
    expect(resumed.intervals).toHaveLength(2)
    await execute(id, "a", "end", op(resumed.revision), a.id)
    expect((await advance()).open).toBe(false)
    expect(await events().countDocuments({ session: a.id, kind: "markers" })).toBe(1)
    expect(JSON.stringify(mock.notify.mock.calls)).not.toContain("Segredo")
})
it("serializa inícios concorrentes", async () => {
    const results = await Promise.allSettled([execute(id, "a", "start", op()), execute(id, "a", "start", op())])
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1)
})
it.each(["b", "terceiro"])("recusa controle por %s", async (user) => {
    await expect(execute(id, user, "start", op())).rejects.toThrow()
    expect(await sessions().countDocuments({ campaignId: id })).toBe(0)
})
it.each(["simulação", "expirada", "ausente", "sem perfil", "arquivada", "removido", "válida"])("autoriza a rota: %s", async (mode) => {
    if (mode === "simulação") mock.auth.mockResolvedValue({ userId: "a", realUserId: "b" })
    if (mode === "ausente") mock.jwt.mockResolvedValue(null)
    if (mode === "expirada") mock.jwt.mockResolvedValue({ id: "a", iat: 0, exp: 1 })
    if (mode === "sem perfil") mock.auth.mockResolvedValue({})
    if (mode === "arquivada") await CampaignModel.updateOne({ _id: id }, { status: "archived" })
    if (mode === "removido") await MemberModel.updateOne({ campaignId: id, userId: "a" }, { status: "removed" })
    const res = await POST(
        new NextRequest("http://localhost/", {
            method: "POST",
            body: JSON.stringify(op()),
            headers: { origin: deployment("livekit").origin },
        }),
        { params: Promise.resolve({ id }) },
    )
    expect(res.ok).toBe(mode === "válida")
    expect(await sessions().countDocuments({ campaignId: id })).toBe(Number(mode === "válida"))
})
it("grava somente microfone admitido, preserva SID e corta na pausa", async () => {
    const { id: rid } = await execute(id, "a", "start", op()),
        member = String((await MemberModel.findOne({ campaignId: id, userId: "b" }))!._id)
    await admissions().insertOne({
        _id: admissionKey(room, "test:", id, member),
        instance: deployment("livekit").instance,
        campaign: id,
        user: "b",
        identity: "peer",
        closing: false,
        version: 1,
        expires: Date.now() + 60000,
        sessionVersion: 0,
        revision: "1",
        viewAs: "",
        nonce: "n",
    })
    const tracks = [
        {
            type: sdk.TrackType.AUDIO,
            source: sdk.TrackSource.MICROPHONE,
            sid: "mic",
        },
        { type: sdk.TrackType.VIDEO, source: sdk.TrackSource.CAMERA, sid: "cam" },
    ]
    mock.peers.mockResolvedValue([
        { identity: "peer", tracks },
        { identity: "stranger", tracks },
    ])
    mock.start.mockResolvedValue({ egressId: "e" })
    await advance()
    expect(mock.start).toHaveBeenCalledOnce()
    expect(mock.start.mock.calls[0][2]).toBe("mic")
    const e = {
        roomName: room,
        egressId: "e",
        status: sdk.EgressStatus.EGRESS_ACTIVE,
    }
    mock.list.mockResolvedValue([e])
    const active = await advance()
    expect(mock.start).toHaveBeenCalledOnce()
    await execute(id, "a", "pause", op(active.revision), rid)
    expect((await advance()).status).toBe("pausing")
    expect(mock.stop).toHaveBeenCalledWith("e")
    const s = await segments().findOne({ session: rid })
    mock.list.mockResolvedValue([
        {
            ...e,
            status: sdk.EgressStatus.EGRESS_COMPLETE,
            fileResults: [
                {
                    filename: mock.start.mock.calls[0][1],
                    startedAt: s!.requested * 1e6,
                    endedAt: (Date.now() + 1000) * 1e6,
                },
            ],
        },
    ])
    const paused = await advance()
    expect(paused.status).toBe("paused")
    expect((await segments().findOne({ session: rid }))?.end).toBe(paused.intervals[0].end)
    expect(await people().countDocuments({ session: rid })).toBe(1)
})
it("revalida visibilidade e Range, expira e remove mantendo histórico", async () => {
    const { id: rid } = await execute(id, "a", "start", op())
    await sessions().updateOne(
        { _id: rid },
        {
            $set: {
                open: false,
                status: "completed",
                audioStatus: "available",
                expiresAt: Date.now() + 60000,
            },
        },
    )
    await segments().insertOne({
        _id: "s",
        session: rid,
        member: "m",
        identity: "private",
        room,
        sid: "mic",
        interval: 0,
        requested: 1,
        state: "ready",
        bytes: 100,
    })
    const path = [rid, "segments", "s", "audio"]
    mock.files.mockResolvedValue({ body: null })
    await expect(read(req, id, "b", path)).rejects.toThrow()
    expect(mock.files).not.toHaveBeenCalled()
    await execute(id, "a", "visibility", { ...op(1), visibility: "campaign" }, rid)
    for (const [range, status] of [
        ["bytes=10-20", 206],
        ["bytes=100-", 416],
        ["bytes=-5", 206],
    ] as const)
        expect((await read(new Request(req.url, { headers: { range } }), id, "b", path)).status).toBe(status)
    await execute(id, "a", "visibility", { ...op(2), visibility: "owner" }, rid)
    await expect(read(req, id, "b", path)).rejects.toThrow()
    await sessions().updateOne({ _id: rid }, { $set: { expiresAt: 1 } })
    await expect(read(req, id, "a", path)).rejects.toThrow()
    mock.remove.mockRejectedValueOnce(Error("offline"))
    await expect(advance()).rejects.toThrow()
    expect((await advance()).audioStatus).toBe("expired")
    expect((await read(req, id, "a", [rid])).status).toBe(200)
})
