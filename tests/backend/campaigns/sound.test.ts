import { randomUUID } from "node:crypto"
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { SoundStates, SoundTracks } from "@/features/campaigns/models/sound"
import { ensureCampaignIndexes } from "@/lib/db/migrations/ensure-campaign-indexes"
import { soundRoute } from "@/features/campaigns/server/sound/route"
import { cleanTracks } from "@/features/campaigns/server/sound/tracks"
import { EFFECT_ACCESS } from "@/features/campaigns/server/sound/state"
import { soundListeners, type SoundNotice } from "@/features/campaigns/server/sound/realtime"
import { CAMPAIGN_QUOTA, soundLibrary, type SoundCommand } from "@/features/campaigns/sound/schema"
import { isPrivateUploadKey } from "@/lib/storage/public-proxy"
import { recordAudit } from "@/lib/db"

const m = vi.hoisted(() => ({
    user: "gm",
    real: undefined as string | undefined,
    publish: vi.fn(),
    read: vi.fn(),
    upload: vi.fn(),
    remove: vi.fn(),
    probe: { streams: [{ codec_type: "audio", codec_name: "mp3" }], format: { duration: "12.5" } } as object | null,
    missingProbe: false,
}))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn() }))
vi.mock("@/features/auth/server/actor", () => ({
    requirePermissionActor: async (key: string) => {
        expect(key).toBe("campaigns.play")
        return { id: m.user, realUserId: m.real ?? m.user, permissions: ["*"] }
    },
}))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/lib/storage/s3", () => ({
    getFileObject: m.read,
    uploadFile: m.upload,
    deleteFile: m.remove,
    storageErrorInfo: () => ({ kind: "not_found" }),
}))
vi.mock("node:child_process", async (original) => ({
    ...(await original<object>()),
    execFile: (_file: string, _args: string[], _options: object, done: (error: unknown, out?: object) => void) => {
        if (m.missingProbe) return done(Object.assign(new Error("ENOENT"), { code: "ENOENT" }))
        if (m.probe) done(null, { stdout: JSON.stringify(m.probe) })
        else done(Object.assign(new Error("inválido"), { code: 1 }))
    },
}))

const factory = (canal: "musica" | "ambiente") => soundLibrary.filter((t) => t.canal === canal)
const [music, otherMusic] = factory("musica"),
    [ambience] = factory("ambiente")
const mp3 = Buffer.from("ID3 arquivo de teste")
let db: MongoMemoryReplSet, id: string, other: string
const files = new Map<string, Buffer>()

beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await ensureCampaignIndexes()
}, 180_000)
afterAll(async () => {
    await mongoose.disconnect()
    await db.stop()
})
beforeEach(async () => {
    vi.clearAllMocks()
    soundListeners.clear()
    Object.assign(m, { user: "gm", real: undefined, missingProbe: false, probe: { streams: [{ codec_type: "audio", codec_name: "mp3" }], format: { duration: "12.5" } } })
    files.clear()
    m.upload.mockImplementation(async (key: string, body: Buffer) => void files.set(key, body))
    m.remove.mockImplementation(async (key: string) => void files.delete(key))
    m.read.mockImplementation(async (key: string) => {
        const body = files.get(key)
        if (!body) throw new Error("NoSuchKey")
        return { body: new Response(new Uint8Array(body)).body, contentLength: body.length }
    })
    for (const model of [CampaignModel, MemberModel, SoundStates, SoundTracks]) await (model as typeof SoundStates).deleteMany({})
    const create = async (name: string) => {
        const campaign = await CampaignModel.create({ name, ownerId: "gm" })
        await MemberModel.create([
            { campaignId: String(campaign._id), userId: "gm", role: "owner", primaryColor: "#ffffff" },
            { campaignId: String(campaign._id), userId: "p1", role: "player", primaryColor: "#ff0000" },
        ])
        return String(campaign._id)
    }
    id = await create("Mesa")
    other = await create("Outra")
    for (const track of [music, ambience]) files.set(`sound-library/v1/${track.sha256}.mp3`, Buffer.from(track.id))
})

type Body = { success: boolean; data?: never; error?: string; code?: string; details?: { state: { channels: Record<string, { revision: number }> } } }
async function call(method: string, path = "", { body, headers, campaign = id }: { body?: unknown; headers?: Record<string, string>; campaign?: string } = {}) {
    const url = new URL(`http://test/api/campaigns/${campaign}/sound${path}`)
    const raw = body instanceof Buffer ? new Uint8Array(body) : body === undefined ? undefined : JSON.stringify(body)
    const req = new NextRequest(url, { method, headers, body: raw })
    const segments = url.pathname.split("/sound")[1]!.split("/").filter(Boolean)
    return soundRoute(req, { params: Promise.resolve({ id: campaign, path: segments }) } as never)
}
const json = async (res: Response) => ({ status: res.status, ...((await res.json()) as Body) }) as { status: number; data: any; error?: string; code?: string; details?: Body["details"] } // eslint-disable-line @typescript-eslint/no-explicit-any
const command = async (cmd: SoundCommand, revision?: number, operation: string = randomUUID()) =>
    json(await call("POST", "/commands", { body: { operation, cmd, ...(revision === undefined ? {} : { revision }) } }))
const upload = async (kind = "musica", title = "Tema do vilão", body = mp3, operation: string = randomUUID()) =>
    json(await call("POST", `/tracks?title=${encodeURIComponent(title)}&kind=${kind}`, { body, headers: { "X-Operation": operation } }))

it("campanha nova começa em silêncio, sem gravar, e aceita o primeiro comando", async () => {
    const { data } = await json(await call("GET"))
    expect(data.channels.musica).toMatchObject({ trackId: null, status: "parado", revision: 0 })
    expect(await SoundStates.countDocuments()).toBe(0)
    const played = await command({ action: "play", channel: "musica", trackId: music.id }, 0)
    expect(played.status).toBe(200)
    expect(played.data.state.channels.musica).toMatchObject({ trackId: music.id, title: music.titulo, status: "tocando", revision: 1, durationMs: music.duracaoMs })
})
it("retoma a seleção antiga com a nova duração e preserva a pausa e os ajustes da mesa", async () => {
    const trackId = "dnd-01-musica-bosque-de-vidro"
    const replacement = soundLibrary.find((t) => t.id === trackId)!
    await command({ action: "play", channel: "musica", trackId }, 0)
    const old = { trackId, durationMs: 192000, status: "pausado", positionMs: 5100, startedAt: null, loop: true, volume: 35, revision: 2 }
    await SoundStates.updateOne({ campaignId: id }, { $set: { "channels.musica": old } })
    const { data } = await json(await call("GET"))
    expect(data.channels.musica).toMatchObject({
        ...old, title: "O Bosque dos Eternos", durationMs: replacement.duracaoMs, version: replacement.sha256.slice(0, 12),
    })
    expect((await SoundStates.findOne({ campaignId: id }).lean())!.channels!.musica!.durationMs).toBe(old.durationMs)
    const resumed = await command({ action: "resume", channel: "musica" }, 2)
    expect(resumed.data.state.channels.musica).toMatchObject({ status: "tocando", durationMs: replacement.duracaoMs, positionMs: 5100 })
    await SoundStates.updateOne({ campaignId: id }, {
        $set: { "channels.musica": { ...old, status: "tocando", loop: false, startedAt: Date.now() - 200000 } },
    })
    expect((await json(await call("GET"))).data.channels.musica.status).toBe("parado")
})
it("os canais são independentes e campaign.revision não muda", async () => {
    const before = await CampaignModel.findById(id).lean()
    await command({ action: "play", channel: "musica", trackId: music.id }, 0)
    const saved = (await SoundStates.findOne({ campaignId: id }).lean())!.channels!.musica
    await command({ action: "play", channel: "ambiente", trackId: ambience.id }, 0)
    await command({ action: "volume", channel: "ambiente", volume: 0 }, 1)
    await command({ action: "stop", channel: "ambiente" }, 2)
    const after = (await SoundStates.findOne({ campaignId: id }).lean())!.channels!
    expect(after.musica).toEqual(saved)
    expect(after.ambiente).toMatchObject({ trackId: ambience.id, status: "parado", volume: 0, revision: 3 })
    const swapped = await command({ action: "play", channel: "ambiente", trackId: factory("ambiente")[1]!.id }, 3)
    expect(swapped.data.state.channels.ambiente).toMatchObject({ volume: 0, status: "tocando" })
    expect((await CampaignModel.findById(id).lean())!.revision).toBe(before!.revision)
})
it("UUID repetido devolve o resultado sem reaplicar; revisão antiga é recusada com o estado atual", async () => {
    const operation = randomUUID()
    const cmd = { action: "play", channel: "musica", trackId: music.id } as const
    const [first, second] = await Promise.all([command(cmd, 0, operation), command(cmd, 0, operation)])
    expect([first.status, second.status]).toEqual([200, 200])
    expect([first.data.repeated, second.data.repeated].filter(Boolean)).toHaveLength(1)
    expect((await SoundStates.findOne({ campaignId: id }))!.channels!.musica!.revision).toBe(1)
    const stale = await command({ action: "stop", channel: "musica" }, 0)
    expect(stale).toMatchObject({ status: 409, code: "SOUND_STALE" })
    expect(stale.details!.state.channels.musica.revision).toBe(1)
    expect(await command({ action: "stop", channel: "musica" }, 1, operation)).toMatchObject({ status: 409, code: "SOUND_OPERATION" })
})
it("jogador, simulação, faixa errada e volume inválido são recusados", async () => {
    const play = { action: "play", channel: "musica", trackId: music.id } as const
    m.user = "p1"
    expect((await command(play, 0)).status).toBeGreaterThanOrEqual(403)
    expect((await json(await call("GET", "/tracks"))).status).toBe(403)
    expect((await upload()).status).toBe(403)
    m.user = "estranho"
    expect((await json(await call("GET"))).status).toBe(404)
    Object.assign(m, { user: "gm", real: "admin" })
    expect((await json(await call("GET"))).status).toBe(200)
    expect((await command(play, 0)).status).toBe(403)
    expect((await upload()).status).toBe(403)
    m.real = undefined
    expect((await command({ action: "play", channel: "musica", trackId: ambience.id }, 0)).code).toBe("SOUND_TRACK")
    expect((await command({ action: "volume", channel: "musica", volume: 101 }, 0)).status).toBe(400)
    expect(await SoundStates.countDocuments({ "channels.musica.trackId": { $ne: null } })).toBe(0)
})
it("biblioteca é isolada por campanha e o jogador só baixa o que está tocando, sem ver o nome", async () => {
    const track = (await upload()).data
    expect(track).toMatchObject({ title: "Tema do vilão", kind: "musica", durationMs: 12_500, size: mp3.length })
    expect((await json(await call("GET", "/tracks", { campaign: other }))).data.items).toEqual([])
    expect((await json(await call("POST", "/commands", { campaign: other, body: { operation: randomUUID(), revision: 0, cmd: { action: "play", channel: "musica", trackId: track.id } } }))).code).toBe("SOUND_TRACK")
    expect((await call("GET", `/files/${track.id}`, { campaign: other })).status).toBe(404)
    m.user = "p1"
    expect((await call("GET", `/files/${track.id}`)).status).toBe(404)
    m.user = "gm"
    expect((await call("GET", `/files/${track.id}`)).status).toBe(200)
    expect((await command({ action: "play", channel: "musica", trackId: track.id }, 0)).data.state.channels.musica.title).toBe("Tema do vilão")
    m.user = "p1"
    const view = (await json(await call("GET"))).data
    expect(view.channels.musica.trackId).toBe(track.id)
    expect(JSON.stringify(view)).not.toContain("vilão")
    const file = await call("GET", `/files/${track.id}`)
    expect(file.headers.get("Cache-Control")).toBe("private, no-store")
    expect(Buffer.from(await file.arrayBuffer())).toEqual(mp3)
    await MemberModel.deleteOne({ campaignId: id, userId: "p1" })
    expect((await call("GET", `/files/${track.id}`)).status).toBe(404)
})
it("o acervo é o mesmo objeto para todas as campanhas, com cache privado, e nunca sai pelo proxy público", async () => {
    m.user = "p1"
    for (const campaign of [id, other]) {
        const file = await call("GET", `/files/${music.id}`, { campaign })
        expect(file.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable")
        expect(await file.text()).toBe(music.id)
    }
    expect(new Set(m.read.mock.calls.map(([key]) => key)).size).toBe(1)
    expect(isPrivateUploadKey(m.read.mock.calls[0]![0])).toBe(true)
    const absent = await json(await call("GET", `/files/${otherMusic.id}`))
    expect(absent).toMatchObject({ status: 404, code: "SOUND_FILE" })
    expect(absent.error).not.toContain("NoSuchKey")
})
it("acesso perdido durante a abertura do arquivo não entrega o conteúdo", async () => {
    m.user = "p1"
    m.read.mockImplementationOnce(async () => {
        await MemberModel.deleteOne({ campaignId: id, userId: "p1" })
        return { body: new Response("segredo").body, contentLength: 7 }
    })
    expect((await call("GET", `/files/${music.id}`)).status).toBe(404)
})
it("efeito sai uma vez, não entra no estado e o acesso do jogador expira", async () => {
    const track = (await upload("efeito", "Rugido")).data
    const notices: SoundNotice[] = []
    soundListeners.add((notice) => {
        notices.push(notice)
    })
    const operation = randomUUID()
    const cmd = { action: "effect", trackId: track.id } as const
    expect((await command(cmd, undefined, operation)).data.effect).toMatchObject({ id: operation, trackId: track.id })
    expect((await command(cmd, undefined, operation)).data).toMatchObject({ repeated: true, effect: { id: operation } })
    expect(notices).toHaveLength(1)
    await vi.waitFor(() => expect(m.publish).toHaveBeenCalledTimes(1))
    const [targets, event, payload] = m.publish.mock.calls[0]!
    expect(targets).toHaveLength(2)
    expect(event).toBe("campaigns.sound.changed")
    expect(payload).toEqual({ campaignId: id, revisions: { musica: 0, ambiente: 0 }, effect: { id: operation, trackId: track.id, at: expect.any(Number) } })
    m.user = "p1"
    expect(JSON.stringify((await json(await call("GET"))).data)).not.toContain(track.id)
    expect((await call("GET", `/files/${track.id}`)).status).toBe(200)
    await SoundStates.updateOne({ campaignId: id }, { $set: { "effects.0.at": Date.now() - EFFECT_ACCESS - 1 } })
    expect((await call("GET", `/files/${track.id}`)).status).toBe(404)
    m.user = "gm"
    expect((await command({ action: "play", channel: "musica", trackId: track.id }, 0)).code).toBe("SOUND_TRACK")
})
it("envio confere conteúdo, duração, cota e repetição do pedido", async () => {
    expect((await upload("musica", "X", Buffer.from("<html>"))).status).toBe(415)
    m.probe = { streams: [{ codec_type: "audio", codec_name: "opus" }], format: { duration: "3" } }
    expect((await upload()).status).toBe(415)
    m.probe = null
    expect((await upload()).status).toBe(415)
    m.missingProbe = true
    expect((await upload()).status).toBe(503)
    m.missingProbe = false
    m.probe = { streams: [{ codec_type: "audio", codec_name: "mp3" }, { codec_type: "video", disposition: { attached_pic: 1 } }], format: { duration: "31" } }
    expect(await upload("efeito")).toMatchObject({ status: 413, code: "SOUND_LIMIT", error: expect.stringContaining("30 segundos") })
    const operation = randomUUID()
    const first = await upload("musica", "Capa", mp3, operation)
    expect(first.status).toBe(200)
    expect((await upload("musica", "Capa", mp3, operation)).data.id).toBe(first.data.id)
    expect(m.upload).toHaveBeenCalledTimes(1)
    await SoundTracks.updateOne({ _id: first.data.id }, { size: CAMPAIGN_QUOTA })
    expect((await upload("musica", "Extra")).code).toBe("SOUND_QUOTA")
    m.upload.mockRejectedValueOnce(new Error("host interno"))
    await SoundTracks.updateOne({ _id: first.data.id }, { size: 10 })
    const failed = await upload("musica", "Falhou")
    expect(failed.status).toBe(502)
    expect(failed.error).not.toContain("host interno")
    await vi.waitFor(async () => expect(await SoundTracks.countDocuments({ status: { $ne: "ready" } })).toBe(0))
    expect((await json(await call("GET", "/tracks"))).data.items).toHaveLength(1)
})
it("edita e exclui; faixa em uso é protegida e a selecionada num canal parado sai dele", async () => {
    const track = (await upload()).data
    const fields = { title: "Novo nome", kind: "musica", category: "Batalhas", scene: "Covil", tags: ["dragão"] }
    const patch = async (revision: number, body: object = fields) =>
        json(await call("PATCH", `/tracks/${track.id}`, { body, headers: { "If-Match": String(revision) } }))
    expect((await patch(1)).data).toMatchObject({ ...fields, revision: 2 })
    expect((await patch(1)).code).toBe("SOUND_STALE")
    await command({ action: "play", channel: "musica", trackId: track.id }, 0)
    const remove = async (revision: number) => json(await call("DELETE", `/tracks/${track.id}`, { headers: { "If-Match": String(revision) } }))
    expect((await remove(2)).code).toBe("SOUND_IN_USE")
    expect((await patch(2, { ...fields, kind: "efeito" })).code).toBe("SOUND_IN_USE")
    await command({ action: "stop", channel: "musica" }, 1)
    expect((await remove(2)).status).toBe(200)
    expect((await json(await call("GET"))).data.channels.musica).toMatchObject({ trackId: null, revision: 3 })
    await cleanTracks(id)
    expect([...files.keys()].some((key) => key.includes(track.id))).toBe(false)
    expect(recordAudit).toHaveBeenCalledTimes(3)
})
it("avisa todas as contas por Pusher, mesmo as que têm um aparelho na sala, com revisões e sem áudio nem nome", async () => {
    await command({ action: "play", channel: "musica", trackId: music.id }, 0)
    await vi.waitFor(() => expect(m.publish).toHaveBeenCalledTimes(1))
    expect(m.publish.mock.calls[0]![0]).toHaveLength(2)
    expect(m.publish.mock.calls[0]![2]).toEqual({ campaignId: id, revisions: { musica: 1, ambiente: 0 } })
    soundListeners.add(({ view }) => {
        expect(view(false).channels.musica.trackId).toBe(music.id)
    })
    await command({ action: "pause", channel: "musica" }, 1)
    await vi.waitFor(() => expect(m.publish).toHaveBeenCalledTimes(2))
    // O computador na sala não prova que o celular da mesma conta recebeu.
    expect(m.publish.mock.calls[1]![0]).toEqual(m.publish.mock.calls[0]![0])
    expect(m.publish.mock.calls[1]![2]).toEqual({ campaignId: id, revisions: { musica: 2, ambiente: 0 } })
})
