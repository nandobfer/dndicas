import { beforeEach, describe, expect, it, vi } from "vitest"
import { CampaignPlans, CampaignPlanVersions } from "@/features/campaigns/models/plan"
import { playNotes, plays } from "@/features/campaigns/models/plays"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { routeRuns, sessionRoutes } from "@/features/campaigns/models/session-routes"
import type { AdaptBoard } from "@/features/campaigns/play/adapt"
import type { PlayDto } from "@/features/campaigns/play/dto"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { sessionRoutesRoute } from "@/features/campaigns/server/session-routes/route"
import type { SessionRoutesDto } from "@/features/campaigns/session-routes/dto"
import type { RouteCommand } from "@/features/campaigns/session-routes/schema"
import { NextRequest } from "next/server"
import { collect, outcomes } from "../../telemetry/signals"
import { add, nameOf, P, plan } from "../plan/build"
import { resetPreps } from "../session-prep/mocks"
import { block, clue, NIGHT, paces, TIMES, way } from "../session-routes/build"
import { addEntry, caller, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, U } from "../world/mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("../session-prep/mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../session-prep/mocks")).structurer)

setupWorld()

const api = caller("plays", playsRoute as unknown as Handler)
const routesApi = (action: string, body?: unknown, rev = 0) => {
    state.user = U.gm
    const req = new NextRequest(`http://localhost/api/campaigns/${world.id}/session-routes/${NIGHT}/${action}`, { method: body === undefined ? "GET" : "POST", body: body === undefined ? undefined : JSON.stringify(body), headers: { "Content-Type": "application/json", "If-Match": String(rev) } })
    return sessionRoutesRoute(req, { params: Promise.resolve({ id: world.id, sessionId: NIGHT, action: action ? [action] : undefined }) as unknown as Promise<{ id: string; sessionId: string }> })
}
const routes = () => read(routesApi("")) as Promise<SessionRoutesDto>
const edit = async (command: RouteCommand) => read(routesApi("edit", command, (await routes()).revision))
const start = () => read(api("", "POST", { sessionId: NIGHT }, { operation: op() }), 201) as Promise<PlayDto>
const load = (id: string) => read(api(id)) as Promise<PlayDto>
const board = (id: string) => read(api(`${id}/adapt`)) as Promise<AdaptBoard>
const send = (id: string, body: unknown, { status = 200, operation = op() } = {}) => read(api(`${id}/adapt`, "POST", body, { operation }), status) as Promise<PlayDto & { code: string; error: string }>
const mark = (id: string, name: string, value: "done" | "skipped") => read(api(`${id}/scenes/${P(name)}`, "POST", { mark: value, currentRevision: null }, { rev: 0 }))
const toHall = [{ id: P("carta"), sceneId: P("Salão") }]
const skip = [`skip:${P("Cripta")}`]
const moinho = { id: P("Moinho"), title: "O moinho", summary: "Um desvio.", text: "A roda gira sozinha.", minutes: 40, after: P("Salão"), involved: [], sceneId: null, imageId: null, locked: false }
const counted = () => outcomes("pacing.adapt")
/** O que a operação somou neste caso. */
const added = (before: Record<string, number>) => Object.fromEntries(Object.entries(counted()).flatMap(([key, value]) => (value === (before[key] ?? 0) ? [] : [[key, value - (before[key] ?? 0)]])))
let mira = ""

beforeEach(async () => {
    resetPreps()
    collect()
    await Promise.all([sessionRoutes().deleteMany({}), routeRuns().deleteMany({}), plays().deleteMany({}), playNotes().deleteMany({}), sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), sessionVersions().deleteMany({}), CampaignPlans.deleteMany({}), CampaignPlanVersions.deleteMany({})])
    mira = (await addEntry({ title: "Mira" })).id
    await CampaignPlans.create({
        campaignId: world.id,
        ...plan(add("Cap", "chapter"), add("Noite 1", "session", "Cap"), ...TIMES.map(([name]) => add(name, "scene", "Noite 1", name === "Salão" ? { involved: [mira] } : {}))),
        pacing: { minutes: 240, pace: "normal" }, revision: 1, editedAt: new Date(), updatedBy: U.gm,
    })
    await sessionBlocks().insertMany([...paces(), block("carta", "Cripta", 1, clue("A carta", { ways: [way("lareira"), way("Mira", null, { type: "entry", id: mira })] }))].map(({ id, ...rest }) => ({ _id: id, campaignId: world.id, updatedAt: 1, ...rest })) as never)
    publish.mockClear()
    audit.mockClear()
})

describe("aplicar", () => {
    it("grava uma versão nova só com o caminho mudado: a preparação, as marcas e o que não foi levado ficam como estavam", async () => {
        const { play } = await start()
        await mark(play.id, "Portão", "done")
        // Uma edição da preparação que o mestre ainda não levou para a partida.
        await sessionBlocks().updateOne({ _id: P("tempo Salão") }, { $set: { "content.minutes": 15 } })
        const before = await load(play.id)
        const [blocks, tries] = [await sessionBlocks().find({}).sort({ _id: 1 }).toArray(), counted()]
        const { basis, clues } = await board(play.id)
        expect(clues[0]!.known).toMatchObject([{ sceneId: P("Salão"), source: { id: mira } }])
        audit.mockClear()
        publish.mockClear()
        const operation = op()
        const dto = await send(play.id, { basis, choices: skip, clues: toHall }, { operation })
        expect(dto.versions).toHaveLength(2)
        expect(dto.script.route).toMatchObject({ key: "planned", adapted: true })
        expect(dto.script.route!.scenes.filter((scene) => scene.out).map((scene) => scene.title)).toEqual(["Cripta"])
        expect(dto.script.blocks.find((item) => item.id === P("carta"))).toMatchObject({ sceneId: P("Salão"), content: { ways: [{ text: "Por Mira." }] } })
        expect(dto.script.blocks.find((item) => item.id === P("tempo Salão"))!.content).toMatchObject({ minutes: 60 })
        expect(dto.state).toEqual(before.state)
        expect(dto.changed).toBe(true)
        expect(await sessionBlocks().find({}).sort({ _id: 1 }).toArray()).toEqual(blocks)
        expect((await routes()).chosen).toBe("planned")
        // Repetir o pedido cuja resposta se perdeu não faz de novo nem conta de novo.
        expect((await send(play.id, { basis, choices: skip, clues: toHall }, { operation })).versions).toHaveLength(2)
        expect(added(tries)).toEqual({ ok: 1 })
        expect(JSON.stringify(audit.mock.calls)).toContain("adaptar-restante")
        expect(JSON.stringify([audit.mock.calls, publish.mock.calls])).not.toMatch(/Cripta|A carta|Mira/)
        for (const [channels] of publish.mock.calls) expect(JSON.stringify(channels)).not.toMatch(new RegExp(`${U.A}|${U.B}`))
    })
    it("a cena nova do Estendido entra na partida e no plano, uma vez, e fora do Estendido a preparação não a usa", async () => {
        await edit({ type: "extra", route: "extended", extra: moinho })
        const { play } = await start()
        const { basis, options } = await board(play.id)
        expect(options.map((option) => option.id)).toContain(`extra:${P("Moinho")}`)
        const dto = await send(play.id, { basis, choices: [`extra:${P("Moinho")}`], clues: [] })
        expect(dto.script.scenes.map((scene) => scene.title)).toEqual(["Portão", "Salão", "O moinho", "Cripta", "Ritual"])
        expect(dto.script.route!.scenes.find((scene) => scene.id === P("Moinho"))).toMatchObject({ out: false, minutes: 40 })
        expect(dto.script.blocks.filter((item) => item.sceneId === P("Moinho"))).toHaveLength(2)
        expect((await CampaignPlans.findOne({ campaignId: world.id }).lean())!.nodes.filter((node) => node.id === P("Moinho"))).toHaveLength(1)
        const prepared = await routes()
        expect(prepared.chosen).toBe("planned")
        expect(prepared.routes.find((route) => route.key === "planned")!.scenes.find((scene) => scene.id === P("Moinho"))).toMatchObject({ out: true })
        expect((await board(play.id)).options.map((option) => option.id)).not.toContain(`extra:${P("Moinho")}`)
    })
    it("a falha ao criar a cena não deixa nada pela metade", async () => {
        await edit({ type: "extra", route: "extended", extra: moinho })
        const { play } = await start()
        const { basis } = await board(play.id)
        const content = async () => (await CampaignPlans.findOne({ campaignId: world.id }).lean())!.nodes
        const [nodes, versions, tries] = [await content(), await sessionVersions().countDocuments({}), counted()]
        // A última gravação falha: a cena já foi criada nesta transação.
        const fail = vi.spyOn(await import("@/features/campaigns/server/session-prep/versions"), "snapshotPrep").mockRejectedValue(new Error("disco"))
        await send(play.id, { basis, choices: [`extra:${P("Moinho")}`], clues: [] }, { status: 502 })
        expect(fail).toHaveBeenCalled()
        fail.mockRestore()
        expect(await content()).toEqual(nodes)
        expect((await load(play.id)).versions).toHaveLength(1)
        expect(await sessionVersions().countDocuments({})).toBe(versions)
        expect((await routes()).routes.find((route) => route.key === "extended")!.scenes.find((scene) => scene.id === P("Moinho"))).toMatchObject({ mode: "new", extra: { id: P("Moinho") } })
        expect(added(tries)).toEqual({ error: 1 })
    })
})

describe("sugestão vencida", () => {
    it.each([
        ["a cena mudou no roteiro", () => sessionBlocks().updateOne({ _id: P("tempo Cripta") }, { $set: { "content.minutes": 10 } })],
        ["a cena foi marcada na mesa", (id: string) => mark(id, "Portão", "done")],
        ["a pista foi encontrada", (id: string) => read(api(`${id}/clues/${P("carta")}`, "POST", { found: true, sceneId: null }, { rev: 0 }))],
        ["o caminho preparado mudou", () => edit({ type: "scene", route: "essential", id: P("Salão"), mode: "condense", minutes: 20, how: "", transition: "" })],
    ])("%s: recusa, não grava nada, e a conta nova vale", async (_, change) => {
        const { play } = await start()
        const { basis } = await board(play.id)
        await change(play.id)
        const [before, tries] = [await load(play.id), counted()]
        const operation = op()
        for (let i = 0; i < 2; i++) expect(await send(play.id, { basis, choices: skip, clues: toHall }, { status: 409, operation })).toMatchObject({ code: "ADAPT_STALE" })
        expect(added(tries)).toEqual({ conflict: 1 })
        const now = await load(play.id)
        expect([now.revision, now.versions, now.state]).toEqual([before.revision, before.versions, before.state])
        expect((await board(play.id)).basis).not.toBe(basis)
    })
    it("o relógio sozinho não vence a sugestão", async () => {
        vi.useFakeTimers({ toFake: ["Date"] })
        try {
            const { play } = await start()
            const { basis } = await board(play.id)
            vi.setSystemTime(Date.now() + 40 * 60_000)
            expect((await board(play.id)).basis).toBe(basis)
        } finally {
            vi.useRealTimers()
        }
    })
    it("duas janelas aplicando ao mesmo tempo: uma vale", async () => {
        const { play } = await start()
        const { basis } = await board(play.id)
        const answers = await Promise.all([0, 1].map(() => api(`${play.id}/adapt`, "POST", { basis, choices: skip, clues: toHall }, { operation: op() })))
        expect(answers.map((response) => response.status).sort()).toEqual([200, 409])
        expect((await load(play.id)).versions).toHaveLength(2)
    })
})

describe("recusas", () => {
    it("pista sem lugar, mudança inventada e pedido vazio não gravam nada", async () => {
        const { play } = await start()
        const { basis } = await board(play.id)
        const tries = counted()
        expect(await send(play.id, { basis, choices: skip, clues: [] }, { status: 400 })).toMatchObject({ code: "ADAPT_REFUSED", error: expect.stringContaining("A carta") })
        await send(play.id, { basis, choices: [`skip:${P("Portão")}`], clues: [] }, { status: 400 })
        await send(play.id, { basis, choices: [], clues: [] }, { status: 400 })
        await send(play.id, { basis, choices: ["qualquer"], clues: [] }, { status: 400 })
        expect((await load(play.id)).versions).toHaveLength(1)
        // O pedido malformado nem chega à operação.
        expect(added(tries)).toEqual({ refused: 3 })
    })
    it("é só do mestre, e a partida encerrada não muda", async () => {
        const { play } = await start()
        const { basis } = await board(play.id)
        const body = { basis, choices: skip, clues: toHall }
        for (const as of [U.A, U.B]) {
            await read(api(`${play.id}/adapt`, "GET", undefined, { as }), 403)
            await read(api(`${play.id}/adapt`, "POST", body, { as, operation: op() }), 403)
        }
        await read(api(`${play.id}/end`, "POST", {}))
        expect(await send(play.id, body, { status: 409 })).toMatchObject({ code: "PLAY_CLOSED" })
        await read(api(`${play.id}/adapt`), 409)
    })
})

describe("usar o roteiro atual depois de adaptar", () => {
    const adapted = async () => {
        const { play } = await start()
        const { basis } = await board(play.id)
        await send(play.id, { basis, choices: skip, clues: toHall })
        return play.id
    }
    it("traz o texto novo e mantém a adaptação", async () => {
        const id = await adapted()
        await sessionBlocks().updateOne({ _id: P("tempo Salão") }, { $set: { "content.minutes": 15 } })
        const dto = (await read(api(`${id}/script`, "POST", {}, { operation: op() }))) as PlayDto
        expect(dto.changed).toBe(false)
        expect(dto.script.route).toMatchObject({ adapted: true })
        expect(dto.script.route!.scenes.map((scene) => [nameOf(scene.id), scene.out, scene.minutes])).toEqual([["Portão", false, 60], ["Salão", false, 15], ["Cripta", true, null], ["Ritual", false, 75]])
        expect(dto.script.blocks.find((item) => item.id === P("carta"))).toMatchObject({ sceneId: P("Salão") })
    })
    it("recusa o roteiro em que a pista ficaria sem lugar", async () => {
        const id = await adapted()
        await CampaignPlans.updateOne({ campaignId: world.id }, { $pull: { nodes: { id: P("Salão") } } })
        expect(await read(api(`${id}/script`, "POST", {}, { operation: op() }), 409)).toMatchObject({ code: "ADAPT_CLUE_LOST", error: expect.stringContaining("A carta") })
        expect((await load(id)).versions).toHaveLength(2)
    })
})
