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
import { plays } from "@/features/campaigns/models/plays"
import { deployment } from "@/lib/integrations/deployment"
import { campaignRoom } from "@/features/livekit/server/tokens"
import { admissionKey } from "@/features/campaigns/server/call/access"
import { admissions, revoke } from "@/features/livekit/server/recovery"
import { config } from "@/features/livekit/server/config"
import * as sdk from "livekit-server-sdk"
import { POST as webhook } from "@/app/api/livekit/webhook/route"
import { wake, recoverRecordings } from "@/features/campaigns/server/recordings/recovery"
import { scopedService } from "@/lib/integrations/scoped"
import type { IntegrationsPersistence } from "@nandobfer/integracoes/server"
import { collect, outcomes, published } from "../../telemetry/signals"
const mock = vi.hoisted(() => ({
    remove: vi.fn(),
    storage: vi.fn(),
    start: vi.fn(),
    stop: vi.fn(),
    list: vi.fn(),
    peers: vi.fn(),
    auth: vi.fn(),
    jwt: vi.fn(),
    files: vi.fn(),
    head: vi.fn(),
    convert: vi.fn(),
    allowed: vi.fn(),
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
vi.mock("@/features/campaigns/server/table-realtime", () => ({ authorizedUsers: mock.allowed }))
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
            removeParticipant: vi.fn(),
        },
    }),
}))
vi.mock("@/lib/integrations/config", () => ({
    getIntegration: async () => ({ values: { endpoint: "https://storage.test", bucket: "test", accessKey: "test", secretKey: "test" } }),
}))
vi.mock("@/lib/storage/s3", () => ({
    storageTarget: () => "s",
    recordingStorage: async () => {
        await mock.storage()
        return { remove: mock.remove }
    },
    getFileObject: mock.files,
    headFile: mock.head,
}))
vi.mock("@/features/livekit/server/audio-processing", () => ({
    processAudio: mock.convert,
    InvalidRecordingAudio: class extends Error {},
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
    mock.head.mockResolvedValue({ contentLength: 100 })
    mock.allowed.mockResolvedValue(["a", "b"])
    mock.convert.mockImplementation(async (_target, _raw, _out, length) => ({ length, bytes: 100 }))
    await sessions().deleteMany({})
    await segments().deleteMany({})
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
it("entra na partida aberta do Escudo do Mestre, sem que a gravação diga nada sobre ela", async () => {
    await plays().insertOne({ _id: "p1", campaignId: id, sessionId: "s1", title: "Descida à cripta", chapter: "", status: "open", versions: [{ version: null, at: 1, summary: "" }], current: { sceneId: null, revision: 0 }, scenes: {}, clues: {}, recordings: [], operations: [], revision: 1, startedAt: 1, endedAt: null, createdBy: "a" })
    const input = op()
    const { id: rid } = await execute(id, "a", "start", input)
    await execute(id, "a", "start", input)
    expect((await plays().findOne({ _id: "p1" }))!.recordings).toEqual([rid])
    const current = await read(new Request("http://localhost/api"), id, "a", ["current"])
    expect(await current.text()).not.toMatch(/cripta|p1|s1/)
    expect(Object.keys((await sessions().findOne({ _id: rid }))!)).not.toContain("play")
    await execute(id, "a", "end", op(1), rid)
    expect((await plays().findOne({ _id: "p1" }))!.status).toBe("open")
})
it("a gravação que não começa não muda a partida", async () => {
    await plays().insertOne({ _id: "p2", campaignId: id, sessionId: "s1", title: "", chapter: "", status: "open", versions: [{ version: null, at: 1, summary: "" }], current: { sceneId: null, revision: 0 }, scenes: {}, clues: {}, recordings: [], operations: [], revision: 1, startedAt: 1, endedAt: null, createdBy: "a" })
    mock.storage.mockRejectedValueOnce(new Error("fora"))
    await expect(execute(id, "a", "start", op())).rejects.toThrow()
    expect(await plays().findOne({ _id: "p2" })).toMatchObject({ status: "open", recordings: [], revision: 1 })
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
    // A varredura agenda outra passagem em dois segundos. Descarte o timer
    // para não assumir as sessões dos próximos testes em máquinas lentas.
    async function recoverOnce() {
        vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
        try {
            await recoverRecordings()
        } finally {
            vi.useRealTimers()
        }
    }
    await recoverOnce()
    const r = await sessions().findOne({ _id: session })
    expect(r).toMatchObject({ status: "partial", audioStatus: "available", open: false, days: 30 })
    expect(r!.expiresAt - r!.endedAt).toBe(30 * 86400000)
    const input = op(r!.revision)
    await execute(id, "a", "delete", input, session)
    await execute(id, "a", "delete", input, session)
    await recoverOnce()
    expect((await sessions().findOne({ _id: session }))?.audioStatus).toBe("deleted")
    expect(await segments().countDocuments({ session })).toBe(2)
})
it("isola timeout persistente e publica a outra faixa", async () => {
    const { id: session } = await execute(id, "a", "start", op())
    const now = Date.now()
    await sessions().updateOne({ _id: session }, { $set: { intervals: [{ start: now - 2000 }] } })
    for (const sid of ["slow", "fast"])
        await segments().insertOne({
            _id: sid,
            session,
            member: "m",
            identity: "i",
            room,
            sid,
            interval: 0,
            requested: now - 2000,
            start: now - 1000,
            end: now,
            state: "process",
        })
    mock.convert.mockImplementation(async (_, raw: string) => {
        if (raw.endsWith("slow.ogg")) throw Error("timeout")
        return { length: 1000, bytes: 100 }
    })
    await execute(id, "a", "end", op(1), session)
    for (let i = 0; i < 3; i++) await expect(advance()).rejects.toThrow()
    expect(await segments().findOne({ _id: "fast" })).toMatchObject({ state: "ready", clean: true })
    expect(await advance()).toMatchObject({ open: false, status: "partial", audioStatus: "available" })
    mock.files.mockResolvedValue({ body: null })
    expect((await read(req, id, "a", [session, "segments", "fast", "audio"])).status).toBe(200)
    expect(mock.remove.mock.calls.flat().some((key) => key.endsWith("slow.ogg"))).toBe(false)
    expect(await segments().findOne({ _id: "slow" })).toMatchObject({ state: "process", attempts: 4 })
    mock.convert.mockResolvedValue({ length: 1000, bytes: 100 })
    expect(await advance()).toMatchObject({ status: "completed", retryAudio: false, valid: 2 })
    expect(mock.remove.mock.calls.flat().some((key) => key.endsWith("slow.ogg"))).toBe(true)
})
it.each(["ENOSPC", "ENOENT", "upload indisponível"])("preserva o bruto após cinco falhas de infraestrutura: %s", async (code) => {
    const { id: session } = await execute(id, "a", "start", op())
    const now = Date.now()
    await sessions().updateOne({ _id: session }, { $set: { intervals: [{ start: now - 3000 }] } })
    await segments().insertOne({
        _id: "recoverable",
        session,
        member: "m",
        identity: "i",
        room,
        sid: "mic",
        interval: 0,
        requested: now - 2000,
        start: now - 1000,
        end: now,
        state: "process",
    })
    mock.convert.mockRejectedValue(Object.assign(Error(code), { code }))
    await execute(id, "a", "end", op(1), session)
    for (let i = 0; i < 3; i++) await expect(advance()).rejects.toThrow()
    expect(await advance()).toMatchObject({ open: false, retryAudio: true, audioStatus: "pending" })
    await expect(advance()).rejects.toThrow()
    expect(mock.remove).not.toHaveBeenCalled()
    expect(await segments().findOne({ _id: "recoverable" })).toMatchObject({ state: "process", attempts: 5 })
    mock.convert.mockResolvedValue({ length: 1000, bytes: 100 })
    expect(await advance()).toMatchObject({ open: false, status: "completed", valid: 1 })
    expect(mock.remove).toHaveBeenCalledExactlyOnceWith(mock.convert.mock.calls[0][1])
})
it("serializa troca de bucket e reserva nas duas ordens", async () => {
    const inside = Promise.withResolvers<void>(),
        release = Promise.withResolvers<void>()
    const set = vi.fn(async () => {
        inside.resolve()
        await release.promise
    })
    const service = scopedService(
        async () => ({ configs: { list: async () => [], set } }) as unknown as IntegrationsPersistence,
        "livekit",
        () => {},
        () => {},
    )
    const change = () => service.configs.set("storage_s3", { "publicValues.bucket": "new" }, "admin")
    const changing = change()
    await inside.promise
    try {
        await expect(execute(id, "a", "start", op())).rejects.toThrow()
        expect(await sessions().countDocuments()).toBe(0)
    } finally {
        release.resolve()
        await changing
    }
    await execute(id, "a", "start", op())
    await expect(change()).rejects.toThrow(/gravações/)
    expect(set).toHaveBeenCalledOnce()
})
it("filtra assinantes e mestre privado após perderem campaigns.play", async () => {
    const { notify } = await import("@/features/campaigns/server/recordings/realtime")
    const { id: session } = await execute(id, "a", "start", op())
    const r = (await sessions().findOne({ _id: session }))!
    mock.notify.mockClear()
    mock.allowed.mockResolvedValue(["a"])
    await notify(r, "recording")
    expect(mock.notify.mock.calls[0][0]).toEqual(["private-campaigns-u-a"])
    mock.allowed.mockResolvedValue(["b"])
    await notify({ ...r, open: false }, "deleted")
    expect(mock.notify).toHaveBeenCalledOnce()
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
async function advance(rid?: string) {
    const filter = { campaignId: id, ...(rid ? { _id: rid } : {}) }
    const r = await sessions().findOneAndUpdate(
        filter,
        { $set: { claim: randomUUID(), until: Date.now() + 60000 } },
        { returnDocument: "after" },
    )
    await step(r!)
    return (await sessions().findOne(filter))!
}
it("libera a reserva mesmo sem o único bruto e permite excluir a recuperação sem afetar o encontro seguinte", async () => {
    const { id: session } = await execute(id, "a", "start", op())
    const now = Date.now()
    await sessions().updateOne({ _id: session }, { $set: { intervals: [{ start: now - 3000 }] } })
    await segments().insertOne({
        _id: "missing",
        session,
        member: "m",
        identity: "i",
        room,
        sid: "mic",
        interval: 0,
        requested: now - 2000,
        start: now - 1000,
        end: now,
        state: "process",
    })
    mock.convert.mockRejectedValue(Error("NoSuchKey"))
    await execute(id, "a", "end", op(1), session)
    await expect(advance(session)).rejects.toThrow()
    expect(await sessions().findOne({ _id: session })).toMatchObject({ open: false, retryAudio: true, audioStatus: "pending" })
    const next = await execute(id, "a", "start", op())
    for (let i = 0; i < 2; i++) await expect(advance(session)).rejects.toThrow()
    const pending = await advance(session)
    expect((await (await read(req, id, "a", [session])).json()).data.audioStatus).toBe("pending")
    await execute(id, "a", "delete", op(pending.revision), session)
    expect(await advance(session)).toMatchObject({ retryAudio: false, audioStatus: "deleted" })
    expect(mock.convert).toHaveBeenCalledTimes(4)
    expect(await sessions().findOne({ _id: next.id })).toMatchObject({ open: true })
})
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
async function admitPeer() {
    const member = String((await MemberModel.findOne({ campaignId: id, userId: "b" }))!._id)
    await admissions().insertOne({
        _id: admissionKey(room, "test:", id, member),
        instance: deployment("livekit").instance,
        campaign: id,
        user: "b",
        identity: "peer",
        member,
        admittedAt: Date.now() - 10000,
        closing: false,
        version: 1,
        expires: Date.now() + 60000,
        sessionVersion: 0,
        revision: "1",
        viewAs: "",
        nonce: "n",
    })
}
it("publica os três participantes na lista e no detalhe antes do acesso ao storage indisponível", async () => {
    const { id: session } = await execute(id, "a", "start", op())
    await people().insertMany(
        ["a", "b", "c"].map((user) => ({
            _id: randomUUID(),
            session,
            member: randomUUID(),
            user,
            name: user,
            color: "#ffffff",
            role: "player",
            periods: [],
        })),
    )
    await execute(id, "a", "end", op(1), session)
    mock.storage.mockRejectedValueOnce(Error("Storage indisponível"))
    await expect(advance(session)).rejects.toThrow("Storage indisponível")
    expect(await sessions().findOne({ _id: session })).toMatchObject({ open: false, count: 3, retryAudio: true })
    const list = (await (await read(req, id, "a", [])).json()).data
    const detail = (await (await read(req, id, "a", [session])).json()).data
    expect(list.items).toMatchObject([{ id: session, count: 3, audioStatus: "pending" }])
    expect(detail).toMatchObject({ id: session, count: 3, audioStatus: "pending" })
    expect(detail.people).toHaveLength(3)
})
it.each(["indeterminada", "entrada tardia", "segmento confirmado"])(
    "microfone breve entre sessões no mesmo segundo: %s",
    async (scenario) => {
        const base = Math.floor(Date.now() / 1000) * 1000
        const clock = vi.spyOn(Date, "now").mockReturnValue(base + 10)
        const receive = vi.spyOn(sdk.WebhookReceiver.prototype, "receive")
        try {
            await admitPeer()
            const ids: string[] = []
            for (const ms of [100, 500]) {
                clock.mockReturnValue(base + ms)
                const { id: session } = await execute(id, "a", "start", op())
                ids.push(session)
                clock.mockReturnValue(base + ms + 200)
                await execute(id, "a", "end", op(1), session)
                await advance(session)
            }
            const deliver = async () => {
                for (const event of ["track_published", "track_unpublished"]) {
                    receive.mockResolvedValue({
                        id: id + event,
                        event,
                        createdAt: BigInt(base / 1000),
                        room: { name: room },
                        participant: { identity: "peer", joinedAtMs: BigInt(scenario === "entrada tardia" ? base + 520 : 0) },
                        track: { type: sdk.TrackType.AUDIO, source: sdk.TrackSource.MICROPHONE, sid: "brief" },
                    } as sdk.WebhookEvent)
                    await webhook(new Request(req.url, { method: "POST", headers: { authorization: "ok" } }))
                }
                for (const session of ids) await advance(session)
            }
            await deliver()
            await deliver()
            const list = (await (await read(req, id, "a", [])).json()).data.items
            expect(list).toHaveLength(2)
            if (scenario === "entrada tardia") {
                expect(await segments().countDocuments({ session: ids[0] })).toBe(0)
            expect(await segments().countDocuments({ session: ids[1], sid: "brief", state: "gap" })).toBe(1)
            expect(await segments().findOne({ session: ids[1], sid: "brief" })).toMatchObject({ requested: base + 520 })
                expect(list[0]).not.toHaveProperty("uncertainGap")
                expect(list[1]).not.toHaveProperty("uncertainGap")
                return
            }
            const ambiguous = await events()
                .find({ campaignId: id, session: "", track: { $exists: true } })
                .toArray()
            expect(ambiguous).toHaveLength(2)
            expect(ambiguous[0].candidates?.map((c) => c.session).sort()).toEqual([...ids].sort())
            expect(await segments().countDocuments({ sid: "brief" })).toBe(0)
            for (const item of list) {
                expect(item).toMatchObject({ uncertainGap: true, count: 0 })
                const detail = (await (await read(req, id, "a", [item.id])).json()).data
                expect(detail).toMatchObject({ uncertainGap: true, people: [], segments: [] })
                expect(detail).not.toHaveProperty("candidates")
            }
            if (scenario === "indeterminada") return
            const member = ambiguous[0].candidates![0].member
            await segments().insertOne({
                _id: "proof",
                session: ids[1],
                interval: 0,
                member,
                room,
                identity: "peer",
                sid: "brief",
                requested: base + 550,
                state: "ready",
                clean: true,
            })
            await deliver()
            expect(await events().countDocuments({ session: ids[1], "track.sid": "brief" })).toBe(2)
            for (const session of ids) expect((await (await read(req, id, "a", [session])).json()).data).not.toHaveProperty("uncertainGap")
            expect(await events().countDocuments({ session: ids[0], "track.sid": "brief" })).toBe(0)
            expect(await segments().countDocuments({ state: "gap" })).toBe(0)
        } finally {
            clock.mockRestore()
            receive.mockRestore()
        }
    },
)
it.each([false, true])("registra lacuna única com webhooks invertidos; entrega após finalização: %s", async (late) => {
    const { id: session } = await execute(id, "a", "start", op())
    await admitPeer()
    const initial = await advance()
    const createdAt = BigInt(Math.floor(Date.now() / 1000))
    if (late) {
        await execute(id, "a", "end", op(initial.revision), session)
        expect(await advance()).toMatchObject({ open: false, status: "completed", gaps: 0 })
        await revoke((await admissions().findOne({ campaign: id, identity: "peer" }))!, await config())
        expect(await admissions().findOne({ campaign: id })).toBeNull()
    }
    const receive = vi.spyOn(sdk.WebhookReceiver.prototype, "receive")
    try {
        for (const event of ["track_unpublished", "track_published", "track_published"]) {
            receive.mockResolvedValue({
                id: session + event,
                event,
                createdAt,
                room: { name: room },
                participant: { identity: "peer" },
                track: { type: sdk.TrackType.AUDIO, source: sdk.TrackSource.MICROPHONE, sid: "short" },
            } as sdk.WebhookEvent)
            await webhook(new Request(req.url, { method: "POST", headers: { authorization: "ok" } }))
        }
        await advance()
        const active = await advance()
        if (!late) await execute(id, "a", "end", op(active.revision), session)
        expect(await advance()).toMatchObject({ open: false, status: "failed", gaps: 1, count: 1 })
        expect(await events().countDocuments({ session, kind: "track_published" })).toBe(1)
        expect(await segments().countDocuments({ session, state: "gap", sid: "short" })).toBe(1)
        expect(mock.start).not.toHaveBeenCalled()
    } finally {
        receive.mockRestore()
    }
})
it("reconsultas de estado durante queda e retorno da mesa conservam o segmento ativo", async () => {
    const { id: session } = await execute(id, "a", "start", op())
    await admitPeer()
    mock.peers.mockResolvedValue([
        { identity: "peer", tracks: [{ type: sdk.TrackType.AUDIO, source: sdk.TrackSource.MICROPHONE, sid: "mic" }] },
    ])
    mock.start.mockResolvedValue({ egressId: "eg" })
    await advance()
    mock.list.mockResolvedValue([{ roomName: room, egressId: "eg", status: sdk.EgressStatus.EGRESS_ACTIVE }])
    const active = await advance()
    const original = await segments().find({ session }).toArray()
    expect(original).toHaveLength(1)
    const { TableSession } = await import("@/features/campaigns/table/realtime/session")
    const { QueryClient } = await import("@tanstack/react-query")
    const table = new TableSession(
        { id, me: { userId: "b" } } as import("@/features/campaigns/types").Campaign,
        "scene",
        1,
        new QueryClient(),
        vi.fn(),
    )
    const admit = () => table.receive({ type: "roster", members: [], diceSince: 0 })
    admit()
    for (const ready of [false, true]) {
        if (ready) admit()
        else table.disconnect()
        expect(table.ready).toBe(ready)
        const state = await (await read(req, id, "b", ["current"])).json()
        expect(state.data).toMatchObject({ revision: active.revision, status: "recording" })
        await advance()
        expect(await segments().find({ session }).toArray()).toEqual(original)
    }
    expect(mock.start).toHaveBeenCalledOnce()
    expect(mock.stop).not.toHaveBeenCalled()
})
it.each(["pause", "end"] as const)("interrompe e limpa o bruto antes de confirmar %s", async (action) => {
    const { id: rid } = await execute(id, "a", "start", op())
    await admitPeer()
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
    mock.stop.mockRejectedValueOnce(Error("timeout"))
    await execute(id, "a", action, op(active.revision), rid)
    expect(mock.stop).toHaveBeenCalledWith("e")
    const pending = action === "pause" ? "pausing" : "finalizing"
    const stopping = await advance()
    expect(stopping.status).toBe(pending)
    expect(stopping.endedAt).toBe(0)
    expect(stopping.intervals[0].end).toBeUndefined()
    const cutoff = stopping.intervals[0].cutoff!
    const stoppedAt = cutoff + 1000
    expect(mock.convert).not.toHaveBeenCalled()
    const s = await segments().findOne({ session: rid })
    mock.list.mockResolvedValue([
        {
            ...e,
            status: sdk.EgressStatus.EGRESS_COMPLETE,
            fileResults: [
                {
                    filename: mock.start.mock.calls[0][1],
                    // O Egress entrega int64 em nanossegundos: em Number, ms * 1e6 perde precisão.
                    startedAt: BigInt(s!.requested) * BigInt(1000000),
                    endedAt: BigInt(stoppedAt) * BigInt(1000000),
                },
            ],
        },
    ])
    mock.remove.mockRejectedValueOnce(Error("offline"))
    await expect(advance()).rejects.toThrow()
    expect((await sessions().findOne({ _id: rid }))?.status).toBe(pending)
    const paused = await advance()
    expect(paused.status).toBe(action === "pause" ? "paused" : "completed")
    expect(mock.remove).toHaveBeenCalledWith(mock.start.mock.calls[0][1])
    expect(mock.convert).toHaveBeenCalledOnce()
    expect(paused.intervals[0].end).toBeGreaterThanOrEqual(stoppedAt)
    if (action === "end") expect(paused.endedAt).toBe(paused.intervals[0].end)
    expect(mock.convert.mock.calls[0][3]).toBe(cutoff - s!.requested)
    expect((await segments().findOne({ session: rid }))?.end).toBe(cutoff)
    expect(await people().countDocuments({ session: rid })).toBe(1)
})
it.skipIf(!process.env.TEST_RECORDING_AUDIO)(
    "parada atrasada: confirma o fim após o último tom bruto e promove só o tom autorizado",
    async () => {
        const { execFileSync } = await import("node:child_process")
        const { mkdtempSync, rmSync } = await import("node:fs")
        const { tmpdir } = await import("node:os")
        const { trimAudio } = await vi.importActual<typeof import("@/features/livekit/server/audio-processing")>(
            "@/features/livekit/server/audio-processing",
        )
        const dir = mkdtempSync(tmpdir() + "/test-stop-")
        const source = dir + "/raw.ogg",
            output = dir + "/audio.m4a"
        const start = Date.now() - 4000
        const clock = vi.spyOn(Date, "now").mockReturnValue(start)
        try {
            const { id: session } = await execute(id, "a", "start", op())
            await admitPeer()
            mock.peers.mockResolvedValue([
                { identity: "peer", tracks: [{ type: sdk.TrackType.AUDIO, source: sdk.TrackSource.MICROPHONE, sid: "mic" }] },
            ])
            mock.start.mockResolvedValue({ egressId: "e" })
            const running = await advance()
            const e = { roomName: room, egressId: "e", status: sdk.EgressStatus.EGRESS_ACTIVE }
            mock.list.mockResolvedValue([e])
            clock.mockReturnValue(start + 2000)
            await execute(id, "a", "pause", op(running.revision), session)
            clock.mockReturnValue(start + 3000)
            expect((await advance()).intervals[0].end).toBeUndefined()
            // O Egress simulado termina um segundo após o pedido.
            execFileSync("ffmpeg", [
                "-v",
                "error",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=440:duration=2",
                "-f",
                "lavfi",
                "-i",
                "sine=frequency=880:duration=1",
                "-filter_complex",
                "[0:a][1:a]concat=n=2:v=0:a=1",
                "-c:a",
                "libopus",
                source,
            ])
            const samples = (file: string) => execFileSync("ffmpeg", ["-v", "error", "-i", file, "-ar", "8000", "-f", "s16le", "-"])
            const raw = samples(source)
            mock.list.mockResolvedValue([
                {
                    ...e,
                    status: sdk.EgressStatus.EGRESS_COMPLETE,
                    fileResults: [{ filename: mock.start.mock.calls[0][1], startedAt: BigInt(start) * BigInt(1000000), endedAt: BigInt(start + 3000) * BigInt(1000000) }],
                },
            ])
            mock.convert.mockImplementation(async (_target, _raw, _out, ms) => ({
                length: await trimAudio(source, output, ms),
                bytes: 100,
            }))
            const result = await advance()
            expect(result.intervals[0]).toEqual({ start, cutoff: start + 2000, end: start + 3000 })
            expect(raw.length / 16).toBeLessThanOrEqual(result.intervals[0].end! - start)
            function crossings(pcm: Buffer) {
                let n = 0
                for (let i = 2; i < pcm.length; i += 2) if (pcm.readInt16LE(i - 2) < 0 && pcm.readInt16LE(i) >= 0) n++
                return n
            }
            expect(Math.abs(crossings(raw.subarray(32000)) - 880)).toBeLessThan(25)
            expect(Math.abs(crossings(samples(output)) - 880)).toBeLessThan(25)
            expect(mock.remove).toHaveBeenCalledWith(mock.start.mock.calls[0][1])
        } finally {
            clock.mockRestore()
            rmSync(dir, { recursive: true, force: true })
        }
    },
    20000,
)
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
    mock.auth.mockResolvedValue({ userId: "b", realUserId: "b" })
    const leave = () => MemberModel.updateOne({ campaignId: id, userId: "b" }, { $set: { status: "left" } })
    const join = () => MemberModel.updateOne({ campaignId: id, userId: "b" }, { $set: { status: "joined" } })
    mock.head.mockImplementationOnce(async () => {
        await leave()
        return { contentLength: 100 }
    })
    await expect(read(new Request(req.url, { method: "HEAD" }), id, "b", path)).rejects.toThrow()
    await join()
    const cancel = vi.fn()
    mock.files.mockImplementationOnce(async () => {
        await leave()
        return { body: new ReadableStream({ cancel }) }
    })
    await expect(read(req, id, "b", path)).rejects.toThrow()
    expect(cancel).toHaveBeenCalledOnce()
    await join()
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
it.each([
    ["nenhum áudio pronto", false],
    ["parte do áudio pronta", true],
])("com %s, a gravação só conta como finalizada quando não resta áudio a recuperar, com a espera inteira (DND-108)", async (_, some) => {
    collect()
    const work = () => published("dndicas_campaign_stage_seconds_sum", { stage: "recording", phase: "work" })
    const before = { ok: outcomes("recording.finish").ok ?? 0, work: work() }
    const gained = () => ({ ok: (outcomes("recording.finish").ok ?? 0) - before.ok, partial: outcomes("recording.finish").partial ?? 0, work: work() - before.work })
    const { id: session } = await execute(id, "a", "start", op())
    const now = Date.now()
    await sessions().updateOne({ _id: session }, { $set: { intervals: [{ start: now - 3000 }] } })
    await segments().insertOne({ _id: "late", session, member: "m", identity: "i", room, sid: "mic", interval: 0, requested: now - 2000, start: now - 1000, end: now, state: "process" })
    if (some) await segments().insertOne({ _id: "ready", session, member: "m", identity: "i", room, sid: "other", interval: 0, requested: now - 3000, start: now - 3000, end: now - 2000, state: "ready", clean: true })
    mock.convert.mockRejectedValue(Object.assign(Error("ENOSPC"), { code: "ENOSPC" }))
    await execute(id, "a", "end", op(1), session)
    for (let i = 0; i < 3; i++) await expect(advance()).rejects.toThrow()
    expect(await advance()).toMatchObject({ open: false, status: some ? "partial" : "finalizing", retryAudio: true, finalizedAt: expect.any(Number) })
    expect(gained()).toEqual({ ok: 0, partial: 0, work: 0 })
    // A recuperação só acontece uma hora depois da primeira passada.
    const hour = 3_600_000
    await sessions().updateOne({ _id: session }, { $inc: { endRequestedAt: -hour, finalizedAt: -hour } })
    mock.convert.mockResolvedValue({ length: 1000, bytes: 100 })
    const done = await advance()
    expect(done).toMatchObject({ status: "completed", retryAudio: false, finishedAt: expect.any(Number) })
    expect(gained()).toMatchObject({ ok: 1, partial: 0 })
    expect(gained().work).toBeGreaterThanOrEqual(3600)
    await advance()
    expect(gained()).toMatchObject({ ok: 1, partial: 0 })
})
