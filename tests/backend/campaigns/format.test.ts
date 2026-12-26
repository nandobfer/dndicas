import mongoose from "mongoose"
import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import * as campaignsRoute from "@/app/api/campaigns/route"
import * as detailRoute from "@/app/api/campaigns/[id]/route"
import type { ChaptersDto } from "@/features/campaigns/chapters/dto"
import { EMPTY_DEFAULTS, type CampaignDefaults } from "@/features/campaigns/format/schema"
import { defaultsSummary, draftOf, playTimeText, readDraft } from "@/features/campaigns/format/view"
import { CampaignModel } from "@/features/campaigns/models"
import { encounters } from "@/features/campaigns/models/encounters"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { sessionPreps } from "@/features/campaigns/models/session-prep"
import { holdCopyWorker } from "@/features/campaigns/server/adventures/wake"
import { archiveCampaign } from "@/features/campaigns/server/campaigns"
import { chaptersRoute } from "@/features/campaigns/server/chapters/route"
import { listMyCampaigns } from "@/features/campaigns/server/dto"
import { readEncounter } from "@/features/campaigns/server/encounters/queries"
import { loadMaster } from "@/features/campaigns/server/materials/access"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import type { SessionPrepsDto } from "@/features/campaigns/session-prep/dto"
import type { Campaign } from "@/features/campaigns/types"
import { closers } from "@/features/hocuspocus/server/lifecycle"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { collect, outcomes, published } from "../telemetry/signals"
import { adventure, api, campaign, clear, copy, dump, request, seed } from "./adventures/fixture"
import { caller, read, setupWorld, world, type Handler } from "./world/fixture"
import { audit, publish, state, U } from "./world/mocks"

vi.mock("@/lib/db", async () => (await import("./world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("./world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("./world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("./world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("./world/mocks")).actor)
vi.mock("@/features/livekit/server/events", () => ({ scheduleReview: vi.fn() }))
const generate = vi.hoisted(() => vi.fn())
vi.mock("@/lib/ai/stream", async (original) => ({ ...(await original<object>()), prepareModel: generate, streamAi: generate, generateAiText: generate }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values((await import("./world/mocks")).U), notifyScenes: vi.fn() }))

setupWorld()
beforeEach(async () => {
    collect()
    holdCopyWorker(true)
    await clear()
    await seed()
    vi.clearAllMocks()
})

const NIGHTS: CampaignDefaults = { ...EMPTY_DEFAULTS, sessions: 2, minutes: 180 }
const call = (body: unknown, method: string) => new NextRequest("http://localhost/api/campaigns", { method, body: JSON.stringify(body) })
const create = (body: object, status = 201) => ((state.user = U.gm), read(campaignsRoute.POST(call(body, "POST"), { params: Promise.resolve({}) }), status)) as Promise<Campaign & { code?: string }>
const edit = (id: string, body: object, { as = U.gm, status = 200 } = {}) => ((state.user = as), read(detailRoute.PATCH(call(body, "PATCH"), { params: Promise.resolve({ id }) }), status)) as Promise<Campaign & { code?: string }>
const open = (id: string, as = U.gm) => ((state.user = as), read(detailRoute.GET(new NextRequest("http://localhost/api/campaigns"), { params: Promise.resolve({ id }) }))) as Promise<Campaign>
const chapters = caller("chapters", chaptersRoute as unknown as Handler)
const sessions = caller("sessions", sessionPrepRoute as unknown as Handler)
const chaptersOf = (id: string) => read(chapters("", "GET", undefined, { campaign: id })) as Promise<ChaptersDto>
const sessionsOf = (id: string) => read(sessions("", "GET", undefined, { campaign: id })) as Promise<SessionPrepsDto>
const saves = (labels: Record<string, string> = {}) => published("dndicas_campaign_format_saves_total", labels)

describe("one-shot de duas sessões de 3 h", () => {
    it("criada do zero, chega à preparação e volta igual ao reabrir", async () => {
        const { id } = await create({ name: "A torre", format: "one_shot", defaults: NIGHTS })
        expect(await open(id)).toMatchObject({ format: "one_shot", defaults: NIGHTS })
        expect(await chaptersOf(id)).toMatchObject({ pacing: { minutes: 180, pace: "normal" }, planned: 180 })
        expect(await sessionsOf(id)).toMatchObject({ pacing: { minutes: 180, pace: "normal" }, planned: 180 })
        // O previsto não vira escolha do mestre no plano.
        expect((await CampaignPlans.findOne({ campaignId: id }).lean())?.pacing ?? null).toBeNull()
        expect(audit).toHaveBeenCalledWith(expect.objectContaining({ acao: "CRIAR" }))
    })

    it("criada da biblioteca, usa a duração confirmada no lugar da que veio da origem", async () => {
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { pacing: { minutes: 240, pace: "slow" } } })
        await sessionPreps().updateMany({ campaignId: world.id }, { $set: { "config.minutes": 240 } })
        const base = await copy(request(adventure()))
        expect(await open(base)).not.toHaveProperty("format")
        expect((await read(api(`sources/${base}?version=prepared`))).minutes).toBe(240)

        const id = await copy(request({ ...campaign("Mesa de sexta"), format: "one_shot", defaults: { ...NIGHTS, players: 5, level: 3 } }, { sourceId: base }))
        expect(await open(id)).toMatchObject({ format: "one_shot", defaults: { ...NIGHTS, players: 5, level: 3 } })
        expect((await chaptersOf(id)).pacing).toEqual({ minutes: 180, pace: "slow" })
        expect((await sessionPreps().findOne({ campaignId: id }))!.config.minutes).toBe(180)
        // A aventura guardada continua como estava.
        expect((await CampaignPlans.findOne({ campaignId: base }).lean())!.pacing).toMatchObject({ minutes: 240 })

        const unknown = await copy(request({ ...campaign("Sem horário"), format: "one_shot", defaults: EMPTY_DEFAULTS }, { sourceId: base }))
        expect((await chaptersOf(unknown)).pacing).toEqual({ minutes: null, pace: "slow" })
        // Um pedido de antes da DND-167 não diz a duração: vale a da origem.
        const old = await copy(request(campaign("Antiga"), { sourceId: base }))
        expect((await chaptersOf(old)).pacing).toEqual({ minutes: 240, pace: "slow" })
        expect(await open(old)).toMatchObject({ format: "campaign", defaults: EMPTY_DEFAULTS })
    })
})

describe("campanha de antes", () => {
    it("alternar o formato com duração desconhecida não perde conteúdo, não inventa horário e não chama a IA", async () => {
        await CampaignModel.updateOne({ _id: world.id }, { $set: { expectedParty: { size: 6, level: 7, difficulty: "high" } } })
        const rest = async () => JSON.stringify(await dump(world.id))
        const before = await rest()
        expect(await open(world.id)).toMatchObject({ format: "campaign", defaults: EMPTY_DEFAULTS })
        for (const format of ["one_shot", "campaign", "one_shot"] as const) {
            expect(await edit(world.id, { format, defaults: { ...EMPTY_DEFAULTS, sessions: 1 } })).toMatchObject({ format, defaults: { sessions: 1, minutes: null } })
            expect(await chaptersOf(world.id)).toMatchObject({ pacing: null, planned: null })
        }
        expect(await rest()).toBe(before)
        expect((await CampaignModel.findById(world.id).lean())!.expectedParty).toEqual({ size: 6, level: 7, difficulty: "high" })
        expect(generate).not.toHaveBeenCalled()
        const names = (await mongoose.connection.db!.listCollections().toArray()).map((row) => row.name)
        for (const queue of names.filter((name) => /structure|chapter_preps|assembl|copies/.test(name))) expect(await mongoose.connection.collection(queue).countDocuments({ campaignId: world.id }), queue).toBe(0)
    })

    it("o ritmo que o mestre escolheu prevalece sobre o previsto, mesmo quando é não sei", async () => {
        await edit(world.id, { defaults: NIGHTS })
        for (const minutes of [300, null]) {
            await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { pacing: { minutes, pace: "fast" } } })
            expect(await chaptersOf(world.id)).toMatchObject({ pacing: { minutes, pace: "fast" }, planned: 180 })
        }
    })

    it("jogadores e nível previstos valem para a dificuldade até haver grupo informado", async () => {
        const base = await copy(request(adventure()))
        const id = await copy(request(campaign("Sem grupo"), { sourceId: base }))
        const fight = (await encounters().findOne({ campaignId: id }))!
        const master = await loadMaster(id, U.gm)
        const seen = async () => (await readEncounter(master, fight.sessionId, fight._id)).expected
        expect(await seen()).toBeNull()
        await edit(id, { defaults: { ...EMPTY_DEFAULTS, players: 5 } })
        expect(await seen()).toBeNull()
        await edit(id, { defaults: { ...EMPTY_DEFAULTS, players: 5, level: 3 } })
        expect(await seen()).toEqual({ size: 5, level: 3 })
        const party = await read(api(`party/${id}`))
        // Sem grupo informado, a dificuldade de cada encontro continua a dele.
        expect(party).toMatchObject({ expected: null, planned: { size: 5, level: 3 }, items: [{ goal: party.items[0].target }] })
        expect(party.items[0].rating).not.toBeNull()
        await read(api(`party/${id}`, "PUT", { party: { size: 2, level: 9, difficulty: "low" } }))
        expect(await seen()).toMatchObject({ size: 2, level: 9 })
    })
})

describe("limites e acesso", () => {
    it("aceita mais de quatro sessões e recusa o que não é um valor", async () => {
        expect((await edit(world.id, { defaults: { ...EMPTY_DEFAULTS, sessions: 30 } })).defaults!.sessions).toBe(30)
        for (const wrong of [{ sessions: 0 }, { sessions: 1.5 }, { minutes: 20 }, { minutes: 721 }, { players: 13 }, { players: 0 }, { level: 21 }, { experience: "expert" }]) await edit(world.id, { defaults: { ...EMPTY_DEFAULTS, ...wrong } }, { status: 400 })
        await edit(world.id, { format: "adventure" }, { status: 400 })
        await edit(world.id, { defaults: { sessions: 1 } }, { status: 400 })
        expect((await open(world.id)).defaults!.sessions).toBe(30)
    })

    it("o jogador vê o formato, nunca o previsto, e só o mestre muda", async () => {
        await edit(world.id, { format: "one_shot", defaults: NIGHTS })
        const seen = await open(world.id, U.A)
        expect(seen.format).toBe("one_shot")
        expect(seen).not.toHaveProperty("defaults")
        expect((await listMyCampaigns(U.A)).every((row) => !("defaults" in row))).toBe(true)
        await edit(world.id, { format: "campaign" }, { as: U.A, status: 403 })
        await edit(world.id, { format: "campaign" }, { as: U.admin, status: 404 })
        expect((await open(world.id)).format).toBe("one_shot")
        for (const [, , payload] of publish.mock.calls) expect(JSON.stringify(payload)).not.toMatch(/one_shot|minutes/)
    })

    it("recusa na aventura da biblioteca e na campanha arquivada", async () => {
        const base = await copy(request(adventure()))
        expect((await edit(base, { format: "one_shot" }, { status: 400 })).code).toBe("ADVENTURE_FORMAT")
        await edit(base, { name: "Outro nome" })
        await archiveCampaign(world.id, U.gm)
        await edit(world.id, { format: "one_shot" }, { status: 409 })
    })

    it("mudar só o formato ou o previsto não fecha a mesa; mudar o nome continua fechando", async () => {
        const close = vi.fn()
        closers.set(close, `${world.id}:cena`)
        try {
            await edit(world.id, { format: "one_shot", defaults: NIGHTS })
            expect(close).not.toHaveBeenCalled()
            expect(publish).toHaveBeenCalled()
            await edit(world.id, { name: "Barovia" })
            expect(close).toHaveBeenCalled()
        } finally {
            closers.delete(close)
        }
    })
})

describe("telemetria", () => {
    it("conta uma vez o que foi criado, mudado ou mantido, e não a edição comum", async () => {
        const start = { ok: outcomes("format.save").ok ?? 0, refused: outcomes("format.save").refused ?? 0, created: saves({ change: "created" }), changed: saves({ change: "changed" }), kept: saves({ change: "kept" }) }
        await create({ name: "Uma noite", format: "one_shot" })
        await edit(world.id, { format: "one_shot" })
        await edit(world.id, { defaults: NIGHTS })
        await edit(world.id, { name: "Outro nome" })
        await edit(world.id, { format: "campaign" }, { as: U.A, status: 403 })
        expect(outcomes("format.save")).toMatchObject({ ok: start.ok + 3, refused: start.refused + 1 })
        expect([saves({ change: "created" }), saves({ change: "changed" }), saves({ change: "kept" })]).toEqual([start.created + 1, start.changed + 1, start.kept + 1])

        const adopted = saves({ format: "one_shot", change: "created" })
        await copy(request({ ...campaign("Da biblioteca"), format: "one_shot", defaults: NIGHTS }))
        expect(saves({ format: "one_shot", change: "created" })).toBe(adopted + 1)
        // Guardar uma aventura não é criar uma campanha.
        const total = saves()
        await copy(request(adventure()))
        expect(saves()).toBe(total)
    })

    it("a coleta desligada não muda o salvamento", async () => {
        telemetry.configure({ enabled: false })
        expect(await edit(world.id, { format: "one_shot", defaults: NIGHTS })).toMatchObject({ format: "one_shot", defaults: NIGHTS })
    })
})

describe("textos e formulário", () => {
    it("só soma o tempo quando sabe as duas partes", () => {
        expect(playTimeText({ sessions: 2, minutes: 180 })).toBe("2 sessões de 3h · 6h no total")
        expect(playTimeText({ sessions: 1, minutes: 210 })).toBe("1 sessão de 3h30")
        expect(playTimeText({ sessions: 6, minutes: null })).toBe("6 sessões")
        expect(playTimeText({ sessions: null, minutes: null })).toBeNull()
        expect(defaultsSummary({ sessions: 2, minutes: 180, players: 5, level: 3, experience: "mixed" })).toBe("2 sessões de 3h · 6h no total · 5 jogadores · nível 3 · grupo misto")
        expect(defaultsSummary({ ...EMPTY_DEFAULTS, level: 3 })).toBe("Nível 3")
        expect(defaultsSummary(EMPTY_DEFAULTS)).toBe("")
    })

    it("um campo pela metade nunca vira o valor de antes", () => {
        const draft = draftOf({ format: "one_shot", defaults: NIGHTS })
        expect(readDraft(draft).value).toEqual({ format: "one_shot", defaults: NIGHTS })
        expect(readDraft({ ...draft, pending: true }).errors).toHaveProperty("minutes")
        expect(readDraft({ ...draft, sessions: "" }).errors).toHaveProperty("sessions")
        expect(readDraft({ ...draft, players: "dois" }).errors).toHaveProperty("players")
    })
})
