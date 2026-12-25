import { NextRequest } from "next/server"
import sharp from "sharp"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { StreamCall } from "./scene-prep/types"
import { GET as scenes } from "@/app/api/campaigns/[id]/scenes/[[...path]]/route"
import { setWallKind, wallKind } from "@/features/campaigns/barriers/geometry"
import { drawWalls } from "@/features/campaigns/barriers/graph"
import { WALL_REVIEW_FAILURES, WALL_REVIEW_STALE, type WallReviewDto } from "@/features/campaigns/barriers/review"
import { emptyGraph, type Graph } from "@/features/campaigns/barriers/schema"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { CampaignModel } from "@/features/campaigns/models"
import { Barriers } from "@/features/campaigns/models/barriers"
import { Versions } from "@/features/campaigns/models/battlemaps"
import { CampaignPlans, CampaignPlanVersions } from "@/features/campaigns/models/plan"
import { Scenes } from "@/features/campaigns/models/scenes"
import { sessionBlocks, sessionPreps, sessionVersions, type SessionBlockDoc } from "@/features/campaigns/models/session-prep"
import { Changes, TableOps } from "@/features/campaigns/models/table-operations"
import { wallReviews } from "@/features/campaigns/models/wall-review"
import { route as barriers } from "@/features/campaigns/server/barriers"
import { command } from "@/features/campaigns/server/battlemaps/command"
import { loadMaster } from "@/features/campaigns/server/materials/access"
import { actor } from "@/features/campaigns/server/media/access"
import { editPlan } from "@/features/campaigns/server/plan/plan"
import { commandBlock } from "@/features/campaigns/server/session-prep/edit"
import { expireWallReviews } from "@/features/campaigns/server/wall-review/expire"
import { wallReviewRoute } from "@/features/campaigns/server/wall-review/route"
import { settleWallReviews } from "@/features/campaigns/server/wall-review/service"
import { add, P, plan } from "./plan/build"
import { seedMap, seedScene } from "./scene-fixture"
import { op, read, setupWorld, world, type Handler } from "./world/fixture"
import { audit, publish, state, storage, U } from "./world/mocks"

const ai = vi.hoisted(() => ({ available: true, generate: vi.fn() }))
/** Quem perdeu o vínculo ou a permissão no meio da análise. */
const revoked = vi.hoisted(() => new Set<string>())
/** O que outra aba confirma logo depois que a próxima transação do mestre abre a foto do banco. */
const race = vi.hoisted(() => ({ meanwhile: null as (() => Promise<unknown>) | null }))
vi.mock("@/features/campaigns/server/access", async (original) => {
    const real = await original<typeof import("@/features/campaigns/server/access")>()
    return {
        ...real,
        requireCampaignOwner: async (...args: Parameters<typeof real.requireCampaignOwner>) => {
            const campaign = await real.requireCampaignOwner(...args),
                { meanwhile } = race
            if (args[2] && meanwhile) {
                race.meanwhile = null
                await meanwhile()
            }
            return campaign
        },
    }
})
vi.mock("@/lib/db", async () => (await import("./world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("./world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("./world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("./world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("./world/mocks")).actor)
vi.mock("@/features/hocuspocus/server/controller", () => ({ controller: vi.fn() }))
vi.mock("@/lib/ai/stream", () => ({ generateAiText: ai.generate }))
vi.mock("@/features/ai/server/battlemaps", () => ({ loadBattlemap: async () => ({ settings: { vision: { enabled: true, provider: "openai", model: "visao", instructions: "Responda com coordenadas." } } }) }))
vi.mock("@/features/ai/server/settings", async (original) => ({ ...(await original<object>()), availability: async () => ({ available: ai.available, reason: null }) }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values((await import("./world/mocks")).U).filter((id) => !revoked.has(id)) }))

setupWorld()
const box = (x: number, y: number) => [[x, y], [x + 100, y], [x + 100, y + 100], [x, y + 100], [x, y]].map(([x, y]) => ({ x: x!, y: y! }))
/** Dois celeiros e uma estalagem, todos com parede comum: 12 trechos. */
function village(): Graph {
    const g = { ...emptyGraph(), enabled: true }
    for (const x of [20, 220, 420]) drawWalls(g, box(x, 60), op)
    g.doors.push({ id: op(), wall: g.walls[8]!.id, start: 0.2, end: 0.6, open: false, locked: false, secret: false, revision: 0 })
    return g
}
const barns = { changes: [{ walls: ["c1"], to: "invisible", building: "Celeiro oeste", reason: "Telhado de palha.", sure: true }, { walls: ["c2"], to: "invisible", building: "Celeiro leste", reason: "Telhado de telha.", sure: false }] }
const answers = (value: unknown) =>
    ai.generate.mockImplementation(async ({ dispatch }: StreamCall) => {
        await dispatch()
        return { text: typeof value === "string" ? value : JSON.stringify(value) }
    })
/** Segura a resposta da IA depois do envio, até o teste soltar. */
function hold() {
    const gate = { sent: Promise.withResolvers<void>(), free: Promise.withResolvers<void>() }
    ai.generate.mockImplementation(async ({ dispatch, signal }: StreamCall) => {
        await dispatch()
        gate.sent.resolve()
        await Promise.race([gate.free.promise, new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("parou"))))])
        return { text: JSON.stringify(barns) }
    })
    return gate
}

const forget = () => Promise.all([wallReviews(), sessionBlocks(), sessionPreps(), sessionVersions()].map((rows) => rows.deleteMany({})).concat([CampaignPlans, CampaignPlanVersions, Versions].map((rows) => rows.collection.deleteMany({}))))

let scene: Awaited<ReturnType<typeof seedScene>>, graph: Graph, art: Buffer
beforeEach(async () => {
    ai.available = true
    revoked.clear()
    race.meanwhile = null
    ai.generate.mockReset()
    answers(barns)
    await forget()
    art ??= await sharp({ create: { width: 640, height: 480, channels: 3, background: "#7a9a5a" } }).png().toBuffer()
    storage.getFileObject.mockImplementation(async () => ({ contentType: "image/png", body: new Response(new Uint8Array(art)).body }) as never)
    scene = await seedScene(world.id, "Vila")
    graph = village()
    await Barriers.create({ campaignId: world.id, sceneId: scene.id, live: graph, stamp: op() })
})

type Options = { as?: string; operation?: string; status?: number; sceneId?: string; campaign?: string; access?: number }
function call(action: string, body?: object, { as = U.gm, operation = op(), status, sceneId = scene.id, campaign = world.id, access = 1 }: Options = {}) {
    state.user = as
    const req = new NextRequest("http://localhost/", {
        method: action ? "POST" : "GET",
        body: body && JSON.stringify(body),
        headers: { "Content-Type": "application/json", "X-Operation": operation, "X-Access-Version": String(access) },
    })
    return read((wallReviewRoute as unknown as Handler)(req, { params: Promise.resolve({ id: campaign, sceneId, path: action ? [action] : undefined }) as unknown as Promise<{ id: string }> }), status ?? (action === "start" ? 202 : 200))
}
const load = (options?: Options) => call("", undefined, options) as Promise<WallReviewDto>
const reviewed = async () => {
    await call("start", {})
    await settleWallReviews()
    return load()
}
const wallsOf = (dto: WallReviewDto, group?: number) => dto.proposal!.groups.filter((_, i) => group === undefined || i === group).flatMap((row) => row.walls.map((wall) => wall.id))
const apply = (dto: WallReviewDto, walls = wallsOf(dto), options?: Options) => call("apply", { review: dto.proposal!.id, walls, onTable: dto.proposal!.onTable }, options)
const row = () => Barriers.findOne({ campaignId: world.id, sceneId: scene.id }).lean().orFail()
const kinds = (g: Graph) => g.walls.map(wallKind)
const barnsClear = [...Array(8).fill("clear"), ...Array(4).fill("solid")]
async function activate(sceneId = scene.id) {
    state.user = U.gm
    const { revision } = await Scenes.findById(sceneId).lean().orFail(),
        version = (await CampaignModel.findById(world.id).lean().orFail()).table?.version ?? 0
    const req = new NextRequest("http://localhost/", { method: "POST", headers: { "X-Operation": op(), "If-Match": String(revision), "X-Table-Version": String(version) } })
    await read(scenes(req, { params: Promise.resolve({ id: world.id, path: [sceneId, "activate"] }) }))
}
const edit = (change: (g: Graph) => void) => {
    const next = structuredClone(graph)
    change(next)
    return Barriers.updateOne({ campaignId: world.id, sceneId: scene.id }, { $set: { live: next, stamp: op() } })
}
/** O roteiro com uma cena ligada a esta e outra que não é daqui. */
async function writeScript() {
    const content = plan(
        add("Capítulo", "chapter"),
        add("Noite", "session", "Capítulo"),
        add("A vila", "scene", "Noite", { summary: "Entra-se na cervejaria; os celeiros só aparecem pelo telhado.", sceneId: scene.id }),
        add("Outro lugar", "scene", "Noite", { summary: "LUGAR-DE-OUTRO-MAPA" }),
    )
    await CampaignPlans.create({ campaignId: world.id, ...content, revision: 1, editedAt: new Date(), updatedBy: U.gm })
    const block = (name: string, content: object) => ({ _id: P(name), campaignId: world.id, sessionId: null, sceneId: P("A vila"), order: 0, content, trace: [], alerts: [], edited: false, locked: false, removed: false, suggestion: null, revision: 1, updatedAt: 0 }) as unknown as SessionBlockDoc
    await sessionBlocks().insertMany([block("lido", { kind: "aloud", title: "", text: "Palha cobre os celeiros." }), block("nota", { kind: "notes", title: "", text: "SEGREDO-DO-MESTRE" })])
}
const summarize = (title: string, summary: string) => CampaignPlans.updateOne({ campaignId: world.id, "nodes.title": title }, { $set: { "nodes.$.summary": summary } }).then((done) => expect(done.modifiedCount).toBe(1))
const rewrite = (name: string, text: string) => sessionBlocks().updateOne({ _id: P(name) }, { $set: { "content.text": text } }).then((done) => expect(done.modifiedCount).toBe(1))
/** As mesmas mudanças pelos caminhos de verdade, como em outra aba. */
const INSIDE = "Os celeiros são jogáveis por dentro."
const planEdit = async (commands: Parameters<typeof editPlan>[4]) => editPlan(world.id, U.gm, (await CampaignPlans.findOne({ campaignId: world.id }).lean())?.revision ?? 0, op(), commands)
const blockEdit = async () => commandBlock(await loadMaster(world.id, U.gm), P("Noite"), P("lido"), (await sessionBlocks().findOne({ _id: P("lido") }))!.revision, { type: "edit", content: { kind: "aloud", title: "", text: INSIDE } })
const MAP = op()
/** A planta que o Battlemaps salvou para o mapa da cena. */
async function savedPlan() {
    const { insertedId } = await Versions.collection.insertOne({ campaignId: world.id, owner: U.gm, id: MAP, revision: 1, operation: op(), signature: "", data: { id: MAP, revision: 1, current: {}, versionId: scene.mapVersionId, settings: { columns: 9, rows: 6, description: "Vila com dois celeiros." }, grid: initialGrid, lastSaved: { asset: scene.assetId, plan: { rooms: [], openings: [], lights: [] } } } })
    return (description: string) => Versions.collection.updateOne({ _id: insertedId }, { $set: { "data.settings.description": description } })
}

describe("pedir a revisão", () => {
    it("uma chamada, com a arte limpa e a numerada, e nenhum identificador interno", async () => {
        const dto = await reviewed()
        expect(ai.generate).toHaveBeenCalledOnce()
        const { prompt, instructions, messages, consumption, consumptionKey, endUser } = ai.generate.mock.calls[0]![0]
        expect(messages[0].content.filter((part: { type: string }) => part.type === "image")).toHaveLength(2)
        expect(prompt).toContain("c3 common")
        expect(prompt).toContain("porta")
        expect(prompt).not.toMatch(/[0-9a-f]{24}|[0-9a-f]{8}-[0-9a-f]{4}/)
        expect(instructions).not.toContain("coordenadas")
        expect(consumption).toEqual({ origin: "campaign-battlemap-walls", subject: world.id })
        expect(consumptionKey).toContain("wall-review:")
        expect(JSON.stringify(endUser)).toContain(U.gm)
        expect(dto).toMatchObject({ blocked: null, running: null, failure: null, proposal: { stale: false, onTable: false } })
        expect(dto.proposal!.groups.map((group) => [group.name, group.walls.length, group.walls[0]!.check])).toEqual([["Celeiro oeste", 4, undefined], ["Celeiro leste", 4, "doubt"]])
        // Só propõe: a cena continua igual.
        expect(kinds((await row()).live)).toEqual(Array(12).fill("solid"))
        expect((await row()).draft).toBeUndefined()
    })
    it("num mapa importado, sem planta, a descrição do roteiro ligado chega à IA", async () => {
        await reviewed()
        expect(ai.generate.mock.calls[0]![0].prompt).not.toContain("<CENA>")
        await writeScript()
        await reviewed()
        const { prompt, messages } = ai.generate.mock.calls[1]![0]
        const [, script = ""] = /<CENA>([\s\S]*)<\/CENA>/.exec(prompt) ?? []
        expect(script).toContain("os celeiros só aparecem pelo telhado")
        expect(script).toContain("Palha cobre os celeiros.")
        expect(prompt).not.toContain("<PLANTA")
        expect(prompt).not.toMatch(/LUGAR-DE-OUTRO-MAPA|SEGREDO-DO-MESTRE|[0-9a-f]{24}|[0-9a-f]{8}-[0-9a-f]{4}/)
        expect(messages[0].content[0].text).toBe(prompt)
    })
    it("repetir o pedido ou pedir de outra janela não paga outra chamada", async () => {
        const gate = hold(),
            operation = op()
        await call("start", {}, { operation })
        await gate.sent.promise
        await call("start", {}, { operation })
        expect((await call("start", {}, { status: 409 })).code).toBe("WALL_REVIEW_RUNNING")
        expect((await load()).running).toBe(operation)
        gate.free.resolve()
        await settleWallReviews()
        await call("start", {}, { operation })
        await settleWallReviews()
        expect(ai.generate).toHaveBeenCalledOnce()
        expect((await load()).proposal!.id).toBe(operation)
    })
    it("sem modelo ou sem paredes, explica o motivo e não chama a IA", async () => {
        ai.available = false
        expect((await load()).blocked).toBe(WALL_REVIEW_FAILURES.unavailable)
        await call("start", {}, { status: 409 })
        ai.available = true
        await edit((g) => Object.assign(g, { walls: [], doors: [], vertices: [] }))
        expect((await load()).blocked).toContain("não tem paredes")
        await call("start", {}, { status: 409 })
        expect(ai.generate).not.toHaveBeenCalled()
    })
    it.each([
        ["as paredes mudam", () => edit((g) => void g.vertices[0]!.x++)],
        ["o roteiro muda", () => summarize("A vila", "Os celeiros são jogáveis por dentro.")],
    ])("%s antes do envio: nada é cobrado", async (_, change) => {
        await writeScript()
        ai.generate.mockImplementation(async ({ dispatch }: StreamCall) => {
            await change()
            await dispatch()
            throw new Error("não devia enviar")
        })
        expect(await reviewed()).toMatchObject({ failure: WALL_REVIEW_FAILURES.changed, proposal: null })
    })
    it("resposta inválida e erro do provedor viram falha legível, sem repetir", async () => {
        answers("não sei")
        expect((await reviewed()).failure).toBe(WALL_REVIEW_FAILURES.answer)
        ai.generate.mockImplementation(async ({ dispatch }: StreamCall) => {
            await dispatch()
            throw new Error("sk-segredo do provedor")
        })
        const dto = await reviewed()
        expect(dto.failure).toBe(WALL_REVIEW_FAILURES.failed)
        expect(JSON.stringify(dto)).not.toContain("sk-segredo")
        expect(ai.generate).toHaveBeenCalledTimes(2)
    })
    it("lista vazia é uma revisão sem mudanças", async () => {
        answers({ changes: [] })
        expect((await reviewed()).proposal).toMatchObject({ groups: [], stale: false })
    })
    it("parar vale só para a revisão que o mestre viu e avisa que pode ter sido cobrada", async () => {
        const gate = hold(),
            operation = op()
        await call("start", {}, { operation })
        await gate.sent.promise
        await call("stop", {}, { operation: op() })
        expect((await load()).running).toBe(operation)
        expect(await call("stop", {}, { operation })).toMatchObject({ running: null, failure: WALL_REVIEW_FAILURES.stopped })
        await settleWallReviews()
        expect(await load()).toMatchObject({ failure: WALL_REVIEW_FAILURES.stopped, proposal: null })
    })
    it("o processo cai: a posse vence, vira falha e a chamada não se repete", async () => {
        for (const [sent, failure] of [[true, "interrupted"], [undefined, "lost"]] as const) {
            await wallReviews().deleteMany({})
            await wallReviews().insertOne({ _id: scene.id, campaignId: world.id, createdBy: U.gm, job: { operation: op(), signature: "x", ...(sent ? { sent } : {}), until: Date.now() - 1 }, operations: [], proposal: null, failure: null, createdAt: 0, updatedAt: 0 })
            expect(await expireWallReviews()).toBe(1)
            expect((await load()).failure).toBe(WALL_REVIEW_FAILURES[failure])
        }
        expect(ai.generate).not.toHaveBeenCalled()
    })
})

describe("aplicar", () => {
    it("na preparação, muda só os trechos aceitos, com desfazer, sem tocar no que está publicado", async () => {
        const dto = await reviewed()
        const before = await Scenes.findById(scene.id).lean().orFail()
        const reply = await apply(dto)
        expect(reply).toMatchObject({ proposal: null, sceneRevision: before.revision! + 1 })
        const now = await row()
        expect(kinds(now.draft!)).toEqual(barnsClear)
        expect(kinds(now.live)).toEqual(Array(12).fill("solid"))
        expect(now.draft!.vertices.map(({ id, x, y }) => ({ id, x, y }))).toEqual(graph.vertices.map(({ id, x, y }) => ({ id, x, y })))
        expect(now.draft!.doors).toMatchObject(graph.doors.map(({ id, start, end }) => ({ id, start, end })))
        // O desfazer do editor devolve as paredes de antes.
        const undo = await TableOps.findOne({ campaignId: world.id, state: "undo" }).lean().orFail()
        const req = new NextRequest("http://localhost/", { method: "POST", body: JSON.stringify({ action: "undo", operation: undo.operation, stamp: now.draftStamp }), headers: { "X-Operation": op(), "X-Access-Version": "1", "If-Match": String(reply.sceneRevision) } })
        await read(barriers(req, { params: Promise.resolve({ id: world.id, sceneId: scene.id, path: ["commands"] }) as never }))
        expect(kinds((await row()).draft!)).toEqual(Array(12).fill("solid"))
    })
    it("o que não foi marcado continua na proposta, que segue válida", async () => {
        const dto = await reviewed()
        const next = (await apply(dto, wallsOf(dto, 0))) as WallReviewDto
        expect(next.proposal).toMatchObject({ stale: false, groups: [{ name: "Celeiro leste" }] })
        await apply(next)
        expect(kinds((await row()).draft!)).toEqual(barnsClear)
    })
    it("repetir a mesma operação grava uma vez; com outro conteúdo, recusa", async () => {
        const dto = await reviewed(),
            operation = op()
        const first = await apply(dto, wallsOf(dto, 0), { operation })
        const again = await call("apply", { review: dto.proposal!.id, walls: wallsOf(dto, 0), onTable: false }, { operation })
        expect(again.sceneRevision).toBe(first.sceneRevision)
        expect(await Changes.countDocuments({ sceneId: scene.id })).toBe(1)
        await apply(dto, wallsOf(dto, 1), { operation, status: 409 })
    })
    it("recusa trecho que a IA não propôs", async () => {
        const dto = await reviewed()
        await apply(dto, [graph.walls[9]!.id], { status: 400 })
        expect((await row()).draft).toBeUndefined()
    })
    it("parede editada durante a análise: a proposta paga fica, mas não se aplica", async () => {
        const gate = hold()
        await call("start", {})
        await gate.sent.promise
        await edit((g) => setWallKind(g.walls[9]!, "clear"))
        gate.free.resolve()
        await settleWallReviews()
        const dto = await load()
        expect(dto.proposal!.stale).toBe(true)
        expect((await apply(dto, wallsOf(dto), { status: 409 })).code).toBe(WALL_REVIEW_STALE)
        expect((await row()).draft).toBeUndefined()
    })
    it.each([
        ["o resumo da cena", () => summarize("A vila", "Os celeiros são jogáveis por dentro.")],
        ["um trecho do roteiro", () => rewrite("lido", "Lá dentro, o piso dos celeiros está coberto de palha.")],
    ])("%s muda durante a análise: a proposta paga fica, mas não se aplica", async (_, change) => {
        await writeScript()
        const gate = hold()
        await call("start", {})
        await gate.sent.promise
        await change()
        gate.free.resolve()
        await settleWallReviews()
        const dto = await load()
        expect(wallsOf(dto)).toHaveLength(8)
        expect(dto.proposal!.stale).toBe(true)
        expect((await apply(dto, wallsOf(dto), { status: 409 })).code).toBe(WALL_REVIEW_STALE)
        const now = await row()
        expect(now.draft).toBeUndefined()
        expect(kinds(now.live)).toEqual(Array(12).fill("solid"))
    })
    it("o que não foi à IA não invalida; o roteiro mudado entre duas aplicações, sim", async () => {
        await writeScript()
        const dto = await reviewed()
        await summarize("Outro lugar", "Mudou.")
        await rewrite("nota", "Outra nota.")
        const next = (await apply(dto, wallsOf(dto, 0))) as WallReviewDto
        expect(next.proposal).toMatchObject({ stale: false, groups: [{ name: "Celeiro leste" }] })
        await summarize("A vila", "Os celeiros são jogáveis por dentro.")
        expect((await apply(next, wallsOf(next), { status: 409 })).code).toBe(WALL_REVIEW_STALE)
        expect(kinds((await row()).draft!)).toEqual([...Array(4).fill("clear"), ...Array(8).fill("solid")])
    })
    it("a descrição da planta que foi no pedido também invalida", async () => {
        const describePlan = await savedPlan()
        const dto = await reviewed()
        expect(ai.generate.mock.calls[0]![0].prompt).toContain("Vila com dois celeiros.")
        expect(dto.proposal!.stale).toBe(false)
        await describePlan("Vila com dois celeiros em que se entra.")
        expect((await load()).proposal!.stale).toBe(true)
        expect((await apply(dto, wallsOf(dto), { status: 409 })).code).toBe(WALL_REVIEW_STALE)
    })
    it.each<[string, () => Promise<unknown>, () => Promise<unknown>]>([
        ["o resumo da cena", writeScript, () => planEdit([{ type: "update", id: P("A vila"), changes: { summary: INSIDE } }])],
        ["um trecho do roteiro", () => writeScript().then(async () => commandBlock(await loadMaster(world.id, U.gm), P("Noite"), P("nota"), 1, { type: "lock", locked: true })), blockEdit],
        ["o primeiro trecho editado de uma sessão", writeScript, blockEdit],
        ["o primeiro plano da campanha", async () => {}, () => planEdit([
            { type: "add", id: P("Capítulo"), kind: "chapter", parentId: null, index: 0, changes: { title: "Capítulo" } },
            { type: "add", id: P("Noite"), kind: "session", parentId: P("Capítulo"), index: 0, changes: { title: "Noite" } },
            { type: "add", id: P("A vila"), kind: "scene", parentId: P("Noite"), index: 0, changes: { title: "A vila", summary: INSIDE, sceneId: scene.id } },
        ])],
        ["a descrição da planta", savedPlan, async () => command(await actor(world.id, U.gm), { id: MAP, cmd: "describe", revision: 1, accessVersion: 1, operation: op(), input: { description: INSIDE, style: "", environment: "outdoor" } })],
    ])("%s muda em outra aba com a aplicação já aberta: recusa e não grava nada", async (_, prepare, edited) => {
        await prepare()
        for (const onTable of [false, true]) {
            if (onTable) await activate()
            const dto = await reviewed()
            expect(dto.proposal).toMatchObject({ stale: false, onTable })
            const before = await row()
            const [changes, revision] = [await Changes.countDocuments(), (await Scenes.findById(scene.id).lean().orFail()).revision]
            race.meanwhile = edited
            expect((await apply(dto, wallsOf(dto), { status: 409 })).code).toBe(WALL_REVIEW_STALE)
            expect(race.meanwhile).toBeNull()
            expect(await row()).toEqual(before)
            expect([await Changes.countDocuments(), (await Scenes.findById(scene.id).lean().orFail()).revision]).toEqual([changes, revision])
            const next = await load()
            expect(next.proposal).toMatchObject({ id: dto.proposal!.id, stale: true })
            expect(wallsOf(next)).toEqual(wallsOf(dto))
            // A outra aba salvou: a próxima análise já lê o texto novo.
            await reviewed()
            expect(ai.generate.mock.lastCall![0].prompt).toContain(INSIDE)
            // Na mesa, a mesma corrida com o roteiro de antes.
            await forget()
            await prepare()
        }
    })
    it("uma edição do roteiro que não toca neste lugar não atrapalha a aplicação aberta", async () => {
        await writeScript()
        const dto = await reviewed()
        race.meanwhile = () => planEdit([{ type: "update", id: P("Outro lugar"), changes: { summary: "Mudou." } }])
        await apply(dto)
        expect(race.meanwhile).toBeNull()
        expect(kinds((await row()).draft!)).toEqual(barnsClear)
        expect(await Changes.countDocuments({ sceneId: scene.id })).toBe(1)
    })
    it("na mesa, vale na hora; a porta aberta por um jogador não invalida e continua aberta", async () => {
        await activate()
        const dto = await reviewed()
        expect(dto.proposal!.onTable).toBe(true)
        await Barriers.updateOne({ campaignId: world.id, sceneId: scene.id }, { $set: { "live.doors.0.open": true, stamp: op() } })
        const version = (await CampaignModel.findById(world.id).lean().orFail()).table!.version
        const reply = await apply(dto)
        expect(reply).not.toHaveProperty("sceneRevision")
        const now = await row()
        expect(kinds(now.live)).toEqual(barnsClear)
        expect(now.live.doors[0]!.open).toBe(true)
        expect(now.draft).toBeUndefined()
        expect((await CampaignModel.findById(world.id).lean().orFail()).table!.version).toBe(version)
        expect(await Changes.countDocuments({ sceneId: scene.id, version })).toBe(1)
    })
    it("a cena que entrou na mesa depois da análise pede nova confirmação", async () => {
        const dto = await reviewed()
        await activate()
        expect((await apply(dto, wallsOf(dto), { status: 409 })).code).toBe("SCENE_ON_TABLE")
        expect(kinds((await row()).live)).toEqual(Array(12).fill("solid"))
        const next = await load()
        expect(next.proposal).toMatchObject({ onTable: true, stale: false })
        await apply(next)
        expect(kinds((await row()).live)).toEqual(barnsClear)
    })
    it("um mapa guardado para depois não vai para a mesa nem entra na análise", async () => {
        await activate()
        const other = await seedMap(world.id, "Outro mapa")
        await Scenes.updateOne({ _id: scene.id }, { $set: { mapId: other.mapId, mapVersionId: other.mapVersionId, name: "Outro nome" } })
        const dto = await reviewed()
        expect(storage.getFileObject.mock.calls.map((args: unknown[]) => args[0])).toEqual(["secret/Mapa Vila"])
        await apply(dto)
        const table = (await CampaignModel.findById(world.id).lean().orFail()).table!
        expect(table.activeScene).toMatchObject({ mapId: scene.mapId, mapVersionId: scene.mapVersionId, name: "Vila" })
        expect(await Scenes.findById(scene.id).lean()).toMatchObject({ mapId: other.mapId, mapVersionId: other.mapVersionId, name: "Outro nome" })
    })
    it("descartar tira só a proposta que estava na tela", async () => {
        const dto = await reviewed()
        expect((await call("dismiss", { review: op() })).proposal).not.toBeNull()
        expect((await call("dismiss", { review: dto.proposal!.id })).proposal).toBeNull()
    })
})

describe("quem pode", () => {
    it("jogador, outra campanha e simulação não leem nem pedem", async () => {
        const dto = await reviewed()
        for (const action of ["", "start"]) await call(action, action ? {} : undefined, { as: U.A, status: 403 })
        await apply(dto, wallsOf(dto), { as: U.A, status: 403 })
        await load({ campaign: world.other, status: 404 })
        state.realUserId = U.admin
        await load({ status: 404 })
        expect(ai.generate).toHaveBeenCalledOnce()
    })
    it("campanha arquivada só lê, e um acesso que mudou recusa aplicar", async () => {
        const dto = await reviewed()
        await apply(dto, wallsOf(dto), { access: 9, status: 409 })
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        expect((await load()).blocked).toContain("arquivada")
        await call("start", {}, { status: 409 })
    })
    it("quem perde o acesso durante a análise não recebe a proposta", async () => {
        const gate = hold()
        await call("start", {})
        await gate.sent.promise
        revoked.add(U.gm)
        gate.free.resolve()
        await settleWallReviews()
        expect((await wallReviews().findOne({ _id: scene.id }))!.proposal).toBeNull()
    })
    it("auditoria e avisos levam só contagens e identificadores", async () => {
        await apply(await reviewed())
        const sent = JSON.stringify([audit.mock.calls, publish.mock.calls])
        expect(sent).toContain("revisão-aplicar")
        expect(sent).not.toMatch(/Celeiro|Telhado|seeThrough/)
    })
})
