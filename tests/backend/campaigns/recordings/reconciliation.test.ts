import { it, beforeEach, afterAll, beforeAll, vi, expect } from "vitest"
import { randomUUID } from "node:crypto"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import mongoose from "mongoose"
import * as sdk from "livekit-server-sdk"
import { deployment } from "@/lib/integrations/deployment"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { people, segments, sessions, indexes, type Recording } from "@/features/campaigns/models/recordings"
import { campaignRoom } from "@/features/livekit/server/tokens"
import { admissions } from "@/features/livekit/server/recovery"
import { admissionKey } from "@/features/campaigns/server/call/access"
import { nanosToMs, reconcile } from "@/features/campaigns/server/recordings/reconciliation"

const m = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn(), peers: vi.fn(), list: vi.fn(), authorized: vi.fn() }))
vi.mock("@/features/livekit/server/config", () => ({
    config: async () => ({ sdk, prefix: "test:", rooms: { listRooms: async ([name]: string[]) => [{ name }], listParticipants: m.peers } }),
}))
vi.mock("@/features/livekit/server/egress", () => ({
    client: () => ({ startTrackEgress: m.start, stopEgress: m.stop, listEgress: m.list }),
    outputFor: (_: unknown, v: unknown, path: string) => path,
}))
vi.mock("@/features/livekit/server/recovery", async (original) => ({
    ...(await original<typeof import("@/features/livekit/server/recovery")>()),
    authorized: m.authorized,
}))
vi.mock("@/lib/integrations/config", () => ({ getIntegration: async () => ({ values: {} }) }))
vi.mock("@/lib/storage/s3", () => ({ storageTarget: () => "s" }))
vi.mock("@/features/campaigns/server/dto", () => ({ userLabels: async () => new Map() }))
let repl: MongoMemoryReplSet, r: Recording, room: string
const mic = (sid: string, muted = false) => ({ type: sdk.TrackType.AUDIO, source: sdk.TrackSource.MICROPHONE, sid, muted })
const owner = { identity: "a", tracks: [mic("master")] },
    peer = { identity: "b", tracks: [mic("player")] }
async function admit(version: number) {
    room = campaignRoom("test:", r.campaignId, version)
    for (const member of await MemberModel.find({ campaignId: r.campaignId })) {
        await admissions().insertOne({
            _id: admissionKey(room, "test:", r.campaignId, String(member._id)),
            instance: r.instance,
            campaign: r.campaignId,
            user: member.userId,
            identity: member.userId,
            closing: false,
            version,
            expires: Date.now() + 300000,
            sessionVersion: 0,
            revision: "version",
            viewAs: "",
            nonce: randomUUID(),
        })
    }
}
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
    const campaignId = String((await CampaignModel.create({ name: "Teste", ownerId: "a" }))._id),
        startedAt = Date.now() - 10000
    for (const userId of ["a", "b"])
        await MemberModel.create({ campaignId, userId, role: userId === "a" ? "owner" : "player", primaryColor: "#abcdef" })
    r = {
        _id: randomUUID(),
        campaignId,
        instance: deployment("livekit").instance,
        createdBy: "a",
        status: "recording",
        visibility: "owner",
        revision: 1,
        startedAt,
        endedAt: 0,
        intervals: [{ start: startedAt }],
        duration: 0,
        open: true,
        claim: "worker",
        until: Date.now() + 120000,
        next: 0,
        days: 30,
        expiresAt: 0,
        storage: "s",
        warning: false,
        waiting: true,
        count: 0,
        audioStatus: "pending",
    }
    await sessions().insertOne(r)
    await admit(1)
    m.authorized.mockResolvedValue(true)
    m.peers.mockResolvedValue([peer])
    m.start.mockImplementation(async () => ({ egressId: randomUUID() }))
    m.list.mockImplementation(async ({ roomName }: { roomName: string }) =>
        (await segments().find({ room: roomName, state: "live" }).toArray()).map((s) => ({
            roomName,
            egressId: s.egress,
            status: sdk.EgressStatus.EGRESS_ACTIVE,
        })),
    )
})
it("associa a entrada sem microfone, mantém o SID durante silêncio e segue uma nova publicação", async () => {
    m.peers.mockResolvedValueOnce([{ identity: "b", tracks: [] }])
    await reconcile(r)
    expect(await people().countDocuments({ session: r._id })).toBe(1)
    expect(m.start).not.toHaveBeenCalled()
    await reconcile(r)
    const old = await segments().findOne({ session: r._id })
    expect(old!.requested).toBeGreaterThan(r.startedAt)
    m.peers.mockResolvedValueOnce([{ identity: "b", tracks: [mic("player", true)] }])
    await reconcile(r)
    expect(m.start).toHaveBeenCalledOnce()
    expect(m.stop).not.toHaveBeenCalled()
    m.peers.mockResolvedValueOnce([{ identity: "b", tracks: [mic("replacement")] }])
    await reconcile(r)
    expect(m.start).toHaveBeenCalledTimes(2)
    expect(m.stop).toHaveBeenCalledWith(old!.egress)
})
it("sair o mestre, esvaziar a sala e voltar preserva a sessão e o participante", async () => {
    m.peers.mockResolvedValueOnce([owner, peer])
    await reconcile(r)
    await reconcile(r)
    const master = await segments().findOne({ session: r._id, identity: "a" })
    expect(m.stop).toHaveBeenCalledOnce()
    expect(m.stop).toHaveBeenCalledWith(master!.egress)
    m.peers.mockResolvedValueOnce([])
    await reconcile(r)
    await reconcile(r)
    expect((await people().findOne({ session: r._id, user: "b" }))?.periods).toHaveLength(2)
    expect((await sessions().findOne({ _id: r._id }))?.open).toBe(true)
})
it("não inicia Egress com admissão revogada ou sessão pausada", async () => {
    m.authorized.mockResolvedValueOnce(false)
    await reconcile(r)
    r.status = "paused"
    r.intervals[0].end = Date.now()
    await reconcile(r)
    expect(m.start).not.toHaveBeenCalled()
})
it("recupera resposta perdida pela sala, publicação e destino sem duplicar", async () => {
    m.start.mockRejectedValueOnce(Error("timeout"))
    await reconcile(r)
    const filepath = m.start.mock.calls[0][1]
    m.list.mockResolvedValueOnce([
        {
            roomName: room,
            egressId: "recovered",
            status: sdk.EgressStatus.EGRESS_ACTIVE,
            request: { case: "track", value: { trackId: "player", output: { case: "file", value: { filepath } } } },
        },
    ])
    await reconcile(r)
    expect(m.start).toHaveBeenCalledOnce()
    expect((await segments().findOne({ session: r._id }))?.egress).toBe("recovered")
})
it("interrompe o Egress tardio se a pausa ocorrer durante a chamada externa", async () => {
    m.start.mockImplementationOnce(async () => {
        await sessions().updateOne({ _id: r._id }, { $set: { status: "pausing", "intervals.0.end": Date.now() }, $inc: { revision: 1 } })
        return { egressId: "late" }
    })
    await reconcile(r)
    expect(m.stop).toHaveBeenCalledWith("late")
})
it("encerra a sala anterior quando a versão muda e acompanha a nova admissão", async () => {
    await reconcile(r)
    const old = await segments().findOne({ session: r._id })
    await CampaignModel.updateOne({ _id: r.campaignId }, { $inc: { accessVersion: 1 } })
    await admit(2)
    await reconcile(r)
    expect(m.stop).toHaveBeenCalledWith(old!.egress)
    expect(m.start.mock.calls[1][0]).toBe(room)
})

it("converte nanossegundos do Egress em ms sem perder precisão perto de 1e18", () => {
    // Em Number, cerca de 1 em 8 instantes exatos saía 1 ms deslocado (teste instável do ciclo de vida).
    const base = 1797807334363
    for (let ms = base; ms < base + 2000; ms++) {
        const exact = BigInt(ms) * BigInt(1000000)
        expect(nanosToMs(exact, true)).toBe(ms)
        expect(nanosToMs(exact, false)).toBe(ms)
        expect(nanosToMs(exact + BigInt(1), true)).toBe(ms + 1)
        expect(nanosToMs(exact + BigInt(999999), false)).toBe(ms)
    }
    expect(nanosToMs(BigInt(0), true)).toBe(0)
    expect(nanosToMs(undefined, false)).toBe(0)
})
