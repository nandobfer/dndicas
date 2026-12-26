import { randomUUID } from "node:crypto"
import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { plays } from "@/features/campaigns/models/plays"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { routeRuns, sessionRoutes } from "@/features/campaigns/models/session-routes"
import type { PlayDto } from "@/features/campaigns/play/dto"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import type { ReadyDto } from "@/features/campaigns/ready/dto"
import { readyRoute } from "@/features/campaigns/server/ready/route"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import { expireRoutes, settleRoutes } from "@/features/campaigns/server/session-routes/draft"
import { sessionRoutesRoute } from "@/features/campaigns/server/session-routes/route"
import type { SessionPrepDto, SessionPrepsDto } from "@/features/campaigns/session-prep/dto"
import type { RouteKey } from "@/features/campaigns/session-routes/constants"
import type { RouteEstimateDto, SessionRoutesDto } from "@/features/campaigns/session-routes/dto"
import type { RouteCommand } from "@/features/campaigns/session-routes/schema"
import { fresh, preparation, results } from "../../telemetry/signals"
import { add, all, nameOf, P, plan } from "../plan/build"
import { agent, resetPreps, stream } from "../session-prep/mocks"
import { addEntry, caller, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, U } from "../world/mocks"
import { block, clue, NIGHT, paces, TIMES, way } from "./build"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("../session-prep/mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../session-prep/mocks")).structurer)

setupWorld()

interface Options { as?: string; rev?: number | null; campaign?: string }
const api = (action = "", body?: unknown, { as = U.gm, rev = 0, campaign = world.id }: Options = {}, sessionId = NIGHT) => {
    state.user = as
    const req = new NextRequest(`http://localhost/api/campaigns/${campaign}/session-routes/${sessionId}/${action}`, {
        method: body === undefined ? "GET" : "POST",
        body: body === undefined ? undefined : JSON.stringify(body),
        headers: { "Content-Type": "application/json", ...(rev === null ? {} : { "If-Match": String(rev) }) },
    })
    return sessionRoutesRoute(req, { params: Promise.resolve({ id: campaign, sessionId, action: action ? action.split("/") : undefined }) as unknown as Promise<{ id: string; sessionId: string }> })
}
const load = () => read(api()) as Promise<SessionRoutesDto>
const send = async (action: string, body: unknown, status = 200, rev?: number) => read(api(action, body, { rev: rev ?? (await load()).revision }), status) as Promise<SessionRoutesDto & { code: string; error: string }>
const edit = (command: RouteCommand, status = 200, rev?: number) => send("edit", command, status, rev)
const choose = (route: RouteKey, status = 200, rev?: number) => send("choose", { route }, status, rev)
const start = (route: "essential" | "extended" = "essential", minutes = 120, operation = randomUUID(), status = 202) => read(api("start", { route, minutes, operation }), status) as Promise<SessionRoutesDto & { code: string }>
const prepApi = caller("session-prep", sessionPrepRoute as unknown as Handler)
const playApi = caller("plays", playsRoute as unknown as Handler)
const readyApi = caller("ready", readyRoute as unknown as Handler)
const script = () => read(prepApi(NIGHT)) as Promise<SessionPrepDto>
const play = () => read(playApi("", "POST", { sessionId: NIGHT }, { operation: op() }), 201) as Promise<PlayDto>
const of = (dto: SessionRoutesDto, key: RouteKey) => dto.routes.find((route) => route.key === key)!
const scene = (dto: SessionRoutesDto, key: RouteKey, name: string) => of(dto, key).scenes.find((row) => row.title === name)!
const cut = (name: string, mode: "keep" | "condense" | "expand" | "skip", minutes: number | null = null, route: "essential" | "extended" = "essential"): RouteCommand => ({ type: "scene", route, id: P(name), mode, minutes, how: "", transition: mode === "skip" ? "O zelador conta o que houve." : "" })
const toHall = { type: "clue" as const, route: "essential" as const, id: P("carta"), to: { sceneId: P("Salão"), text: "Mira confessa.", source: null } }
/** O Essencial de duas horas, com a pista em lugar seguro. */
async function shorten() {
    await edit({ type: "target", route: "essential", minutes: 120 })
    for (const [name, minutes] of [["Portão", 25], ["Salão", 35], ["Ritual", 60]] as const) await edit(cut(name, "condense", minutes))
    await edit(cut("Cripta", "skip"))
    return edit(toHall)
}
const moinho = (over: object = {}) => ({ id: P("Moinho"), title: "O moinho", summary: "Um desvio.", text: "A roda gira sozinha.", minutes: 40, after: P("Salão"), involved: [mira], sceneId: null, imageId: null, locked: false, ...over })

/** A resposta da IA, lendo os códigos do próprio pedido. */
let answer: (prompt: string) => unknown
let mira = ""
const essential = {
    scenes: [{ scene: "C1", mode: "condense", minutes: 25, how: "Vá direto ao portão.", transition: "" }, { scene: "C2", mode: "condense", minutes: 35, how: "", transition: "" }, { scene: "C3", mode: "skip", minutes: null, how: "", transition: "O zelador conta." }, { scene: "C4", mode: "condense", minutes: 60, how: "", transition: "" }],
    clues: [{ clue: "P1", scene: "C2", how: "Mira confessa.", source: "N1" }],
}

beforeEach(async () => {
    resetPreps()
    fresh()
    answer = () => essential
    stream.generateAiText.mockImplementation((async ({ prompt }: { prompt: string }) => ({ text: JSON.stringify(answer(prompt)), finishReason: "stop" })) as never)
    await Promise.all([sessionRoutes().deleteMany({}), routeRuns().deleteMany({}), plays().deleteMany({}), sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), sessionVersions().deleteMany({}), CampaignPlans.deleteMany({}), AuditLog.deleteMany({})])
    mira = (await addEntry({ title: "Mira" })).id
    await CampaignPlans.create({
        campaignId: world.id,
        ...plan(add("Cap", "chapter"), add("Noite 1", "session", "Cap"), ...TIMES.map(([name]) => add(name, "scene", "Noite 1", name === "Salão" ? { involved: [mira] } : {})), add("Noite 2", "session", "Cap")),
        pacing: { minutes: 240, pace: "normal" }, revision: 1, editedAt: new Date(), updatedBy: U.gm,
    })
    await sessionBlocks().insertMany([...paces(), block("carta", "Cripta", 1, clue("A carta", { ways: [way("lareira"), way("Mira", null, { type: "entry", id: mira })] }))].map(({ id, ...rest }) => ({ _id: id, campaignId: world.id, updatedAt: 1, ...rest })) as never)
    publish.mockClear()
    audit.mockClear()
})

describe("acesso", () => {
    it("é só do mestre dono; simulação e outra campanha não acham nada; a arquivada só consulta", async () => {
        await read(api("", undefined, { as: U.A }), 403)
        await read(api("", undefined, { as: U.admin }), 404)
        for (const action of ["edit", "choose", "start", "clue-options", "stop", "estimate"]) await read(api(action, {}, { as: U.A }), 403)
        state.realUserId = U.admin
        await read(api(), 404)
        state.realUserId = undefined
        await read(api("", undefined, { campaign: world.other }), 404)
        await read(api("", undefined, {}, P("Portão")), 404)
        await MemberModel.updateOne({ campaignId: world.id, userId: U.B }, { $set: { status: "left" } })
        await read(api("", undefined, { as: U.B }), 404)
        await CampaignModel.updateOne({ _id: world.id }, { status: "archived" })
        expect(await load()).toMatchObject({ canEdit: false })
        await edit(cut("Portão", "skip"), 409)
        await choose("essential", 409)
    })
    it("abrir não grava nada, e o Planejado é o roteiro", async () => {
        const dto = await load()
        expect(dto).toMatchObject({ canEdit: true, revision: 0, chosen: "planned", stale: false, closed: null, minutes: 240 })
        expect(dto.routes.map((route) => [route.key, route.started, route.target, route.timing.required + route.timing.optional])).toEqual([["essential", false, 120, 240], ["planned", true, 240, 240], ["extended", false, 300, 240]])
        for (const rows of [sessionRoutes(), routeRuns(), sessionVersions()]) expect(await rows.countDocuments({} as never)).toBe(0)
        expect(publish).not.toHaveBeenCalled()
    })
})

describe("montar à mão", () => {
    it("de quatro para duas horas: o que quebrou impede, a alternativa resolve, e o roteiro não muda", async () => {
        agent.available = false
        const before = await sessionBlocks().find({}).sort({ _id: 1 }).toArray()
        await edit({ type: "target", route: "essential", minutes: 120 })
        const broken = await edit(cut("Cripta", "skip"))
        expect(of(broken, "essential").issues[0]).toMatchObject({ kind: "clue", level: "block", clueId: P("carta") })
        expect(of(broken, "essential").alternatives[P("carta")]).toMatchObject({ source: [{ sceneId: P("Salão"), text: "Por Mira." }], condense: { title: "Cripta" } })
        expect(await choose("essential", 409)).toMatchObject({ code: "ROUTE_BLOCKED" })
        const dto = await shorten()
        expect(of(dto, "essential")).toMatchObject({ started: true, timing: { required: 120, target: 120 } })
        expect(scene(dto, "essential", "Salão").moved).toMatchObject([{ title: "A carta", text: "Mira confessa." }])
        expect(of(dto, "essential").issues.filter((issue) => issue.level === "block")).toEqual([])
        expect(await sessionBlocks().find({}).sort({ _id: 1 }).toArray()).toEqual(before)
        expect(audit).toHaveBeenCalled()
        expect(JSON.stringify(audit.mock.calls)).not.toContain("Mira confessa")
        for (const [channels] of publish.mock.calls) expect(JSON.stringify(channels)).not.toMatch(new RegExp(`${U.A}|${U.B}`))
    })
    it("recusa revisão antiga, sem revisão, referência inexistente e minutos impossíveis", async () => {
        await edit(cut("Portão", "condense", 20), 200, 0)
        expect(await edit(cut("Portão", "skip"), 409, 0)).toMatchObject({ code: "REVISION_CONFLICT" })
        await read(api("edit", cut("Portão", "skip"), { rev: null }), 400)
        await edit({ type: "extra", route: "extended", extra: moinho({ involved: ["f".repeat(24)] }) }, 400)
        await edit({ type: "extra", route: "extended", extra: moinho({ sceneId: "f".repeat(24) }) }, 400)
        await edit(cut("Portão", "condense", 0), 400)
        await edit(cut("Fora", "skip"), 404)
        expect(scene(await load(), "essential", "Portão").minutes).toBe(20)
    })
    it("duas janelas gravando a primeira mudança: só uma vale", async () => {
        const answers = await Promise.all([api("edit", cut("Portão", "condense", 20)), api("edit", cut("Salão", "condense", 20))])
        expect(answers.map((response) => response.status).sort()).toEqual([200, 409])
        expect((await load()).revision).toBe(1)
    })
})

describe("a mesma pista em outra sessão", () => {
    /** Outra pista importante, numa cena da Noite 2, sobre o mesmo registro que a carta. */
    const share = async (ref: string) => {
        const doc = plan(add("Cap", "chapter"), add("Noite 1", "session", "Cap"), ...TIMES.map(([name]) => add(name, "scene", "Noite 1", name === "Salão" ? { involved: [mira] } : {})), add("Noite 2", "session", "Cap"), add("Depois", "scene", "Noite 2", { involved: [mira] }))
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { nodes: doc.nodes } })
        await sessionBlocks().updateOne({ _id: P("carta") }, { $set: { "content.ref": { type: "entry", id: ref } } })
        const { id, ...rest } = block("família", "Depois", 1, clue("A família", { ref: { type: "entry", id: ref }, ways: [way("retrato")] }), { sessionId: P("Noite 2") })
        await sessionBlocks().insertOne({ _id: id, campaignId: world.id, updatedAt: 1, ...rest } as never)
        return of(await edit(cut("Cripta", "skip")), "essential").issues.filter((issue) => issue.clueId === P("carta"))
    }
    it("duas pistas sobre o mesmo NPC não substituem uma à outra", async () => {
        expect(await share(mira)).toMatchObject([{ kind: "clue", level: "block" }])
        expect(await choose("essential", 409)).toMatchObject({ code: "ROUTE_BLOCKED" })
    })
    it("o mesmo registro de pista do Diário, sim", async () => {
        expect(await share((await addEntry({ title: "A senha do ritual", kind: "clue" })).id)).toMatchObject([{ kind: "elsewhere", level: "warn" }])
        await choose("essential")
    })
})

describe("escolher", () => {
    it("troca o que a sessão usa e volta ao Planejado sem perder nada", async () => {
        await shorten()
        const before = await sessionBlocks().find({}).sort({ _id: 1 }).toArray()
        const dto = await choose("essential")
        expect(dto).toMatchObject({ chosen: "essential", stale: false })
        expect((await script()).route).toMatchObject({ key: "essential", target: 120 })
        expect((await script()).timing).toMatchObject({ required: 120, target: 120 })
        // De novo, nada a fazer: nem revisão nem contagem.
        expect((await choose("essential", 200, 0)).revision).toBe(dto.revision)
        expect(preparation("route_choices_total")).toEqual({ essential: 1 })
        expect(results("route.choose")).toEqual({ ok: 1 })
        // Ajustar a proposta não muda o que já vale.
        expect(await edit(cut("Portão", "condense", 10))).toMatchObject({ chosen: "essential", stale: true })
        expect((await script()).timing.required).toBe(120)
        expect(await choose("planned")).toMatchObject({ chosen: "planned" })
        expect((await script()).route).toBeNull()
        expect(await sessionBlocks().find({}).sort({ _id: 1 }).toArray()).toEqual(before)
        expect(scene(await load(), "essential", "Portão").minutes).toBe(10)
    })
    it("a cena nova do Estendido entra no plano uma vez, no lugar dela, e só vale nele", async () => {
        const dto = await edit({ type: "extra", route: "extended", extra: moinho() })
        expect(of(dto, "extended").scenes.map((row) => row.title)).toEqual(["Portão", "Salão", "O moinho", "Cripta", "Ritual"])
        await choose("extended")
        const now = await script()
        expect(now.scenes.map((row) => row.title)).toEqual(["Portão", "Salão", "O moinho", "Cripta", "Ritual"])
        expect(now.scenes[2]).toMatchObject({ id: P("Moinho"), involved: [mira] })
        expect(now.blocks.filter((row) => row.sceneId === P("Moinho")).map((row) => row.content)).toMatchObject([{ kind: "pace", required: false, minutes: 40 }, { kind: "development", text: "A roda gira sozinha." }])
        // Guarda uma cópia do roteiro antes.
        expect(await sessionVersions().countDocuments({ sessionId: NIGHT })).toBeGreaterThan(0)
        await choose("planned")
        const planned = await load()
        expect(scene(planned, "planned", "O moinho")).toMatchObject({ mode: "skip", out: true })
        expect((await script()).timing).toMatchObject({ required: 195, optional: 45 })
        await choose("extended")
        expect((await script()).scenes).toHaveLength(5)
        expect(scene(await load(), "extended", "O moinho")).toMatchObject({ mode: "new", out: false, extra: null })
    })
    it("um registro excluído depois da proposta sai da cena nova, sem impedir a escolha", async () => {
        await edit({ type: "extra", route: "extended", extra: moinho() })
        await (await import("@/features/campaigns/models/journal")).JournalEntries.deleteOne({ _id: mira })
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { "nodes.$[].involved": [] } })
        await choose("extended")
        expect((await script()).scenes[2]).toMatchObject({ title: "O moinho", involved: [] })
    })
    it("recusa o caminho vazio, com dependência quebrada, com partida em andamento e em sessão já acontecida", async () => {
        expect(await choose("essential", 400)).toMatchObject({ code: "ROUTE_EMPTY" })
        await shorten()
        const doc = await CampaignPlans.findOne({ campaignId: world.id }).lean()
        await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": P("Ritual") }, { $set: { "nodes.$.requires": [all("Cripta")] } })
        expect(await choose("essential", 409)).toMatchObject({ code: "ROUTE_BLOCKED" })
        await CampaignPlans.replaceOne({ campaignId: world.id }, doc as never)
        const { play: open } = await play()
        expect((await load()).closed).toContain("partida em andamento")
        expect(await choose("essential", 409)).toMatchObject({ code: "PLAY_OPEN" })
        await read(playApi(`${open.id}/end`, "POST", {}))
        await choose("essential")
        const entry = await addEntry({ title: "A noite", kind: "event" })
        await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": NIGHT }, { $set: { "nodes.$.entryId": entry.id } })
        await (await import("@/features/campaigns/models/journal")).JournalEntries.updateOne({ _id: entry.id }, { $set: { happened: true } })
        expect(await load()).toMatchObject({ canEdit: false })
        await choose("planned", 409)
        await edit(cut("Portão", "keep"), 409)
    })
})

describe("na partida e na Conferência", () => {
    it("o caminho que o roteiro quebrou depois da escolha não começa a partida, até a pista ter lugar de novo", async () => {
        await shorten()
        expect(await choose("essential")).toMatchObject({ chosen: "essential", blocked: null })
        await CampaignPlans.updateOne({ campaignId: world.id }, { $pull: { nodes: { id: P("Salão") } } })
        expect(await load()).toMatchObject({ chosen: "essential", stale: false, blocked: expect.stringContaining("A carta") })
        const refused = (await read(playApi("", "POST", { sessionId: NIGHT }, { operation: op() }), 409)) as { code: string; error: string }
        expect(refused).toMatchObject({ code: "ROUTE_BLOCKED", error: expect.stringMatching(/Essencial.*A carta/) })
        expect(await plays().countDocuments({})).toBe(0)
        // Ajustar a proposta ainda não muda o que vale: é preciso usá-la.
        expect(await edit({ ...toHall, to: { ...toHall.to, sceneId: P("Portão") } })).toMatchObject({ stale: true, blocked: expect.any(String) })
        expect(await choose("essential")).toMatchObject({ stale: false, blocked: null })
        expect((await play()).script.route).toMatchObject({ key: "essential" })
    })
    it("voltar ao Planejado também libera a partida", async () => {
        await shorten()
        await choose("essential")
        await CampaignPlans.updateOne({ campaignId: world.id }, { $pull: { nodes: { id: P("Salão") } } })
        expect(await choose("planned")).toMatchObject({ blocked: null })
        expect((await play()).script.route).toBeNull()
    })
    it("a pista bloqueada depois de levada volta à cena dela no Escudo, e a partida espera uma saída", async () => {
        await sessionBlocks().insertOne({ _id: P("senha"), campaignId: world.id, updatedAt: 1, ...(({ id: _id, ...rest }) => rest)(block("senha", "Salão", 2, clue("A senha", { ways: [way("livro", "Cripta")] }))) } as never)
        await shorten()
        const toGate: RouteCommand = { type: "clue", route: "essential", id: P("senha"), to: { sceneId: P("Portão"), text: "Na guarita.", source: null } }
        await edit(toGate)
        await choose("essential")
        const shown = async () => ((await read(playApi(`script?session=${NIGHT}`))) as PlayDto["script"]).blocks.find((row) => row.id === P("senha"))
        expect(await shown()).toMatchObject({ sceneId: P("Portão"), content: { ways: [{ text: "Na guarita." }] } })
        await sessionBlocks().updateOne({ _id: P("senha") }, { $set: { locked: true } })
        expect(await shown()).toMatchObject({ sceneId: P("Salão"), content: { ways: [{ text: "Por livro." }] } })
        await edit(toGate, 400)
        await read(api("clue-options", { route: "essential", clueId: P("senha"), operation: randomUUID() }), 400)
        expect(stream.generateAiText).not.toHaveBeenCalled()
        const dto = await load()
        expect(of(dto, "essential").alternatives[P("senha")]).toMatchObject({ source: [], scenes: [], condense: { title: "Cripta" }, locked: true })
        await read(playApi("", "POST", { sessionId: NIGHT }, { operation: op() }), 409)
        await edit(cut("Cripta", "condense", 20))
        await choose("essential")
        expect((await play()).script.blocks.find((row) => row.id === P("senha"))).toMatchObject({ sceneId: P("Salão") })
    })
    it("a cena sem duração no roteiro conta os minutos do caminho no roteiro, na lista e na comparação", async () => {
        await sessionBlocks().deleteOne({ _id: P("tempo Portão") })
        await edit(cut("Portão", "condense", 25))
        const { timing } = of(await choose("essential"), "essential")
        expect(timing).toMatchObject({ required: 160, optional: 45, missing: 0 })
        const detail = await script()
        expect(detail.timing).toEqual({ ...timing, target: 240, fit: detail.timing.fit })
        expect(detail.route!.scenes[0]).toMatchObject({ minutes: 25 })
        const { sessions } = (await read(prepApi(""))) as SessionPrepsDto
        expect(sessions.find((row) => row.id === NIGHT)!.timing).toEqual(detail.timing)
        await choose("planned")
        expect((await script()).timing).toMatchObject({ required: 135, missing: 1 })
    })
    it("a partida guarda o caminho em que começou, mesmo que ele mude depois", async () => {
        await shorten()
        await choose("essential")
        const { play: open, script: used } = await play()
        expect(used.route).toMatchObject({ key: "essential", target: 120 })
        expect(used.scenes.map((row) => row.title)).toEqual(["Portão", "Salão", "Cripta", "Ritual"])
        expect(used.route!.scenes.filter((row) => row.out).map((row) => row.title)).toEqual(["Cripta"])
        expect(used.blocks.find((row) => row.id === P("carta"))).toMatchObject({ sceneId: P("Salão"), content: { ways: [{ text: "Mira confessa." }] } })
        await edit(cut("Portão", "condense", 5))
        await sessionRoutes().updateOne({ _id: NIGHT }, { $set: { applied: null } })
        expect(((await read(playApi(open.id))) as PlayDto).script.route).toMatchObject({ key: "essential" })
    })
    it("quem começa no Planejado não vê caminho nenhum", async () => {
        expect((await play()).script.route).toBeNull()
    })
    it("as cenas fora do caminho não contam como pendência", async () => {
        await shorten()
        await choose("essential")
        const { items, scenes, route } = (await read(readyApi(NIGHT))) as ReadyDto
        expect(route).toBe("essential")
        expect(scenes.filter((row) => row.out).map((row) => nameOf(row.id))).toEqual(["Cripta"])
        expect(items.filter((row) => row.out).every((row) => row.sceneIds.every((id) => id === P("Cripta")))).toBe(true)
    })
})

describe("proposta da IA", () => {
    it("usa os códigos do pedido, soma no servidor e fica como proposta", async () => {
        const estimate = (await read(api("estimate", { route: "essential", minutes: 120 }))) as RouteEstimateDto
        expect(estimate).toMatchObject({ route: "essential", calls: 1 })
        expect(stream.generateAiText).not.toHaveBeenCalled()
        await start()
        await settleRoutes()
        const dto = await load()
        expect(of(dto, "essential")).toMatchObject({ started: true, timing: { required: 120 }, run: { running: null, failure: null } })
        expect(of(dto, "essential").issues.filter((issue) => issue.level === "block")).toEqual([])
        expect(scene(dto, "essential", "Salão").moved).toMatchObject([{ text: "Mira confessa.", source: { type: "entry", id: mira } }])
        expect(dto.chosen).toBe("planned")
        const [{ prompt, endUser }] = stream.generateAiText.mock.calls[0]! as unknown as [{ prompt: string; endUser: string }]
        expect(prompt).toContain("N1 | Mira")
        expect(endUser).toBe(U.gm)
        expect(results("route.run")).toMatchObject({ ok: 1 })
    })
    it("código inventado é descartado, e a cena obrigatória nunca sai pela IA", async () => {
        answer = () => ({ scenes: [{ scene: "C1", mode: "skip", minutes: null, how: "", transition: "x" }, { scene: "C9", mode: "skip", minutes: null, how: "", transition: "x" }, { scene: "C2", mode: "condense", minutes: 30, how: "", transition: "" }], extras: [{ after: "C2", title: "O moinho", summary: "", text: "Gira.", minutes: 30, people: ["N1", "N7"], map: "M4", image: null }] })
        await start("extended", 300)
        await settleRoutes()
        const dto = await load()
        expect(of(dto, "extended").scenes.map((row) => [row.title, row.mode])).toEqual([["Portão", "keep"], ["Salão", "condense"], ["O moinho", "new"], ["Cripta", "keep"], ["Ritual", "keep"]])
        expect(scene(dto, "extended", "O moinho").extra).toMatchObject({ involved: [mira], sceneId: null })
        expect((await script()).scenes).toHaveLength(4)
    })
    it("repetir o pedido ou clicar duas vezes paga uma chamada só; propor de novo respeita as travas", async () => {
        const operation = randomUUID()
        await edit({ ...cut("Portão", "condense", 45), how: "Meu jeito" } as RouteCommand)
        await edit({ type: "lock", route: "essential", id: P("Portão"), locked: true })
        let release = () => {}
        const held = new Promise<void>((resolve) => (release = resolve))
        stream.generateAiText.mockImplementation((async () => (await held, { text: JSON.stringify(essential), finishReason: "stop" })) as never)
        const answers = await Promise.all([api("start", { route: "essential", minutes: 120, operation }), api("start", { route: "essential", minutes: 120, operation }), api("start", { route: "essential", minutes: 120, operation: randomUUID() })])
        expect(answers.map((response) => response.status).filter((status) => status === 409).length).toBeGreaterThan(0)
        // Enquanto ela trabalha, ninguém escreve por cima nem escolhe.
        expect(await edit(cut("Salão", "skip"), 409)).toMatchObject({ code: "ROUTE_RUNNING" })
        release()
        await settleRoutes()
        const [first] = await routeRuns().find({}).toArray()
        await start("essential", 120, first!.operations[0]! as ReturnType<typeof randomUUID>)
        await settleRoutes()
        expect(stream.generateAiText).toHaveBeenCalledTimes(1)
        expect(scene(await load(), "essential", "Portão")).toMatchObject({ minutes: 45, how: "Meu jeito", locked: true })
    })
    it("resposta inútil vira falha e deixa a proposta anterior", async () => {
        await edit(cut("Portão", "condense", 20))
        answer = () => ({ nada: true })
        await start()
        await settleRoutes()
        const dto = await load()
        expect(of(dto, "essential").run).toMatchObject({ running: null, failure: { clueId: null } })
        expect(scene(dto, "essential", "Portão").minutes).toBe(20)
        expect(results("route.run")).not.toHaveProperty("ok")
    })
    it("parar descarta o que chegar depois, e o pedido abandonado vira falha", async () => {
        let release = () => {}
        const held = new Promise<void>((resolve) => (release = resolve))
        stream.generateAiText.mockImplementation((async () => (await held, { text: JSON.stringify(essential), finishReason: "stop" })) as never)
        const operation = randomUUID()
        expect(of(await start("essential", 120, operation), "essential").run).toMatchObject({ running: "route", operation })
        await read(api("stop", { operation }))
        release()
        await settleRoutes()
        expect(of(await load(), "essential")).toMatchObject({ started: false, run: { running: null, failure: null } })
        await routeRuns().updateOne({ sessionId: NIGHT }, { $set: { job: { operation, clueId: null, until: 1 } } })
        expect(await expireRoutes()).toBe(1)
        expect(of(await load(), "essential").run!.failure!.text).toContain("interrompido")
    })
    it("sem IA disponível recusa e não cobra; a mão continua", async () => {
        agent.available = false
        expect(await start("essential", 120, randomUUID(), 409)).toMatchObject({ code: "AI_UNAVAILABLE" })
        expect(stream.generateAiText).not.toHaveBeenCalled()
        await edit(cut("Portão", "condense", 20))
    })
    it("outras formas para uma pista ficam como sugestão", async () => {
        await edit(cut("Cripta", "skip"))
        answer = () => ({ options: [{ scene: "C3", how: "O ritual a revela.", source: null }, { scene: "C8", how: "Não existe.", source: null }] })
        await read(api("clue-options", { route: "essential", clueId: P("carta"), operation: randomUUID() }), 202)
        await settleRoutes()
        const dto = await load()
        expect(of(dto, "essential").run!.options).toEqual({ clueId: P("carta"), rows: [{ id: P("carta"), sceneId: P("Ritual"), text: "O ritual a revela.", source: null }] })
        expect(scene(dto, "essential", "Cripta").lost).toHaveLength(1)
    })
})
