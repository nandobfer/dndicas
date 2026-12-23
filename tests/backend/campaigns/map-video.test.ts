import { readFileSync, writeFileSync } from "node:fs"
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import sharp from "sharp"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { MapAssets, Maps } from "@/features/campaigns/models/maps"
import { MapPlaybacks } from "@/features/campaigns/models/map-playback"
import { VIDEO_LIMITS } from "@/features/campaigns/maps/schema"
import { playbackListeners, type PlaybackNotice } from "@/features/campaigns/server/map-playback"
import { ensureCampaignIndexes } from "@/lib/db/migrations/ensure-campaign-indexes"
import { GET as maps } from "@/app/api/campaigns/[id]/maps/[[...path]]/route"
import { GET as playback } from "@/app/api/campaigns/[id]/table/playback/route"
import { GET as image } from "@/app/api/campaigns/[id]/table/image/[version]/route"
import { GET as video } from "@/app/api/campaigns/[id]/table/video/[version]/route"
import { isPrivateUploadKey } from "@/lib/storage/public-proxy"

const m = vi.hoisted(() => ({
    user: "gm",
    real: undefined as string | undefined,
    publish: vi.fn(),
    sign: vi.fn(),
    remove: vi.fn(),
    failUpload: 0,
    tool: true,
    commands: [] as string[][],
    source: {} as object,
    result: {} as object,
}))
const files = new Map<string, Buffer>()
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn() }))
vi.mock("@/features/auth/server/actor", () => ({
    requirePermissionActor: async () => ({ id: m.user, realUserId: m.real ?? m.user, permissions: ["*"] }),
}))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({
    ...(await original<object>()),
    authorizedUsers: async () => ["gm", "p1"],
    floorUsers: async () => ["gm", "p1"],
}))
vi.mock("@/lib/storage/s3", () => ({
    getUploadUrl: m.sign,
    headFile: async (key: string) => ({ contentLength: files.get(key)?.length }),
    getFileObject: async (key: string) => {
        const body = files.get(key)
        if (!body) throw Error("NoSuchKey")
        return { body: new Response(new Uint8Array(body)).body, contentLength: body.length }
    },
    uploadPath: async (key: string, file: string) => {
        if (m.failUpload-- > 0) throw Error("segredo")
        files.set(key, readFileSync(file))
    },
    uploadFile: async (key: string, body: Buffer) => void files.set(key, body),
    deleteFile: m.remove,
    storageErrorInfo: () => ({ kind: "not_found" }),
}))
let still: Buffer
vi.mock("node:child_process", async (original) => ({
    ...(await original<object>()),
    execFile: (command: string, args: string[], _: object, done: (error: unknown, out?: object) => void) => {
        m.commands.push([command, ...args])
        if (!m.tool) return done(Object.assign(Error(), { code: "ENOENT" }))
        const target = args.at(-1)!
        if (command === "ffprobe") return done(null, { stdout: JSON.stringify(target.endsWith("/mapa") ? m.result : m.source) })
        writeFileSync(target, target.endsWith(".png") ? still : "sem audio")
        done(null, { stdout: "" })
    },
}))

const stream = { codec_type: "video", codec_name: "h264", width: 640, height: 480, avg_frame_rate: "30/1", pix_fmt: "yuv420p" }
const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom com trilha de audio")])
let db: MongoMemoryReplSet, id: string
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await ensureCampaignIndexes()
    still = await sharp({ create: { width: 640, height: 480, channels: 3, background: "teal" } }).png().toBuffer()
}, 180_000)
afterAll(async () => {
    await mongoose.disconnect()
    await db.stop()
}, 30_000)
beforeEach(async () => {
    vi.clearAllMocks()
    files.clear()
    playbackListeners.clear()
    Object.assign(m, { user: "gm", real: undefined, tool: true, failUpload: 0, commands: [] })
    m.source = { streams: [stream, { codec_type: "audio", codec_name: "aac" }], format: { duration: "12" } }
    m.result = { streams: [stream], format: { duration: "12.000" } }
    m.sign.mockImplementation(async (key: string) => `https://storage.test/${key}`)
    m.remove.mockImplementation(async (key: string) => void files.delete(key))
    id = String((await CampaignModel.create({ name: "Mesa", ownerId: "gm" }))._id)
    await MemberModel.create(
        (["gm", "p1"] as const).map((userId) => ({
            userId,
            campaignId: id,
            role: userId === "gm" ? ("owner" as const) : ("player" as const),
            primaryColor: "#ffffff",
        })),
    )
})
const json = async (res: Response) => ({ status: res.status, ...(await res.json()) })
function call(path: string, { body, headers }: { body?: unknown; headers?: Record<string, string> } = {}) {
    const req = new NextRequest(`http://test/api/campaigns/${id}/maps/${path}`, { method: "POST", headers, body: JSON.stringify(body ?? {}) })
    return maps(req, { params: Promise.resolve({ id, path: path ? path.split("/") : [] }) })
}
async function reserve(body: Buffer = mp4, size = body.length, type = "video/mp4") {
    const { data } = await json(await call("videos", { body: { size, type } }))
    files.set(data.url.replace("https://storage.test/", ""), body)
    return data.id as string
}
const confirm = (reservation: string, operation: string = crypto.randomUUID(), poster = "2500") =>
    call("", { headers: { "X-Operation": operation, "X-Map-Name": "Mar", "X-Map-Video": reservation, "X-Map-Poster": poster } })

it("confere o vídeo, remove o áudio sem recodificar e guarda a imagem estática no instante escolhido", async () => {
    const operation = crypto.randomUUID(),
        reservation = await reserve(),
        created = await json(await confirm(reservation, operation))
    expect(created).toMatchObject({ status: 201, data: { width: 640, height: 480, video: { type: "video/mp4", durationMs: 12000 } } })
    const [copy, frame] = m.commands.filter(([command]) => command === "ffmpeg")
    expect(copy.join(" ")).toMatch(/-an .*-c copy/)
    expect(frame[frame.indexOf("-ss") + 1]).toBe("2.500")
    const asset = (await MapAssets.findById(reservation))!
    expect(asset.state).toBe("ready")
    expect(files.get(asset.video!.key)?.toString()).toBe("sem audio")
    // O envio original, com áudio, não fica guardado.
    expect(files.has(asset.video!.upload)).toBe(false)
    expect((await sharp(files.get(asset.storageKey)!).metadata()).format).toBe("webp")
    expect([asset.video!.key, asset.video!.upload].every(isPrivateUploadKey)).toBe(true)
    expect(JSON.stringify(created)).not.toContain(asset.video!.key)
    // Resposta perdida: o mesmo pedido devolve o mesmo mapa.
    expect(await json(await confirm(reservation, operation))).toMatchObject({ status: 200, data: { id: created.data.id } })
    expect(await Maps.countDocuments({ campaignId: id })).toBe(1)
})
it.each([
    ["formato falso", () => reserve(Buffer.from("isto não é um vídeo de verdade")), 415],
    ["codec sem suporte", () => ((m.source = { streams: [{ ...stream, codec_name: "hevc" }] }), reserve()), 415],
    ["resolução", () => ((m.source = { streams: [{ ...stream, width: 5000 }] }), reserve()), 413],
    ["quadros por segundo", () => ((m.source = { streams: [{ ...stream, avg_frame_rate: "120/1" }] }), reserve()), 413],
    ["duração", () => ((m.result = { streams: [stream], format: { duration: "301" } }), reserve()), 413],
    ["envio interrompido", () => reserve(mp4, mp4.length + 10), 400],
])("recusa e apaga: %s", async (_, prepare, status) => {
    const reservation = await prepare()
    expect((await confirm(reservation)).status).toBe(status)
    expect([...files.keys()]).toEqual([])
    expect(await Maps.countDocuments({ campaignId: id })).toBe(0)
    expect((await confirm(reservation)).status).toBe(404)
})
it("limita o tamanho na reserva e só o mestre reserva", async () => {
    expect((await call("videos", { body: { size: VIDEO_LIMITS.bytes + 1, type: "video/mp4" } })).status).toBe(413)
    m.user = "p1"
    expect((await call("videos", { body: { size: 10, type: "video/mp4" } })).status).toBe(403)
    expect(m.sign).not.toHaveBeenCalled()
})
it("falha do armazenamento ou do ffmpeg preserva o envio para tentar de novo", async () => {
    const reservation = await reserve()
    m.tool = false
    expect((await confirm(reservation)).status).toBe(503)
    m.tool = true
    m.failUpload = 1
    const refused = await confirm(reservation)
    expect(refused.status).toBe(502)
    expect(await refused.text()).not.toContain("segredo")
    expect((await confirm(reservation)).status).toBe(201)
})
it("dois pedidos não tratam o mesmo envio", async () => {
    const reservation = await reserve(),
        statuses = (await Promise.all([confirm(reservation), confirm(reservation)])).map((r) => r.status)
    expect(statuses.filter((s) => s === 201)).toHaveLength(1)
    expect(await Maps.countDocuments({ campaignId: id })).toBe(1)
})

const sceneId = "a".repeat(24)
async function publish() {
    const { data } = await json(await confirm(await reserve()))
    await CampaignModel.updateOne(
        { _id: id },
        {
            table: {
                version: 1,
                publishedAt: new Date(Date.now() - 5000),
                activeScene: { sceneId, sceneRevision: 1, imageRevision: 1, name: "Mar", grid: data.grid, mapId: data.id, mapVersionId: data.versionId },
            },
        },
    )
    return data
}
const read = async (scene = sceneId) =>
    json(await playback(new NextRequest(`http://test/?scene=${scene}`), { params: Promise.resolve({ id }) }))
const command = async (cmd: object, revision: number, operation: string = crypto.randomUUID(), scene = sceneId) =>
    json(
        await playback(
            new NextRequest("http://test/", { method: "POST", body: JSON.stringify({ operation, sceneId: scene, revision, cmd }) }),
            { params: Promise.resolve({ id }) },
        ),
    )
it("publicado, toca em repetição sem gravar; comandos têm revisão própria e não tocam na revisão da mesa", async () => {
    await publish()
    const before = (await CampaignModel.findById(id))!.revision,
        heard: PlaybackNotice[] = []
    playbackListeners.add((notice) => void heard.push(notice))
    expect((await read()).data).toMatchObject({ status: "tocando", loop: true, revision: 0, durationMs: 12000 })
    expect(await MapPlaybacks.countDocuments({ campaignId: id })).toBe(0)
    const operation = crypto.randomUUID(),
        paused = await command({ action: "pause" }, 0, operation)
    expect(paused.data.state).toMatchObject({ status: "pausado", revision: 1 })
    expect(paused.data.state.positionMs).toBeGreaterThanOrEqual(5000)
    expect((await command({ action: "pause" }, 0, operation)).data.state.revision).toBe(1)
    expect(await command({ action: "play" }, 0)).toMatchObject({ status: 409, code: "PLAYBACK_STALE", details: { state: { revision: 1 } } })
    expect(heard).toHaveLength(1)
    await vi.waitFor(() =>
        expect(m.publish).toHaveBeenCalledWith(["private-campaigns-u-gm", "private-campaigns-u-p1"], "campaigns.playback.changed", {
            campaignId: id,
            sceneId,
            revision: 1,
        }),
    )
    expect((await CampaignModel.findById(id))!.revision).toBe(before)
})
it("jogador lê o estado e o arquivo inteiro, mas não comanda; outra cena e outra versão não existem para ele", async () => {
    await publish()
    m.user = "p1"
    expect((await read()).data.status).toBe("tocando")
    expect((await command({ action: "pause" }, 0)).status).toBe(403)
    expect(await read("b".repeat(24))).toMatchObject({ status: 409, code: "FLOOR_CHANGED" })
    const get = (route: typeof video, version = "1") => route(new NextRequest("http://test/"), { params: Promise.resolve({ id, version }) }),
        file = await get(video)
    expect([file.status, file.headers.get("Content-Type"), await file.text()]).toEqual([200, "video/mp4", "sem audio"])
    const poster = await get(image)
    expect(poster.headers.get("Content-Type")).toBe("image/webp")
    expect(poster.headers.get("ETag")).not.toBe(file.headers.get("ETag"))
    expect((await get(video, "2")).status).not.toBe(200)
    await MemberModel.updateOne({ campaignId: id, userId: "p1" }, { status: "removed" })
    expect((await get(video)).status).toBe(404)
})
it("trocar o arquivo recomeça a reprodução sem voltar a revisão", async () => {
    await publish()
    await command({ action: "pause" }, 0)
    const { data } = await json(await confirm(await reserve()))
    await CampaignModel.updateOne({ _id: id }, { "table.activeScene.mapId": data.id, "table.activeScene.mapVersionId": data.versionId })
    expect((await read()).data).toMatchObject({ status: "tocando", revision: 1, mapVersionId: data.versionId })
})
