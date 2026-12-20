import { beforeEach, it, expect, vi } from "vitest"
import * as sdk from "livekit-server-sdk"
import { capture, cleanup, recoverRuns, testRoom, type Run } from "@/features/livekit/server/egress"
import type { Config } from "@/features/livekit/server/config"
import { diagnostic } from "@/features/livekit/server/diagnostics"
const mock = vi.hoisted(() => ({
    findOne: vi.fn(),
    deleteOne: vi.fn(),
    findOneAndUpdate: vi.fn(),
    updateOne: vi.fn(),
    startTrackEgress: vi.fn(),
    stopEgress: vi.fn(),
    listEgress: vi.fn(),
    deleteFile: vi.fn(),
    headFile: vi.fn(),
    getFileObject: vi.fn(),
    listParticipants: vi.fn(),
    listRooms: vi.fn(),
    requireAccess: vi.fn(),
}))
vi.mock("node:timers/promises", () => ({ setTimeout: async () => {} }))
vi.mock("mongoose", () => ({ default: { connection: { collection: () => mock } } }))
vi.mock("@/features/livekit/server/config", () => ({ config: async () => c }))
vi.mock("@/features/perfix/server/access", () => mock)
vi.mock("@/lib/db", () => ({ recordAudit: vi.fn() }))
vi.mock("@/features/livekit/server/rotation", () => ({ withGate: (_: boolean, action: () => Promise<unknown>) => action() }))
vi.mock("@/lib/integrations/config", () => ({
    getIntegration: async () => ({
        version: "v",
        values: { endpoint: "http://minio:9000", accessKey: "secret", secretKey: "secret", bucket: "bucket" },
    }),
}))
vi.mock("@/lib/storage/s3", () => mock)
const c = {
    sdk: {
        ...sdk,
        EgressClient: class {
            constructor() {
                return mock
            }
        },
    },
    instance: "preview",
    prefix: "preview:",
    origin: "https://preview.test",
    rooms: mock,
} as unknown as Config
let run: Run
const bytes = Buffer.from("OggS OpusHead")
beforeEach(() => {
    vi.resetAllMocks()
    run = { _id: "preview", id: crypto.randomUUID(), owner: "admin", deadline: Date.now() + 10000, capturing: true }
    mock.listRooms.mockResolvedValue([])
    mock.updateOne.mockResolvedValue({ matchedCount: 1 })
    mock.listParticipants.mockResolvedValue(
        ["tone440", "tone880"].map((identity) => ({
            identity,
            tracks: [
                { type: sdk.TrackType.VIDEO, sid: "video" },
                { sid: identity, source: sdk.TrackSource.MICROPHONE, type: sdk.TrackType.AUDIO },
            ],
        })),
    )
    const rows = ["a", "b"].map((egressId) => ({ roomName: testRoom(c, run), egressId, status: sdk.EgressStatus.EGRESS_ACTIVE }))
    mock.startTrackEgress.mockResolvedValueOnce(rows[0]).mockResolvedValueOnce(rows[1])
    mock.listEgress
        .mockResolvedValueOnce(rows)
        .mockResolvedValueOnce(rows)
        .mockResolvedValueOnce([])
        .mockResolvedValue(rows.map((e) => ({ ...e, status: sdk.EgressStatus.EGRESS_COMPLETE })))
    mock.headFile.mockResolvedValue({ contentLength: bytes.length })
    mock.getFileObject.mockResolvedValue({ body: bytes })
})
it("captura somente áudio em dois destinos privados e encerra ambos", async () => {
    expect(await capture(c, run)).toHaveLength(2)
    const paths = mock.startTrackEgress.mock.calls.map(([, out]) => out.filepath)
    expect(new Set(paths).size).toBe(2)
    expect(paths[0]).toMatch(/^campaigns\/diagnostics\/livekit\/preview\/.+\/tone440.ogg$/)
    expect(mock.stopEgress).toHaveBeenCalledTimes(2)
})
it("encerra a primeira faixa se o segundo início falha", async () => {
    const active = { roomName: testRoom(c, run), egressId: "one" }
    mock.startTrackEgress.mockReset().mockResolvedValueOnce(active).mockRejectedValueOnce(Error("offline"))
    mock.listEgress.mockReset().mockResolvedValueOnce([active]).mockResolvedValue([])
    await expect(capture(c, run)).rejects.toThrow()
    expect(mock.stopEgress).toHaveBeenCalledWith("one")
})
it("preserva pendência até remover objetos, mesmo após reinício", async () => {
    run.storage = "v"
    mock.findOne.mockResolvedValue(run)
    mock.listEgress.mockReset().mockResolvedValue([])
    mock.deleteFile.mockRejectedValueOnce(Error("offline"))
    await expect(recoverRuns()).rejects.toThrow()
    expect(mock.deleteOne).not.toHaveBeenCalled()
    await recoverRuns()
    expect(mock.deleteOne).toHaveBeenCalledWith({ _id: run._id, id: run.id })
    expect(mock.deleteFile).toHaveBeenCalledTimes(4)
    await expect(cleanup(c, { ...run, id: "campaign:123" })).rejects.toThrow()
})
it("recusa arquivo vazio e captura sem autorização ou com sala arbitrária", async () => {
    mock.headFile.mockResolvedValue({ contentLength: 0 })
    await expect(capture(c, run)).rejects.toThrow("Objeto inválido")
    const send = (data: unknown) =>
        diagnostic(new Request("https://preview.test", { method: "POST", headers: { origin: c.origin }, body: JSON.stringify(data) }))
    expect((await send({ action: "capture", id: run.id, room: "campaign:x" })).status).toBe(400)
    mock.requireAccess.mockRejectedValue(Error("secret"))
    expect((await send({ action: "capture", id: run.id })).status).toBe(403)
    mock.requireAccess.mockResolvedValue({ userId: "a", realUserId: "a" })
    mock.findOneAndUpdate.mockResolvedValue(null)
    expect((await send({ action: "capture", id: run.id })).status).toBe(409)
})
