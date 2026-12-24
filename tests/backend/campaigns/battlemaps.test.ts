import { beforeEach, beforeAll, afterAll, it, vi, expect } from "vitest"
import { NextRequest } from "next/server"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import mongoose from "mongoose"
import AuditLog from "@/features/perfix/server/audit"
import { createHash } from "node:crypto"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Versions } from "@/features/campaigns/models/battlemaps"
import { Jobs } from "@/features/campaigns/models/media"
import { Maps, MapVersions, MapAssets } from "@/features/campaigns/models/maps"
import { Scenes } from "@/features/campaigns/models/scenes"
import { Barriers } from "@/features/campaigns/models/barriers"
import { TableOps } from "@/features/campaigns/models/table-operations"
import { GET } from "@/app/api/campaigns/[id]/battlemaps/[[...path]]/route"
import { route as barriers } from "@/features/campaigns/server/barriers"
import { runSceneCommand, sceneRoute } from "@/features/campaigns/server/scenes"
import { offTable } from "./legacy-draft"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { append } from "@/features/campaigns/battlemaps/geometry"
import { emptyGraph } from "@/features/campaigns/barriers/schema"
import { execute } from "@/features/campaigns/server/battlemaps/jobs"
import type { Draft } from "@/features/campaigns/battlemaps/schema"
const m = vi.hoisted(() => ({
    actor: "owner",
    audit: vi.fn(),
    generate: vi.fn(),
    image: vi.fn(),
    vision: true,
    permissions: ["*"],
    files: new Map<string, Buffer>(),
    publish: vi.fn(),
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() },
}))
vi.mock("@/lib/logger", async (original) => ({ ...(await original<object>()), logger: m.log }))
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: async () => ({ id: m.actor, permissions: m.permissions }) }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/features/perfix/server/access", () => ({ resolveAccess: vi.fn(), requirePermissions: vi.fn() }))
vi.mock("@/lib/storage/s3", () => ({
    uploadFile: async (key: string, b: Buffer) => m.files.set(key, b),
    getFileObject: async (key: string) => ({ body: m.files.get(key) }),
    deleteFile: vi.fn(),
}))
vi.mock("@/features/campaigns/server/table-realtime", () => ({ notifyScenes: m.publish, authorizedUsers: async () => [], floorUsers: async () => [] }))
vi.mock("@/features/ai/server/battlemaps", () => ({
    loadBattlemap: async () => {
        const model = { enabled: true, provider: "openai", model: "vision", instructions: "sem grade" }
        // Configuração legada (anterior ao DND-115) com cota zerada: não pode bloquear nada.
        return { settings: { campaign: 0, user: 0, plan: model, vision: { ...model, enabled: m.vision } } }
    },
}))
vi.mock("@/features/ai/server/settings", () => ({
    availability: async (s: { enabled: boolean }) => ({ available: s.enabled }),
    getImageGeneratorSettings: async () => ({ settings: { provider: "openai", model: "gpt-image-1" }, availability: { available: true } }),
}))
vi.mock("@/lib/ai/stream", () => ({ generateAiText: m.generate }))
vi.mock("@/features/ai/server/image-generator", () => ({
    generateAndStoreDndImage: async ({
        privateGeneration: j,
        referenceImages: r,
        preferredAspectRatio: ratio,
    }: {
        privateGeneration: { dispatch: () => Promise<void>; save: (image: { buffer: Buffer }) => Promise<string> }
        referenceImages: { data: Buffer }[]
        preferredAspectRatio: string
    }) => {
        await j.dispatch()
        await m.image(ratio)
        return { key: await j.save({ buffer: r[0].data }) }
    },
}))
vi.mock("@/features/campaigns/server/media/generations", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/features/campaigns/server/media/generations")>()),
    schedule: vi.fn(),
}))
let db: MongoMemoryReplSet, id: string
const settings = { name: "Cripta", description: "segredo privado", style: "", columns: 8, rows: 8, unit: "m", distance: 1.5 }
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await Promise.all([
        Versions.createIndexes(),
        Jobs.createIndexes(),
        Maps.createIndexes(),
        MapVersions.createIndexes(),
        MapAssets.createIndexes(),
        Scenes.createIndexes(),
        Barriers.createIndexes(),
        TableOps.createIndexes(),
    ])
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
})
beforeEach(async () => {
    m.actor = "owner"
    m.vision = true
    m.permissions = ["*"]
    vi.clearAllMocks()
    // Mesmo registro que `recordAudit` → `logAction` grava em produção (`details.depois`).
    m.audit.mockImplementation(async (input: { acao: string; entidade: string; entidadeId: string; userId: string; depois?: unknown }) => {
        await AuditLog.create({
            action: input.acao,
            collectionName: input.entidade,
            documentId: input.entidadeId,
            userId: input.userId,
            details: { depois: input.depois },
        })
    })
    m.generate.mockImplementation(async ({ dispatch, messages }) => {
        await dispatch()
        return {
            text: JSON.stringify(
                messages
                    ? { grid: false, walls: [] }
                    : {
                          floors: [{ shape: "rect", x: 0, y: 0, w: 8, h: 8, name: "Salão" }],
                          accesses: [{ kind: "mouth", x: 4, y: 0, width: 2 }],
                          lights: [],
                      },
            ),
        }
    })
    id = String((await CampaignModel.create({ name: "Mesa", ownerId: "owner" }))._id)
    await MemberModel.create(
        (["owner", "player"] as const).map((userId) => ({ userId, campaignId: id, role: userId, primaryColor: "#abcdef" })),
    )
})
function request(method: string, revision: number, body: unknown, operation: string) {
    return new NextRequest("http://localhost/", {
        method,
        headers: { "X-Operation": operation, "X-Access-Version": "1", "If-Match": String(revision), "Content-Type": "application/json" },
        body: method === "GET" ? undefined : JSON.stringify(body),
    })
}
function call(path = "", body?: unknown, rev = 0, op: string = crypto.randomUUID()) {
    return GET(request(body === undefined ? "GET" : path.endsWith("/edit") ? "PATCH" : "POST", rev, body, op), {
        params: Promise.resolve({ id, path: path ? path.replace("/edit", "").split("/") : [] }),
    })
}
async function data(res: Promise<Response>): Promise<Draft> {
    const r = await res
    const json = await r.json()
    expect(r.status, JSON.stringify(json)).toBe(200)
    return json.data
}
const start = () => data(call("", settings))
async function generate(d: Draft, stage: string) {
    const row = await data(call(d.id + "/" + stage, {}, d.revision))
    await execute(await Jobs.findById(row.job).orFail())
    return data(call(d.id))
}
it("reserva uma vez por operação, sem cota interna, e recusa revisão obsoleta", async () => {
    const d = await start(),
        e = await start(),
        op = crypto.randomUUID()
    const send = () => call(d.id + "/plan", {}, 1, op)
    expect((await Promise.all([send(), send()])).map((r) => r.status)).toEqual([200, 200])
    expect((await call(e.id + "/plan", {}, 1)).status).toBe(200)
    expect(await Jobs.countDocuments({ campaignId: id })).toBe(2)
    expect((await call(d.id + "/approve", {}, 1)).status).toBe(409)
    // Outra operação sobre o mesmo rascunho com trabalho em curso não cria um segundo trabalho.
    expect((await call(d.id + "/plan", {}, 2)).status).toBe(409)
    expect(await Jobs.countDocuments({ campaignId: id })).toBe(2)
})
it("aceita mais etapas que o antigo limite de 20 com a configuração legada zerada", async () => {
    let d = await start()
    for (let n = 0; n < 22; n++) d = await generate(d, "plan")
    expect(d.error).toBeFalsy()
    expect(await Jobs.countDocuments({ campaignId: id, battlemap: d.id, status: "done" })).toBe(22)
})
it.each([true, false])("marca se o pedido saiu na falha com despacho=%s", async (sent) => {
    m.generate.mockImplementationOnce(async ({ dispatch }) => {
        if (sent) await dispatch()
        throw Error("credencial-interna")
    })
    const d = await generate(await start(), "plan")
    expect(d.error).toBeTruthy()
    expect(JSON.stringify(d)).not.toContain("credencial-interna")
    expect((await Jobs.findOne({ campaignId: id }))?.counts).toBe(sent)
    expect((await call(d.id + "/image", {}, d.revision)).status).toBe(409)
})
it("isola jogador e vínculo revogado inclusive para arquivos", async () => {
    const d = await start()
    m.actor = "player"
    for (const p of ["", d.id, d.id + "/versions/1/reference"]) expect((await call(p)).status).toBe(403)
    m.actor = "owner"
    await MemberModel.deleteMany({ campaignId: id })
    expect((await call(d.id)).status).toBe(404)
})
it("recupera trabalho interrompido sem despachar de novo", async () => {
    const d = await start(),
        working = await data(call(d.id + "/plan", {}, d.revision))
    await Jobs.updateOne({ _id: working.job }, { status: "running", dispatched: true, startedAt: new Date(Date.now() - 661000) })
    await call(d.id)
    const restored = await data(call(d.id))
    expect(restored.job).toBeUndefined()
    expect(restored.error).toContain("interrompida")
    expect(m.generate).not.toHaveBeenCalled()
    expect((await Jobs.findById(working.job))?.counts).toBe(true)
})
it("nega resultado tardio após revogação do mestre", async () => {
    const d = await start()
    m.generate.mockImplementationOnce(async ({ dispatch }) => {
        await dispatch()
        await MemberModel.deleteMany({ campaignId: id })
        return {
            text: JSON.stringify({
                floors: [{ shape: "rect", x: 0, y: 0, w: 8, h: 8, name: "Privada" }],
                accesses: [{ kind: "mouth", x: 4, y: 0, width: 2 }],
                lights: [],
            }),
        }
    })
    const job = await data(call(d.id + "/plan", {}, d.revision))
    await execute(await Jobs.findById(job.job).orFail())
    expect((await Jobs.findById(job.job))?.status).toBe("failed")
    expect((await Versions.findOne({ id: d.id }).sort({ revision: -1 }))?.data.current.plan).toBeUndefined()
})
it("preserva grade e versão do upload", async () => {
    const grid = { ...initialGrid, size: 60.3, x: 92, y: 45, rotation: 1 },
        asset = await MapAssets.create({ campaignId: id, operation: "u", state: "ready", width: 4096, height: 4096 }),
        map = await Maps.create({ campaignId: id, operation: "u", name: "Original", status: "active" }),
        v = await MapVersions.create({
            campaignId: id,
            operation: "u",
            mapId: String(map._id),
            assetId: String(asset._id),
            grid,
            calibrated: true,
        })
    const d = await data(call("", { mapId: String(map._id), versionId: String(v._id) }))
    expect(d.grid).toEqual(grid)
    expect(d.current.asset).toBe(String(asset._id))
})
const update = (d: Draft, cmd: string, input: unknown = {}) => data(call(`${d.id}/${cmd}`, input, d.revision))
async function correctedMap() {
    let d = await generate(await start(), "plan")
    append(d.current.graph, { a: { x: 70, y: 70 }, b: { x: 70, y: 350 } }, [[0.25, 0.75]])
    d.current.graph.doors[0].secret = true
    d = await update(d, "edit", { graph: d.current.graph, lights: [], resolved: [] })
    d = await generate(await update(d, "approve"), "image")
    d = await generate(d, "review")
    d = await update(d, "edit", { graph: d.current.graph, lights: [], resolved: d.current.issues.map((i) => i.key) })
    return update(await update(d, "approve"), "save")
}
it.each(["plan", "image"])(
    "retoma %s após falha sem perder mapa e correção aceita",
    async (stage) => {
        const saved = await correctedMap()
        if (stage === "plan")
            m.generate.mockImplementationOnce(async ({ dispatch }) => {
                await dispatch()
                return { text: JSON.stringify({ ...saved.current.plan, accesses: [] }) }
            })
        else m.image.mockRejectedValueOnce(Error("falha privada"))
        expect((await generate(saved, stage)).error).toBeTruthy()
        const reopened = await data(call(saved.id))
        expect(reopened.current).toEqual(saved.accepted)
        expect(reopened.accepted?.graph.doors[0].secret).toBe(true)
        expect(m.image).toHaveBeenCalledTimes(stage === "plan" ? 1 : 2)
        const retried = await generate(reopened, stage)
        expect(retried.error).toBeFalsy()
        expect(retried.accepted).toEqual(saved.accepted)
        expect((await update(await update(retried, "discard"), "save")).mapId).toBe(saved.mapId)
        expect(await Maps.countDocuments({ campaignId: id })).toBe(1)
    },
    30000,
)
it("atualiza a base após renomear e rejeita outra edição concorrente até nova confirmação", async () => {
    const d = await update(await correctedMap(), "apply", { name: "Antes", replace: false })
    const sceneId = d.scene!,
        scope = { campaignId: id, sceneId }
    await Scenes.updateOne({ _id: sceneId }, { $set: { name: "Depois" }, $inc: { revision: 1 } })
    const choice = { name: "Depois", sceneId, revision: d.sceneRevision! + 1, stamp: d.stamp, replace: false }
    expect((await call(d.id + "/apply", choice, d.revision)).status).toBe(409)
    const refreshed = await update(d, "refresh-base", choice)
    expect(refreshed.current).toEqual(d.current)
    const applied = await update(refreshed, "apply", choice)
    const row = await Barriers.findOne(scope).orFail()
    const graph = row.draft!
    append(graph, { a: { x: 440, y: 50 }, b: { x: 440, y: 200 } })
    await Barriers.updateOne(scope, { draft: graph, draftStamp: "concorrente" })
    const stale = { ...choice, revision: applied.sceneRevision, stamp: applied.stamp }
    for (const cmd of ["apply", "refresh-base"]) expect((await call(d.id + "/" + cmd, stale, applied.revision)).status).toBe(409)
    const fresh = { ...stale, stamp: "concorrente" }
    const renewed = await update(applied, "refresh-base", fresh)
    expect(renewed.original).toEqual(graph)
    await update(renewed, "apply", fresh)
    expect((await Barriers.findOne(scope).orFail()).draft?.walls).toHaveLength(graph.walls.length)
})
const plaza = { paths: [{ name: "Rua", width: 2, points: [{ x: 0, y: 4 }, { x: 8, y: 4 }] }], features: [{ name: "Quadro de avisos", kind: "object", shape: "rect", x: 2, y: 1, w: 1, h: 1 }], solids: [], lights: [] }
it("DND-154: a praça em exterior vai da planta à cena sem nenhuma parede, e o nome do mapa não chega à IA", async () => {
    m.generate.mockImplementationOnce(async ({ dispatch }) => {
        await dispatch()
        return { text: JSON.stringify(plaza) }
    })
    let d = await data(call("", { ...settings, name: "Caminho da cervejaria", description: "Praça com quadro de avisos", environment: "outdoor" }))
    d = await generate(d, "plan")
    expect(d.error).toBeFalsy()
    expect(d.current.plan).toMatchObject({ environment: "outdoor", rooms: [], features: [{ name: "Quadro de avisos" }] })
    expect(JSON.stringify(m.generate.mock.calls[0][0])).not.toContain("cervejaria")
    d = await generate(await update(d, "approve"), "image")
    d = await update(await update(d, "approve"), "save")
    d = await update(d, "apply", { name: "Praça", replace: false })
    const row = await Barriers.findOne({ campaignId: id, sceneId: d.scene })
    expect(row?.draft?.walls ?? []).toEqual([])
    expect(row?.draft?.doors ?? []).toEqual([])
}, 30000)
it("DND-154: um objeto de erro da IA vira falha, e não um terreno vazio para aprovar", async () => {
    const answer = (value: unknown) =>
        m.generate.mockImplementationOnce(async ({ dispatch }) => {
            await dispatch()
            return { text: JSON.stringify(value) }
        })
    answer({ error: "não consegui montar a planta" })
    const failed = await generate(await data(call("", { ...settings, environment: "outdoor" })), "plan")
    expect(failed.current.plan).toBeUndefined()
    expect(failed.failure).toMatchObject({ stage: "plan", code: "contract" })
    expect(failed.failure?.problems?.map((row) => `${row.path} ${row.reason}`).sort()).toEqual(["features missing", "paths missing", "solids missing"])
    expect(failed.error).toContain("não seguiu o formato da planta")
    answer({ paths: [], features: [], solids: [] })
    const open = await generate(failed, "plan")
    expect(open.error).toBeFalsy()
    expect(open.current.graph.walls).toEqual([])
}, 30000)
it("DND-154: ajustar o pedido de um mapa salvo não mexe nele, e trocar o ambiente exige outra planta antes da arte", async () => {
    const saved = await correctedMap()
    const { style } = settings
    const reworded = await update(saved, "describe", { description: "Cripta alagada", style, environment: "indoor" })
    expect(reworded).toMatchObject({ current: saved.current, accepted: saved.accepted, mapId: saved.mapId, versionId: saved.versionId, saved: saved.saved })
    expect(reworded.settings).toMatchObject({ name: settings.name, description: "Cripta alagada", columns: 8 })
    const moved = await update(reworded, "describe", { description: "Praça", style, environment: "outdoor" })
    const jobs = await Jobs.countDocuments({ campaignId: id })
    const refused = await call(moved.id + "/image", {}, moved.revision)
    expect(refused.status).toBe(409)
    expect((await refused.json()).code).toBe("BATTLEMAP_ENVIRONMENT_CHANGED")
    expect(await Jobs.countDocuments({ campaignId: id })).toBe(jobs)
    m.generate.mockImplementationOnce(async ({ dispatch }) => {
        await dispatch()
        return { text: JSON.stringify(plaza) }
    })
    const planned = await generate(moved, "plan")
    expect(planned.current.graph.walls).toEqual([])
    expect(planned.planned).toBeUndefined()
    expect((await generate(await update(planned, "approve"), "image")).error).toBeFalsy()
    m.actor = "player"
    expect((await call(moved.id + "/describe", { description: "x", style, environment: "indoor" }, moved.revision)).status).toBe(403)
}, 30000)
it("exige resolver a troca A → B antes de salvar C pelo editor de cenas", async () => {
    const a = await correctedMap(),
        b = await correctedMap(),
        c = await correctedMap()
    const link = (d: Draft) => ({ mapId: d.mapId!, mapVersionId: d.versionId! })
    const scene = await Scenes.create({ campaignId: id, ...link(a), grid: a.grid, name: "Entrada", revision: 1 })
    const sceneId = String(scene._id)
    const applied = await update(b, "apply", { name: "Entrada", sceneId, revision: 1, stamp: "", replace: true })
    const edit = (d: Draft, revision: number) =>
        sceneRoute(request("PATCH", revision, { ...link(d), name: "Salão" }, crypto.randomUUID()), {
            params: Promise.resolve({ id, path: [sceneId] }),
        })
    expect((await edit(b, 2)).status).toBe(200)
    const refused = await edit(c, 3)
    expect(refused.status).toBe(409)
    expect(await refused.text()).toContain("rascunho")
    expect(await Scenes.findById(sceneId).lean()).toMatchObject({ ...link(b), revision: 3, name: "Salão" })
    const view = await barriers(request("GET", 3, undefined, crypto.randomUUID()), { params: Promise.resolve({ id, sceneId }) })
    expect((await view.json()).data).toMatchObject({ pendingMap: true, conflict: false, stamp: applied.stamp })
    const discard = (revision: number) =>
        barriers(request("POST", revision, { action: "discard", stamp: applied.stamp }, crypto.randomUUID()), {
            params: Promise.resolve({ id, sceneId, path: ["commands"] }),
        })
    expect((await discard(3)).status).toBe(200)
    expect(await Scenes.findById(sceneId).lean()).toMatchObject({ ...link(a), revision: 4, name: "Salão" })
    expect((await edit(c, 4)).status).toBe(200)
    expect((await discard(5)).status).toBe(409)
    expect(await Scenes.findById(sceneId).lean()).toMatchObject({ ...link(c), grid: c.grid, revision: 5 })
})
it("descarta o mapa e as barreiras guardados na cena da mesa sem desfazer a abertura ao vivo", async () => {
    const d = await correctedMap(),
        grid = { ...initialGrid, size: 60, rotation: 1 }
    const link = { mapId: String(new mongoose.Types.ObjectId()), mapVersionId: String(new mongoose.Types.ObjectId()), grid }
    const scene = await Scenes.create({ ...link, campaignId: id, name: "Entrada", revision: 1 })
    const sceneId = String(scene._id),
        scope = { campaignId: id, sceneId },
        live = emptyGraph()
    append(live, { a: { x: 120, y: 0 }, b: { x: 120, y: 480 } }, [[0.25, 0.5]])
    await Barriers.create({ ...scope, stamp: "antes", live })
    await CampaignModel.updateOne(
        { _id: id },
        { table: { version: 1, activeScene: { ...link, sceneId, name: "Entrada", sceneRevision: 1 } } },
    )
    const choice = { name: "Entrada", sceneId, revision: 1, stamp: "antes", replace: true }
    // Quem abriu a janela com a cena guardada precisa saber que agora o grupo vê o resultado na hora.
    const refused = await call(d.id + "/apply", choice, d.revision)
    expect([refused.status, (await refused.json()).code]).toEqual([409, "SCENE_ON_TABLE"])
    const applied = await offTable(id, () => update(d, "apply", choice))
    expect((await Scenes.findById(sceneId))?.mapId).toBe(d.mapId)
    await Barriers.updateOne(scope, { $set: { "live.doors.0.open": true, stamp: "aberta" } })
    await runSceneCommand({ campaignId: id, actor: "owner", action: "discard-pending", target: sceneId, revision: applied.sceneRevision!, expected: "1", operation: crypto.randomUUID() })
    expect(await Scenes.findById(sceneId).lean()).toMatchObject(link)
    const after = await Barriers.findOne(scope).orFail()
    expect(after.draft).toBeUndefined()
    expect(after.baseMap).toBeUndefined()
    expect(after.live.doors[0].open).toBe(true)
    expect((await CampaignModel.findById(id))?.table?.activeScene?.mapId).toBe(link.mapId)
})
it("gera com referência privada, revisa, salva uma vez e desfaz/refaz na preparação", async () => {
    let d = await generate(await start(), "plan")
    expect(d.error).toBeFalsy()
    const send = (cmd: string, body: unknown = {}, op?: string) => data(call(d.id + "/" + cmd, body, d.revision, op))
    d = await send("approve")
    d = await generate(d, "image")
    expect(d.error).toBeFalsy()
    expect(await Maps.countDocuments({ campaignId: id })).toBe(0)
    const file = await call(d.id + "/versions/" + d.revision + "/image")
    expect(file.status).toBe(200)
    expect(file.headers.get("Cache-Control")).toContain("no-store")
    d = await generate(d, "review")
    expect(d.error).toBeFalsy()
    expect(d.current.issues.length).toBeGreaterThan(0)
    expect((await call(d.id + "/approve", {}, d.revision)).status).toBe(400)
    d = await send("edit", { lights: [], graph: d.current.graph, resolved: d.current.issues.map((i) => i.key) })
    expect(d.current.stale).toBeFalsy()
    d = await send("approve")
    const uuid = crypto.randomUUID()
    const saved = await send("save", {}, uuid)
    expect((await send("save", {}, uuid)).mapId).toBe(saved.mapId)
    d = saved
    expect(await MapVersions.countDocuments({ campaignId: id })).toBe(1)
    const op = crypto.randomUUID()
    d = await send("apply", { name: "Cena", replace: false }, op)
    expect(d.scene).toBeTruthy()
    const sceneId = d.scene!,
        scope = { campaignId: id, sceneId }
    const row = await Barriers.findOne(scope).orFail()
    expect(row.live.walls).toHaveLength(0)
    expect(row.draft?.walls.length).toBeGreaterThan(0)
    expect((await CampaignModel.findById(id))?.table?.activeScene).toBeFalsy()
    for (const action of ["undo", "redo"]) {
        const scene = await Scenes.findById(sceneId).orFail(),
            stamp = (await Barriers.findOne(scope).orFail()).draftStamp
        const r = await barriers(request("POST", scene.revision, { stamp, action, operation: op }, crypto.randomUUID()), {
            params: Promise.resolve({ id, sceneId, path: ["commands"] }),
        })
        expect(r.status).toBe(200)
        expect((await Barriers.findOne(scope).orFail()).draft?.walls.length).toBe(action === "undo" ? 0 : d.current.graph.walls.length)
    }
    expect(JSON.stringify(m.audit.mock.calls)).not.toContain(settings.description)
    expect(m.generate.mock.calls[0][0]).toMatchObject({ endUser: "owner", consumption: { origin: "campaign-battlemap-plan" } })
})

// DND-115: aprovação manual independente da análise por IA, sem cotas internas.
async function artReady() {
    let d = await generate(await start(), "plan")
    d = await update(d, "approve")
    d = await generate(d, "image")
    expect(d.current.asset).toBeTruthy()
    expect(d.current.checked).toBe(false)
    return d
}
const analyses = () => Jobs.countDocuments({ campaignId: id, request: { $in: ["review", "detect"] } })
it("aprova manualmente a arte com a conferência desativada, salva e aplica sem análise nem cobrança", async () => {
    const d = await artReady()
    m.vision = false
    const calls = m.generate.mock.calls.length
    const approved = await update(d, "approve")
    expect(approved.current.approval).toBe("manual")
    expect(approved.current.checked).toBe(false)
    const saved = await update(approved, "save")
    expect(saved.mapId).toBeTruthy()
    const applied = await update(saved, "apply", { name: "Castelo", replace: false })
    expect(applied.scene).toBeTruthy()
    expect(await analyses()).toBe(0)
    expect(m.generate.mock.calls.length).toBe(calls)
    expect((await call(saved.id + "/review", {}, applied.revision)).status).toBe(409)
    const audit = JSON.stringify(m.audit.mock.calls)
    expect(audit).toContain('"approval":"manual"')
})
it("exige decidir as pendências de uma análise feita e registra a aprovação com IA", async () => {
    let d = await generate(await artReady(), "review")
    expect(d.current.issues.length).toBeGreaterThan(0)
    expect((await call(d.id + "/approve", {}, d.revision)).status).toBe(400)
    d = await update(d, "edit", { graph: d.current.graph, lights: [], resolved: d.current.issues.map((i) => i.key) })
    d = await update(d, "approve")
    expect(d.current.approval).toBe("ai")
})
it("mantém salvável o rascunho aprovado antes do DND-115 (checked sem approval)", async () => {
    let d = await generate(await artReady(), "review")
    d = await update(d, "edit", { graph: d.current.graph, lights: [], resolved: d.current.issues.map((i) => i.key) })
    d = await update(d, "approve")
    await Versions.updateOne({ id: d.id, revision: d.revision }, { $unset: { "data.current.approval": 1, "data.accepted.approval": 1 } })
    const legacy = await data(call(d.id))
    expect(legacy.current.approval).toBeUndefined()
    expect((await update(legacy, "save")).mapId).toBeTruthy()
})
it("upload legado editado manualmente (checked só pela pendência manual) é aprovado e auditado como manual", async () => {
    const d = await artReady()
    const manual = { key: "manual", message: "Confira a geometria editada manualmente.", a: { x: 0, y: 0 }, b: { x: d.width, y: d.height } }
    await Versions.updateOne(
        { id: d.id, revision: d.revision },
        { $set: { "data.current.checked": true, "data.current.issues": [manual], "data.current.resolved": ["manual"] } },
    )
    const legacy = await data(call(d.id))
    expect(legacy.current.checked).toBe(true)
    m.audit.mockClear()
    const approved = await update(legacy, "approve")
    expect(approved.current.approval).toBe("manual")
    expect(JSON.stringify(m.audit.mock.calls)).toContain('"approval":"manual"')
    expect(JSON.stringify(m.audit.mock.calls)).not.toContain('"approval":"ai"')
})
it("limpa a aprovação ao editar e recusa salvar sem nova aprovação", async () => {
    let d = await update(await artReady(), "approve")
    expect(d.current.approval).toBe("manual")
    append(d.current.graph, { a: { x: 70, y: 70 }, b: { x: 70, y: 350 } })
    d = await update(d, "edit", { graph: d.current.graph, lights: [], resolved: [] })
    expect(d.current.approval).toBeUndefined()
    expect((await call(d.id + "/save", {}, d.revision)).status).toBe(409)
    expect(await Maps.countDocuments({ campaignId: id })).toBe(0)
})
it("falha da conferência preserva a arte e a aprovação manual continua possível", async () => {
    const d = await artReady()
    m.generate.mockImplementationOnce(async ({ dispatch }) => {
        await dispatch()
        throw Error("chave-secreta")
    })
    const failed = await generate(d, "review")
    expect(failed.failure).toEqual({ stage: "review", code: "provider" })
    expect(failed.current.asset).toBe(d.current.asset)
    expect(JSON.stringify(failed)).not.toContain("chave-secreta")
    expect((await update(failed, "approve")).current.approval).toBe("manual")
})
it("classifica o limite do provedor sem expor a mensagem bruta", async () => {
    m.generate.mockImplementationOnce(async () => {
        throw Object.assign(Error("Limite do plano atingido (HTTP 429) conta-privada"), { status: 429 })
    })
    const d = await generate(await start(), "plan")
    expect(d.failure).toEqual({ stage: "plan", code: "provider-limit" })
    expect(d.error).toContain("limite de uso ou plano")
    expect(JSON.stringify(d)).not.toContain("conta-privada")
    const retried = await generate(d, "plan")
    expect(retried.failure).toBeUndefined()
    expect(retried.error).toBeFalsy()
})
it("informa disponibilidade por etapa sem saldo e se a pessoa pode configurar", async () => {
    const read = async () => (await (await call("availability")).json()).data
    let a = await read()
    expect(a).toEqual({ plan: { available: true }, vision: { available: true }, image: { available: true }, configurable: true })
    m.vision = false
    m.permissions = ["campaigns.play"]
    a = await read()
    expect(a.vision).toEqual({ available: false, reason: "disabled" })
    expect(a.configurable).toBe(false)
    expect(JSON.stringify(a)).not.toMatch(/remaining|next/)
})

// DND-156: prazo por etapa, causa da falha e um registro por tentativa.
const plan = { floors: [{ shape: "rect", x: 0, y: 0, w: 8, h: 8, name: "Salão", group: "salão" }], accesses: [{ kind: "mouth", x: 4, y: 0, width: 2 }], lights: [] }
const conclusions = () => [m.log.info, m.log.warn].flatMap((log) => log.mock.calls.map(([data]) => data)).filter((data) => data?.module === "campaign-battlemap")
const replies = (text: string) =>
    m.generate.mockImplementationOnce(async ({ dispatch }) => {
        await dispatch()
        return { text }
    })
/** Relógio do prazo nas mãos do teste. */
function deadline() {
    const clock = new AbortController()
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(clock.signal)
    return { timeout, expire: () => clock.abort(new DOMException("prazo", "TimeoutError")) }
}
/** `Date` e os prazos do servidor nas mãos do teste: avançar vence de verdade os que couberem no intervalo. */
function clockwork() {
    vi.useFakeTimers({ toFake: ["Date"] })
    const timers: { at: number; clock: AbortController }[] = []
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
        const clock = new AbortController()
        timers.push({ at: Date.now() + ms, clock })
        return clock.signal
    })
    return {
        advance(minutes: number) {
            vi.setSystemTime(Date.now() + minutes * 60000)
            for (const { at, clock } of timers) if (at <= Date.now()) clock.abort(new DOMException("prazo", "TimeoutError"))
        },
        stop() {
            timeout.mockRestore()
            vi.useRealTimers()
        },
    }
}
it("a planta exterior que responde aos 5 minutos chega à revisão, e reabrir aos 4 não a interrompe nem envia outra", async () => {
    const answer = Promise.withResolvers<void>(),
        sent = Promise.withResolvers<AbortSignal>()
    m.generate.mockImplementationOnce(async ({ dispatch, signal }) => {
        await dispatch()
        sent.resolve(signal)
        await answer.promise
        return {
            text: JSON.stringify({
                paths: [{ name: "Estrada", width: 2, points: [{ x: 0, y: 4 }, { x: 8, y: 4 }] }],
                features: [{ name: "Quadro de avisos", kind: "object", shape: "rect", x: 3, y: 1, w: 1, h: 1 }],
                solids: [],
            }),
        }
    })
    const d = await data(call("", { ...settings, description: "Praça com quadro de avisos", environment: "outdoor" }))
    const clock = clockwork()
    try {
        const { job } = await data(call(d.id + "/plan", {}, d.revision)),
            run = execute(await Jobs.findById(job).orFail())
        const signal = await sent.promise
        clock.advance(4)
        await call(d.id)
        expect(await data(call(d.id))).toMatchObject({ job, running: "plan" })
        expect(signal.aborted).toBe(false)
        clock.advance(1)
        answer.resolve()
        await run
        const ready = await data(call(d.id))
        expect(ready.current.plan).toMatchObject({ environment: "outdoor", rooms: [], features: [{ name: "Quadro de avisos" }] })
        expect(ready.job).toBeUndefined()
        expect(ready.failure).toBeUndefined()
        expect(m.generate).toHaveBeenCalledOnce()
        expect(await Jobs.countDocuments({ campaignId: id })).toBe(1)
        expect(conclusions()).toEqual([expect.objectContaining({ operation: "battlemaps/plan", place: "outdoor", stage: "plan", result: "done", sent: true, timeoutMs: 600000, provider: "openai", model: "vision", durationMs: 300000, waitMs: 300000 })])
    } finally {
        clock.stop()
    }
})
it("aos 10 minutos encerra uma vez, sem culpar a descrição, e a resposta tardia não muda nada", async () => {
    const { timeout, expire } = deadline(),
        late = Promise.withResolvers<{ text: string }>()
    m.generate.mockImplementationOnce(async ({ dispatch }) => {
        await dispatch()
        expire()
        // O provedor ignora o cancelamento.
        return late.promise
    })
    const d = await generate(await start(), "plan")
    expect(timeout).toHaveBeenCalledWith(600000)
    timeout.mockRestore()
    expect(d.failure).toEqual({ stage: "plan", code: "timeout" })
    expect(d.error).toContain("ultrapassou 10 minutos")
    expect(d.error).toContain("cobrada")
    expect(d.error).not.toMatch(/descrição|terreno/)
    expect(d.settings).toMatchObject(settings)
    late.resolve({ text: JSON.stringify(plan) })
    await new Promise((r) => setTimeout(r))
    expect(await data(call(d.id))).toEqual(d)
    expect(conclusions()).toEqual([expect.objectContaining({ result: "failed", code: "timeout", phase: "provider", timeoutMs: 600000 })])
    expect(m.generate).toHaveBeenCalledOnce()
    expect((await generate(d, "plan")).failure).toBeUndefined()
})
it.each([
    ["plan", 659, 661],
    ["image", 239, 241],
] as const)("recupera %s abandonada só depois do prazo dela mais a folga", async (stage, alive, dead) => {
    let d = await start()
    if (stage === "image") d = await update(await generate(d, "plan"), "approve")
    m.log.warn.mockClear()
    const { job } = await data(call(d.id + "/" + stage, {}, d.revision))
    const since = (seconds: number) => Jobs.updateOne({ _id: job }, { status: "running", startedAt: new Date(Date.now() - seconds * 1000) })
    await since(alive)
    await call(d.id)
    expect((await data(call(d.id))).job).toBe(job)
    await since(dead)
    await call(d.id)
    const restored = await data(call(d.id))
    expect(restored.failure).toEqual({ stage, code: "interrupted" })
    expect(restored.error).not.toContain("cobrada")
    expect(conclusions().filter((row) => row.operation === "battlemaps/recovery")).toEqual([expect.objectContaining({ stage, result: "interrupted", sent: false })])
})
it.each([
    ["JSON ilegível", () => replies('{"rooms": ['), "unreadable", "incompleta ou ilegível"],
    ["fora do formato", () => replies('{"erro":"não sei"}'), "contract", "não seguiu o formato da planta"],
    ["salas sobrepostas", () => replies(JSON.stringify({ ...plan, floors: [plan.floors[0], { ...plan.floors[0], name: "Outra", group: "outra" }] })), "invalid", "ocupa o mesmo espaço que outro ambiente"],
    ["rede", () => m.generate.mockRejectedValueOnce(Error("chave-secreta")), "provider", "falhou ou interrompeu"],
    ["prazo do provedor", () => m.generate.mockRejectedValueOnce(new DOMException("chave-secreta", "TimeoutError")), "provider", "falhou ou interrompeu"],
] as const)("diz a causa da falha da planta: %s", async (_, fail, code, message) => {
    fail()
    const d = await generate(await start(), "plan")
    expect(d.failure).toMatchObject({ stage: "plan", code })
    expect(d.error).toContain(message)
    expect(d.error).not.toContain("10 minutos")
    if (code !== "invalid") expect(d.error).not.toMatch(/Confira/)
    // Reabrir mostra a mesma causa.
    expect(await data(call(d.id))).toMatchObject({ error: d.error, failure: d.failure })
    expect(conclusions()).toEqual([expect.objectContaining({ result: "failed", code })])
    expect(JSON.stringify([d, conclusions()])).not.toMatch(/chave-secreta/)
    expect(JSON.stringify(conclusions())).not.toMatch(/segredo privado|owner/)
    expect(await Jobs.countDocuments({ campaignId: id })).toBe(1)
})
it("falha do registro de diagnóstico não atrapalha a geração", async () => {
    m.log.info.mockImplementation(() => {
        throw Error("log fora do ar")
    })
    const d = await generate(await start(), "plan")
    m.log.info.mockReset()
    expect(d.current.plan).toBeTruthy()
    expect(d.failure).toBeUndefined()
})
it("duas plantas demoradas não seguram a arte de outro rascunho", async () => {
    const { schedule } = await vi.importActual<typeof import("@/features/campaigns/server/media/generations")>("@/features/campaigns/server/media/generations")
    const art = await update(await generate(await start(), "plan"), "approve")
    const free = Promise.withResolvers<void>()
    m.generate.mockImplementation(async ({ dispatch }) => {
        await dispatch()
        await free.promise
        return { text: JSON.stringify(plan) }
    })
    const queue = async (d: Draft, stage: string) => schedule(await Jobs.findById((await data(call(`${d.id}/${stage}`, {}, d.revision))).job).orFail())
    for (let n = 0; n < 3; n++) await queue(await start(), "plan")
    await queue(art, "image")
    await vi.waitFor(async () => expect((await Versions.findOne({ id: art.id }).sort({ revision: -1 }).orFail()).data.current.asset).toBeTruthy())
    // Duas correm e a terceira espera a vez.
    expect(await Jobs.countDocuments({ campaignId: id, request: "plan", status: "running" })).toBe(2)
    free.resolve()
    await vi.waitFor(async () => expect(await Jobs.countDocuments({ campaignId: id, status: "done", request: "plan" })).toBe(4))
})
it.each([
    ["vertical", 8, 16, "2:3"],
    ["horizontal", 16, 8, "3:2"],
] as const)("a escala e a orientação confirmadas seguem para a planta e a arte: %s", async (_, columns, rows, ratio) => {
    m.generate.mockImplementationOnce(async ({ dispatch, prompt, instructions }) => {
        await dispatch()
        expect(prompt + instructions).toMatch(/16/)
        return { text: JSON.stringify({ ...plan, floors: [{ shape: "rect", x: 0, y: 0, w: columns, h: rows, name: "Escada" }] }) }
    })
    const d = await generate(await data(call("", { ...settings, columns, rows })), "plan")
    expect(d.failure).toBeUndefined()
    expect(d.settings).toMatchObject({ columns, rows })
    expect(d.height > d.width).toBe(rows > columns)
    const drawn = await generate(await update(d, "approve"), "image")
    // A proporção pedida ao modelo, entre as que ele oferece; o arquivo final volta às dimensões do mapa.
    expect(m.image).toHaveBeenCalledExactlyOnceWith(ratio)
    expect(await MapAssets.findById(drawn.current.asset)).toMatchObject({ width: d.width, height: d.height })
})

// DND-117: a geometria aprovada acompanha a versão do mapa escolhida pela biblioteca de cenas.
function sceneCall(method: string, path: string[], revision: number, body?: unknown, version = 0) {
    return sceneRoute(
        new NextRequest("http://localhost/", {
            method,
            headers: {
                "X-Operation": crypto.randomUUID(),
                "If-Match": String(revision),
                "X-Table-Version": String(version),
                "Content-Type": "application/json",
            },
            body: body === undefined ? undefined : JSON.stringify(body),
        }),
        { params: Promise.resolve({ id, path }) },
    )
}
function prep(sceneId: string, revision: number, body?: unknown) {
    return barriers(request(body === undefined ? "GET" : "POST", revision, body, crypto.randomUUID()), {
        params: Promise.resolve(body === undefined ? { id, sceneId } : { id, sceneId, path: ["commands"] }),
    })
}
it("cena nova pela biblioteca recebe as paredes do battlemap como preparação privada e a ativação as publica", async () => {
    const d = await correctedMap()
    const created = await sceneCall("POST", [], 0, { name: "Biblioteca", mapId: d.mapId, mapVersionId: d.versionId })
    expect(created.status).toBe(201)
    const { id: sceneId, revision } = (await created.json()).data
    const scope = { campaignId: id, sceneId }
    const row = await Barriers.findOne(scope).orFail()
    expect(row.live.walls).toHaveLength(0)
    expect(row.stamp).toBe("")
    expect(row.draft?.walls).toHaveLength(d.current.graph.walls.length)
    expect(row.draft?.doors.map((o) => o.secret)).toEqual(d.current.graph.doors.map((o) => o.secret))
    expect(JSON.stringify(m.audit.mock.calls)).toContain('"barriers":"battlemap"')
    expect((await CampaignModel.findById(id))?.table?.activeScene).toBeFalsy()
    const view = (await (await prep(sceneId, revision)).json()).data
    expect(view.battlemap).toBeUndefined()
    expect(view.undo).toBeTruthy()
    expect((await sceneCall("POST", [sceneId, "activate"], revision, undefined, 0)).status).toBe(200)
    const published = await Barriers.findOne(scope).orFail()
    expect(published.live.walls).toHaveLength(d.current.graph.walls.length)
    expect(published.stamp).not.toBe("")
    expect(published.draft).toBeUndefined()
})
it("cena nova com versão sem geometria salva continua sem barreiras", async () => {
    const d = await correctedMap()
    await Versions.updateMany({ campaignId: id }, { $unset: { "data.lastSaved": 1 } })
    const created = await sceneCall("POST", [], 0, { name: "Sem paredes", mapId: d.mapId, mapVersionId: d.versionId })
    expect(created.status).toBe(201)
    const { id: sceneId } = (await created.json()).data
    expect(await Barriers.findOne({ campaignId: id, sceneId })).toBeNull()
    expect(JSON.stringify(m.audit.mock.calls)).not.toContain('"barriers":"battlemap"')
})
it("cena existente usa as paredes do battlemap mesclando ajustes, recusa conflito e carimbo antigo e permite desfazer", async () => {
    const d = await correctedMap()
    const scene = await Scenes.create({ campaignId: id, mapId: d.mapId, mapVersionId: d.versionId, grid: d.grid, name: "Antiga", revision: 1 })
    const sceneId = String(scene._id),
        scope = { campaignId: id, sceneId }
    const manual = emptyGraph()
    append(manual, { a: { x: 700, y: 700 }, b: { x: 800, y: 700 } })
    await Barriers.create({ ...scope, stamp: "manual", live: manual })
    const view = (await (await prep(sceneId, 1)).json()).data
    expect(view).toMatchObject({ battlemap: true, stamp: "manual" })
    m.actor = "player"
    expect((await prep(sceneId, 1, { action: "battlemap", stamp: "manual" })).status).not.toBe(200)
    m.actor = "owner"
    expect((await prep(sceneId, 1, { action: "battlemap", stamp: "outro" })).status).toBe(409)
    expect((await prep(sceneId, 1, { action: "battlemap", stamp: "manual" })).status).toBe(200)
    const merged = await Barriers.findOne(scope).orFail()
    expect(merged.draft?.walls).toHaveLength(d.current.graph.walls.length + 1)
    expect(merged.draft?.vertices.some((v) => v.x === 800 && v.y === 700)).toBe(true)
    expect(merged.live.walls).toHaveLength(1)
    const after = (await (await prep(sceneId, 2)).json()).data
    expect(after.battlemap).toBeUndefined()
    const undo = await prep(sceneId, 2, { action: "undo", stamp: merged.draftStamp, operation: after.undo })
    expect(undo.status).toBe(200)
    expect((await Barriers.findOne(scope).orFail()).draft?.walls).toHaveLength(1)
})
it("na cena da mesa, usa as paredes do mapa em jogo e não leva junto o mapa e o nome guardados", async () => {
    const [d, stored] = [await correctedMap(), await correctedMap()]
    const link = (map: Draft) => ({ mapId: map.mapId!, mapVersionId: map.versionId!, grid: map.grid })
    const scene = await Scenes.create({ campaignId: id, ...link(stored), name: "Ruínas", revision: 2 })
    const sceneId = String(scene._id),
        scope = { campaignId: id, sceneId },
        kept = emptyGraph()
    append(kept, { a: { x: 700, y: 700 }, b: { x: 800, y: 700 } })
    await Barriers.create({ ...scope, stamp: "", live: emptyGraph(), base: emptyGraph(), draft: kept, draftStamp: "guardado" })
    await CampaignModel.updateOne({ _id: id }, { table: { version: 1, activeScene: { ...link(d), sceneId, name: "Praça", sceneRevision: 1 } } })
    // O mapa guardado não tem paredes salvas: a oferta e o comando olham só para o que está em jogo.
    await Versions.updateMany({ campaignId: id, "data.versionId": stored.versionId }, { $unset: { "data.lastSaved": 1 } })
    expect((await (await prep(sceneId, 1)).json()).data).toMatchObject({ battlemap: true })
    expect((await prep(sceneId, 1, { action: "battlemap", stamp: "" })).status).toBe(200)
    expect((await CampaignModel.findById(id).lean())!.table).toMatchObject({ version: 1, activeScene: { ...link(d), name: "Praça" } })
    expect(await Scenes.findById(sceneId).lean()).toMatchObject({ ...link(stored), name: "Ruínas" })
    const row = await Barriers.findOne(scope).orFail()
    expect(row.live.walls).toHaveLength(d.current.graph.walls.length)
    expect([row.draftStamp, row.draft!.walls.length]).toEqual(["guardado", 1])
})
it("recusa as paredes do battlemap quando cruzam uma parede da cena, sem gravar", async () => {
    const d = await correctedMap()
    const scene = await Scenes.create({ campaignId: id, mapId: d.mapId, mapVersionId: d.versionId, grid: d.grid, name: "Cruzada", revision: 1 })
    const sceneId = String(scene._id),
        scope = { campaignId: id, sceneId }
    const manual = emptyGraph()
    append(manual, { a: { x: 300, y: 300 }, b: { x: 300, y: 900 } })
    await Barriers.create({ ...scope, stamp: "manual", live: manual })
    const r = await prep(sceneId, 1, { action: "battlemap", stamp: "manual" })
    expect(r.status).toBe(409)
    expect(await r.text()).toContain("conflitos")
    const row = await Barriers.findOne(scope).orFail()
    expect(row.draft).toBeUndefined()
    expect((await Scenes.findById(sceneId).orFail()).revision).toBe(1)
})

// Revisão nova de um rascunho que herda `lastSaved` sem Salvar mapa não pode trocar a geometria vinculada à versão.
async function forkSaved(d: Draft, secret: boolean, savedAt?: string, audited = true) {
    const latest = await Versions.findOne({ campaignId: id, id: d.id }).sort({ revision: -1 }).lean().orFail()
    const fork = String(new mongoose.Types.ObjectId()),
        graph = structuredClone(latest.data.lastSaved!.graph)
    graph.doors[0].secret = secret
    const content = { ...latest.data.lastSaved!, graph }
    // Revisão 0 aprovada e ainda não salva; a revisão 1 é o Salvar mapa (pré-condição e resultado de `save`).
    const approved = { ...latest.data, id: fork, revision: 0, current: content, accepted: content }
    delete approved.saved
    delete approved.lastSaved
    delete approved.savedAt
    const data = { ...approved, revision: 1, saved: 1, lastSaved: content }
    if (savedAt) data.savedAt = savedAt
    // Assinatura real da rota para um Salvar mapa com corpo não vazio, enviado por um cliente da API.
    const signature = createHash("sha256").update(JSON.stringify([fork, "save", 0, 1, { origem: "biblioteca" }])).digest("hex")
    const base = { campaignId: id, owner: latest.owner, id: fork, signature },
        operation = crypto.randomUUID()
    await Versions.create({ ...base, revision: 0, operation: crypto.randomUUID(), data: approved })
    await Versions.create({ ...base, revision: 1, operation, data })
    // Sem auditoria: a revisão foi persistida e a gravação do registro falhou (`recordAudit` não propaga o erro).
    if (!audited) return
    await AuditLog.create({
        action: "ATUALIZAR",
        collectionName: "Battlemap",
        documentId: fork,
        userId: latest.owner,
        details: { depois: { campaignId: id, operation, action: "save", revision: 1 } },
    })
}
async function sceneDoorSecret(d: Draft) {
    const created = await sceneCall("POST", [], 0, { name: `Cena ${crypto.randomUUID()}`, mapId: d.mapId, mapVersionId: d.versionId })
    expect(created.status).toBe(201)
    const { id: sceneId } = (await created.json()).data
    return (await Barriers.findOne({ campaignId: id, sceneId }).orFail()).draft!.doors[0].secret
}
it("vale o último Salvar mapa da versão mesmo depois de editar sem salvar um rascunho mais antigo", async () => {
    const a = await correctedMap()
    expect(a.current.graph.doors[0].secret).toBe(true)
    await new Promise((r) => setTimeout(r, 5))
    await forkSaved(a, false, new Date().toISOString())
    expect(await sceneDoorSecret(a)).toBe(false)
    await new Promise((r) => setTimeout(r, 5))
    // Volta ao rascunho A e guarda um ajuste sem Salvar mapa: o documento dele fica mais recente.
    const edited = await update(a, "edit", { graph: a.current.graph, lights: [], resolved: a.current.issues.map((i) => i.key) })
    expect(edited.savedAt).toBe(a.savedAt)
    expect(await sceneDoorSecret(a)).toBe(false)
})
it("rascunhos legados sem savedAt usam a revisão que de fato salvou, não a última herdeira", async () => {
    const a = await correctedMap()
    await Versions.updateMany({ campaignId: id }, { $unset: { "data.savedAt": 1 } })
    await new Promise((r) => setTimeout(r, 5))
    await forkSaved(a, false)
    await new Promise((r) => setTimeout(r, 5))
    const latest = await Versions.findOne({ campaignId: id, id: a.id }).sort({ revision: -1 }).lean().orFail()
    await update(latest.data, "edit", { graph: a.current.graph, lights: [], resolved: a.current.issues.map((i) => i.key) })
    await Versions.updateMany({ campaignId: id }, { $unset: { "data.savedAt": 1 } })
    expect(await sceneDoorSecret(a)).toBe(false)
    // Descartar no rascunho A volta ao conteúdo salvo e marca `saved`, mas não é um novo salvamento.
    const edited = await Versions.findOne({ campaignId: id, id: a.id }).sort({ revision: -1 }).lean().orFail()
    const changed = structuredClone(edited.data.current.graph)
    changed.doors[0].locked = !changed.doors[0].locked
    const dirty = await update(edited.data, "edit", { graph: changed, lights: [], resolved: a.current.issues.map((i) => i.key) })
    const discarded = await update(dirty, "discard")
    expect(discarded.saved).toBe(discarded.revision)
    await Versions.updateMany({ campaignId: id }, { $unset: { "data.savedAt": 1 } })
    expect(await sceneDoorSecret(a)).toBe(false)
})
// POST sem corpo: a rota assina com `null` e o comando Salvar mapa ignora o corpo.
function bare(d: Draft, cmd: string) {
    return data(
        GET(
            new NextRequest("http://localhost/", {
                method: "POST",
                headers: { "X-Operation": crypto.randomUUID(), "X-Access-Version": "1", "If-Match": String(d.revision) },
            }),
            { params: Promise.resolve({ id, path: [d.id, cmd] }) },
        ),
    )
}
it.each([
    ["corpo {}", (d: Draft) => update(d, "save")],
    ["sem corpo", (d: Draft) => bare(d, "save")],
    ["corpo qualquer", (d: Draft) => update(d, "save", { qualquer: 1 })],
])("rascunhos legados: salvar A de novo com o mesmo conteúdo (%s), depois de B, volta a valer A", async (_, resave) => {
    const a = await correctedMap()
    await new Promise((r) => setTimeout(r, 5))
    await forkSaved(a, false)
    await Versions.updateMany({ campaignId: id }, { $unset: { "data.savedAt": 1 } })
    expect(await sceneDoorSecret(a)).toBe(false)
    await new Promise((r) => setTimeout(r, 5))
    const resaved = await resave(a)
    expect(JSON.stringify(resaved.lastSaved)).toBe(JSON.stringify(a.lastSaved))
    await Versions.updateMany({ campaignId: id }, { $unset: { "data.savedAt": 1 } })
    expect(await sceneDoorSecret(a)).toBe(true)
})
it("rascunhos legados: salvar A de novo após B normalizando uma aprovação anterior ao DND-115 mantém a geometria de A", async () => {
    const a = await correctedMap()
    await new Promise((r) => setTimeout(r, 5))
    await forkSaved(a, false)
    await new Promise((r) => setTimeout(r, 5))
    // Aprovação legada: `checked` sem `approval`. `save` a normaliza e grava `lastSaved` diferente do `current` anterior.
    await Versions.updateOne({ id: a.id, revision: a.revision }, { $unset: { "data.current.approval": 1, "data.accepted.approval": 1 } })
    const legacy = await data(call(a.id))
    expect(legacy.current.approval).toBeUndefined()
    const saved = await update(legacy, "save")
    expect(saved.lastSaved?.approval).toBeDefined()
    expect(saved.versionId).toBe(a.versionId)
    await Versions.updateMany({ campaignId: id }, { $unset: { "data.savedAt": 1 } })
    expect(await sceneDoorSecret(a)).toBe(true)
})
it("rascunhos legados sem auditoria: o primeiro Salvar mapa com corpo não vazio prova-se por criar lastSaved", async () => {
    const a = await correctedMap()
    await new Promise((r) => setTimeout(r, 5))
    await forkSaved(a, false)
    await new Promise((r) => setTimeout(r, 5))
    await forkSaved(a, true, undefined, false)
    await Versions.updateMany({ campaignId: id }, { $unset: { "data.savedAt": 1 } })
    expect(await sceneDoorSecret(a)).toBe(true)
})
it("rascunhos legados: descartar com JSON não vazio num A já salvo, depois de B, mantém B", async () => {
    const a = await correctedMap()
    await new Promise((r) => setTimeout(r, 5))
    await forkSaved(a, false)
    await new Promise((r) => setTimeout(r, 5))
    const d = await update(a, "discard", { motivo: "cliente da API" })
    expect(d.saved).toBe(d.revision)
    expect(JSON.stringify(d.lastSaved)).toBe(JSON.stringify(a.lastSaved))
    await Versions.updateMany({ campaignId: id }, { $unset: { "data.savedAt": 1 } })
    expect(await sceneDoorSecret(a)).toBe(false)
})
it("rascunhos legados sem auditoria: só a assinatura do Salvar mapa prova o salvamento", async () => {
    const a = await correctedMap()
    await new Promise((r) => setTimeout(r, 5))
    await forkSaved(a, false)
    await new Promise((r) => setTimeout(r, 5))
    const discarded = await update(a, "discard")
    await AuditLog.deleteMany({ documentId: a.id })
    await Versions.updateMany({ campaignId: id }, { $unset: { "data.savedAt": 1 } })
    expect(await sceneDoorSecret(a)).toBe(false)
    await new Promise((r) => setTimeout(r, 5))
    await update(discarded, "save")
    await AuditLog.deleteMany({ documentId: a.id })
    await Versions.updateMany({ campaignId: id }, { $unset: { "data.savedAt": 1 } })
    expect(await sceneDoorSecret(a)).toBe(true)
})
it("rascunhos legados: descartes em A, com ou sem corpo, não contam como salvamento", async () => {
    const a = await correctedMap()
    await new Promise((r) => setTimeout(r, 5))
    await forkSaved(a, false)
    await new Promise((r) => setTimeout(r, 5))
    // Descarte sem efeito num rascunho já salvo: mesmo estado de um novo salvamento, separado pela assinatura.
    let d = await bare(a, "discard")
    expect(d.saved).toBe(d.revision)
    d = await update(d, "discard")
    // Descarte de uma edição pendente, com corpo qualquer: separado pelo estado anterior.
    const changed = structuredClone(a.current.graph)
    changed.doors[0].locked = !changed.doors[0].locked
    const dirty = await update(d, "edit", { graph: changed, lights: [], resolved: a.current.issues.map((i) => i.key) })
    expect((await update(dirty, "discard", { qualquer: 1 })).saved).toBe(dirty.revision + 1)
    await Versions.updateMany({ campaignId: id }, { $unset: { "data.savedAt": 1 } })
    expect(await sceneDoorSecret(a)).toBe(false)
})
it("porta aprovada ausente na cena liga a recuperação e entra na parede existente sem mexer nas outras portas", async () => {
    const d = await correctedMap()
    const scene = await Scenes.create({ campaignId: id, mapId: d.mapId, mapVersionId: d.versionId, grid: d.grid, name: "Sem porta", revision: 1 })
    const sceneId = String(scene._id),
        scope = { campaignId: id, sceneId }
    const live = structuredClone(d.current.graph)
    live.doors = []
    await Barriers.create({ ...scope, stamp: "sem-porta", live })
    expect((await (await prep(sceneId, 1)).json()).data.battlemap).toBe(true)
    expect((await prep(sceneId, 1, { action: "battlemap", stamp: "sem-porta" })).status).toBe(200)
    const row = await Barriers.findOne(scope).orFail()
    expect(row.draft!.walls.map((w) => w.id)).toEqual(live.walls.map((w) => w.id))
    expect(row.draft!.doors).toHaveLength(1)
    expect(row.draft!.doors[0]).toMatchObject({ wall: d.current.graph.doors[0].wall, secret: true, start: 0.25, end: 0.75 })
    expect((await (await prep(sceneId, 2)).json()).data.battlemap).toBeUndefined()
})
it("porta já editada na cena conserva o estado e um vão sobreposto diferente é conflito", async () => {
    const d = await correctedMap()
    const scene = await Scenes.create({ campaignId: id, mapId: d.mapId, mapVersionId: d.versionId, grid: d.grid, name: "Editada", revision: 1 })
    const sceneId = String(scene._id),
        scope = { campaignId: id, sceneId }
    const live = structuredClone(d.current.graph)
    Object.assign(live.doors[0], { secret: false, open: true })
    await Barriers.create({ ...scope, stamp: "editada", live })
    expect((await (await prep(sceneId, 1)).json()).data.battlemap).toBeUndefined()
    Object.assign(live.doors[0], { start: 0.5, end: 0.9 })
    await Barriers.updateOne(scope, { $set: { live } })
    expect((await (await prep(sceneId, 1)).json()).data.battlemap).toBe(true)
    const r = await prep(sceneId, 1, { action: "battlemap", stamp: "editada" })
    expect(r.status).toBe(409)
    expect((await Barriers.findOne(scope).orFail()).draft).toBeUndefined()
})
it.each([
    ["parede comum no lugar da beirada do abismo", false],
    ["beirada no lugar da parede", true],
])("%s: o botão aparece, e trazer as paredes do battlemap é conflito mesmo com outra parede nova", async (_name, edge) => {
    const d = await correctedMap(),
        latest = await Versions.findOne({ campaignId: id, id: d.id }).sort({ revision: -1 }).orFail(),
        saved = structuredClone(d.current.graph),
        live = structuredClone(saved)
    const wall = saved.walls.findIndex((w) => !saved.doors.some((o) => o.wall === w.id))
    ;(edge ? live : saved).walls[wall]!.void = true
    await Versions.updateOne({ _id: latest._id }, { $set: { "data.lastSaved.graph": saved } })
    const scene = await Scenes.create({ campaignId: id, mapId: d.mapId, mapVersionId: d.versionId, grid: d.grid, name: "Abismo", revision: 1 })
    const sceneId = String(scene._id),
        scope = { campaignId: id, sceneId }
    await Barriers.create({ ...scope, stamp: "abismo", live })
    const available = async () => (await (await prep(sceneId, 1)).json()).data.battlemap
    expect(await available()).toBe(true)
    // Com uma parede a menos na cena, a importação teria o que acrescentar.
    const other = live.walls.findIndex((w, i) => i !== wall && !live.doors.some((o) => o.wall === w.id))
    await Barriers.updateOne(scope, { $set: { live: { ...live, walls: live.walls.filter((_, i) => i !== other) } } })
    const refused = await prep(sceneId, 1, { action: "battlemap", stamp: "abismo" })
    expect(refused.status).toBe(409)
    expect(await refused.text()).toContain("conflitos")
    expect((await Barriers.findOne(scope).orFail()).draft).toBeUndefined()
    // Iguais dos dois lados, só entra a parede que faltava.
    await Barriers.updateOne(scope, { $set: { live: { ...saved, walls: saved.walls.filter((_, i) => i !== other) } } })
    expect((await prep(sceneId, 1, { action: "battlemap", stamp: "abismo" })).status).toBe(200)
    const { draft } = await Barriers.findOne(scope).orFail()
    expect(draft!.walls).toHaveLength(saved.walls.length)
    expect(draft!.walls.filter((w) => w.void)).toHaveLength(edge ? 0 : 1)
})
it("o resumo do descarte informa mapa restaurado, perdas, histórico e o que continua publicado", async () => {
    const d = await correctedMap()
    const other = await Maps.create({ campaignId: id, operation: crypto.randomUUID(), createdBy: "owner", status: "active", name: "Praça", revision: 1 })
    const version = await MapVersions.create({
        campaignId: id,
        operation: crypto.randomUUID(),
        createdBy: "owner",
        mapId: String(other._id),
        assetId: d.current.asset,
        version: 1,
        grid: d.grid,
        calibrated: true,
    })
    other.currentVersionId = String(version._id)
    await other.save()
    const scene = await Scenes.create({
        campaignId: id,
        mapId: String(other._id),
        mapVersionId: String(version._id),
        grid: d.grid,
        name: "Troca",
        revision: 1,
    })
    const sceneId = String(scene._id),
        scope = { campaignId: id, sceneId }
    const manual = emptyGraph()
    append(manual, { a: { x: 700, y: 700 }, b: { x: 800, y: 700 } })
    await Barriers.create({ ...scope, stamp: "manual", live: manual })
    await update(d, "apply", { name: "Troca", sceneId, revision: 1, stamp: "manual", replace: true })
    const view = (await (await prep(sceneId, 2)).json()).data
    expect(view.pendingMap).toBe(true)
    expect(view.discard).toEqual({
        walls: d.current.graph.walls.length + 1,
        doors: d.current.graph.doors.length,
        published: { walls: 1, doors: 0 },
        history: 1,
        map: { from: "Cripta · v1", to: "Praça · v1" },
    })
    m.actor = "player"
    expect(JSON.stringify(await (await prep(sceneId, 2)).json())).not.toContain("Cripta")
    m.actor = "owner"
    // Iluminação e permissão de portas ajustadas só na preparação também voltam ao valor publicado.
    expect((await prep(sceneId, 2, { action: "replace", stamp: view.stamp, graph: { ...view.graph, enabled: true } })).status).toBe(200)
    // A iluminação privada chega pelo comando `ambient` da rota de visão; aqui ela é gravada direto no rascunho.
    await Barriers.updateOne(scope, {
        $set: { "draft.ambient": { level: "dark", shared: true, color: "#112233", intensity: 0.4, persistent: true } },
    })
    const after = (await (await prep(sceneId, 2)).json()).data
    expect(after.discard.settings).toEqual([
        { label: "Luz ambiente", from: "escuridão", to: "luz plena" },
        { label: "Intensidade da luz", from: "40%", to: "100%" },
        { label: "Cor ambiente", from: "#112233", to: "#ffffff" },
        { label: "Visão compartilhada", from: "sim", to: "não" },
        { label: "Exploração persistente", from: "sim", to: "não" },
        { label: "Jogadores abrem e fecham portas", from: "sim", to: "não" },
    ])
    const current = (await Scenes.findById(sceneId).lean().orFail()).revision
    expect((await prep(sceneId, current, { action: "discard", stamp: after.stamp })).status).toBe(200)
    const row = await Barriers.findOne(scope).orFail()
    expect(row.draft).toBeUndefined()
    expect(row.live.enabled).toBe(false)
    expect(row.live.ambient).toBeUndefined()
    const restored = (await (await prep(sceneId, (await Scenes.findById(sceneId).lean().orFail()).revision)).json()).data
    expect(restored).toMatchObject({ enabled: false })
    expect(restored.graph.ambient).toBeUndefined()
    expect(restored.discard).toBeUndefined()
})
