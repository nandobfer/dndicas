import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CampaignModel } from "@/features/campaigns/models"
import { CampaignPlans, CampaignPlanVersions, type CampaignPlanDoc } from "@/features/campaigns/models/plan"
import { playNotes, plays } from "@/features/campaigns/models/plays"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { applyPlan } from "@/features/campaigns/plan/commands"
import type { PlayDto, PlayStateDto } from "@/features/campaigns/play/dto"
import type { PaceSettings } from "@/features/campaigns/play/types"
import { contentOf } from "@/features/campaigns/server/plan/plan"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { collect, outcomes, published } from "../../telemetry/signals"
import { add, P, plan, remove } from "../plan/build"
import { caller, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, U } from "../world/mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))

setupWorld()
const MIN = 60_000
const START = new Date(2026, 11, 25, 19).getTime()
/** Passaram tantos minutos desde o começo. */
const after = (minutes: number) => vi.setSystemTime(START + minutes * MIN)
const paceBlock = (scene: string, minutes: number, required = true) => ({ _id: P(`tempo-${scene}`), campaignId: world.id, sessionId: P("Descida"), sceneId: P(scene), order: 0, content: { ...emptyBlock("pace"), minutes, required }, trace: [], alerts: [], edited: true, locked: false, removed: false, suggestion: null, revision: 1, updatedAt: 1 })
beforeEach(async () => {
    collect()
    vi.useFakeTimers({ toFake: ["Date"], now: START })
    await Promise.all([plays().deleteMany({}), playNotes().deleteMany({}), sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), sessionVersions().deleteMany({}), CampaignPlans.deleteMany({}), CampaignPlanVersions.deleteMany({})])
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Descida", "session", "A cripta"), add("Portão", "scene", "Descida"), add("Altar", "scene", "Descida"), add("Fuga", "scene", "Descida")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
    await sessionBlocks().insertMany([paceBlock("Portão", 60), paceBlock("Altar", 60), paceBlock("Fuga", 30, false)] as never)
})
afterEach(() => void vi.useRealTimers())

const api = caller("plays", playsRoute as unknown as Handler)
const load = (id: string) => read(api(id)) as Promise<PlayDto>
const oneShot = (minutes: number | null = 240) => CampaignModel.updateOne({ _id: world.id }, { $set: { format: "one_shot", defaults: { sessions: null, minutes, players: null, level: null, experience: null } } })
const start = async () => (await read(api("", "POST", { sessionId: P("Descida") }), 201)) as PlayDto
interface Extra {
    rev?: number
    status?: number
    operation?: string
    age?: number
    as?: string
}
const send = (path: string, body: unknown, { status = 200, rev = 0, ...options }: Extra = {}) => read(api(path, "POST", body, { rev, ...options }), status) as Promise<PlayStateDto & { code: string }>
const toPlay = (id: string, name: string | null, options?: Extra) => send(`${id}/current`, { sceneId: name && P(name), sceneRevision: null }, options)
const track = (dto: Pick<PlayDto, "state">) => dto.state.pace!.track.map(({ at, sceneId, paused }) => [(at - START) / MIN, sceneId, ...(paused ? ["pausa"] : [])])
const settings = (over: Partial<PaceSettings> = {}): PaceSettings => ({ on: true, end: { type: "clock", at: START + 240 * MIN }, climax: P("Altar"), reserves: {}, epilogue: 15, ...over })

describe("ao começar", () => {
    it("a one-shot com duração definida já acompanha, com a última obrigatória como clímax", async () => {
        await oneShot()
        const { state, now, suggestedPace } = await start()
        expect(now).toBe(START)
        expect(state.pace).toEqual({ track: [{ at: START, sceneId: null, paused: false }], clockRevision: 0, settings: { on: true, end: { type: "played", minutes: 240 }, climax: P("Altar"), reserves: {}, epilogue: 0 }, settingsRevision: 0, dismissed: [] })
        expect(suggestedPace).toEqual(state.pace!.settings)
    })

    it("a duração escolhida no plano vale antes da prevista", async () => {
        await oneShot()
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { pacing: { minutes: 180, pace: "normal" } } })
        expect((await start()).state.pace!.settings!.end).toEqual({ type: "played", minutes: 180 })
    })

    it("campanha convencional e one-shot sem duração só oferecem, mas já guardam a linha do tempo", async () => {
        const first = await start()
        expect([first.state.pace!.settings, first.suggestedPace]).toEqual([null, { on: true, end: null, climax: null, reserves: {}, epilogue: 0 }])
        await read(api(`${first.play.id}/end`, "POST", {}))
        await oneShot(null)
        const second = await start()
        expect(second.state.pace!.settings).toBeNull()
        after(5)
        expect(track(await toPlay(second.play.id, "Portão"))).toEqual([[0, null], [5, P("Portão")]])
    })
})

describe("linha do tempo", () => {
    it("guarda só as transições, e repetir o pedido não duplica tempo", async () => {
        const { play } = await start()
        const operation = op()
        after(10)
        await toPlay(play.id, "Portão", { operation })
        after(30)
        await toPlay(play.id, "Portão", { operation })
        await send(`${play.id}/pace/clock`, { paused: true })
        after(45)
        await send(`${play.id}/pace/clock`, { paused: false }, { rev: 1 })
        after(60)
        const { state } = await send(`${play.id}/scenes/${P("Portão")}`, { mark: "done", currentRevision: 1 })
        expect(track({ state })).toEqual([[0, null], [10, P("Portão")], [30, P("Portão"), "pausa"], [45, P("Portão")], [60, null]])
        expect((await send(`${play.id}/pace/clock`, { paused: true }, { rev: 1, status: 409 })).code).toBe("REVISION_CONFLICT")
    })

    it("a troca que esperou a conexão entra na hora em que foi feita, sem passar por cima do que já valeu", async () => {
        const { play } = await start()
        const [saved, refused] = ["saved", "refused"].map((outcome) => published("dndicas_campaign_pacing_recoveries_total", { outcome }))
        after(60)
        await toPlay(play.id, "Portão", { age: 40 * MIN })
        after(61)
        await toPlay(play.id, "Altar", { rev: 1, age: 55 * MIN })
        expect(track(await load(play.id))).toEqual([[0, null], [20, P("Portão")], [20, P("Altar")]])
        await toPlay(play.id, "Fuga", { rev: 0, age: 10_000, status: 409 })
        // Uma resposta normal, por mais que demore um pouco, não é uma recuperação.
        await toPlay(play.id, "Fuga", { rev: 2, age: 300 })
        expect(["saved", "refused"].map((outcome) => published("dndicas_campaign_pacing_recoveries_total", { outcome }))).toEqual([saved! + 2, refused! + 1])
    })

    it("a recusa cuja resposta se perdeu conta uma vez, por mais que o mesmo pedido volte", async () => {
        const { play } = await start()
        await send(`${play.id}/pace/settings`, settings())
        const refused = () => published("dndicas_campaign_pacing_recoveries_total", { outcome: "refused" })!
        const before = refused()
        const operation = op()
        for (const age of [10_000, 15_000]) await send(`${play.id}/pace/settings`, settings({ epilogue: 30 }), { operation, age, status: 409 })
        expect(refused()).toBe(before + 1)
        await send(`${play.id}/pace/settings`, settings({ epilogue: 30 }), { age: 10_000, status: 409 })
        expect(refused()).toBe(before + 2)
    })

    it.each(["-5000", "agora", "Infinity"])("uma idade sem sentido (%s) vale como agora", async (age) => {
        const { play } = await start()
        after(5)
        expect(track(await toPlay(play.id, "Portão", { age: age as unknown as number })).at(-1)).toEqual([5, P("Portão")])
    })

    it("trocar o roteiro e perder a cena em jogo também fecha o tempo dela", async () => {
        const { play } = await start()
        await toPlay(play.id, "Portão")
        after(25)
        const doc = await CampaignPlans.findOne({ campaignId: world.id }).lean<CampaignPlanDoc>()
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { ...applyPlan(contentOf(doc), [remove("Portão")]) }, $inc: { revision: 1 } })
        const next = (await read(api(`${play.id}/script`, "POST", {}))) as PlayDto
        expect(track(next).at(-1)).toEqual([25, null])
    })

    it("a partida aberta antes da entrega ganha a linha na leitura e a grava na primeira mudança", async () => {
        const { play } = await start()
        await toPlay(play.id, "Portão")
        await plays().updateOne({ _id: play.id }, { $unset: { pace: 1 } })
        after(30)
        expect((await load(play.id)).state.pace).toMatchObject({ legacy: true, settings: null, track: [{ at: START, sceneId: null }] })
        expect((await plays().findOne({ _id: play.id }))!.pace).toBeUndefined()
        await toPlay(play.id, "Altar", { rev: 1 })
        expect((await plays().findOne({ _id: play.id }))!.pace).toMatchObject({ legacy: true, track: [{ at: START }, { at: START + 30 * MIN, sceneId: P("Altar") }] })
        // A que já estava encerrada fica sem ritmo, e continua legível.
        await plays().updateOne({ _id: play.id }, { $set: { status: "closed", endedAt: Date.now() }, $unset: { pace: 1 } })
        const closed = await load(play.id)
        expect([closed.state.pace, closed.suggestedPace]).toEqual([undefined, null])
    })
})

describe("ajuste e avisos", () => {
    it("salva com revisão própria, limpa o que saiu do roteiro e rearma os avisos", async () => {
        const { play } = await start()
        const { state } = await send(`${play.id}/pace/settings`, settings({ climax: P("sumiu"), reserves: { [P("Altar")]: 90, [P("sumiu")]: 10 } }))
        expect(state.pace).toMatchObject({ settingsRevision: 1, settings: { climax: null, reserves: { [P("Altar")]: 90 } } })
        expect((await send(`${play.id}/pace/settings`, settings(), { status: 409 })).code).toBe("REVISION_CONFLICT")
        const dismissed = await send(`${play.id}/pace/dismiss`, { key: "climax:1" })
        expect(dismissed.state.pace!.dismissed).toEqual(["climax:1"])
        // Repetido ou de um ajuste antigo: não grava nada.
        for (const key of ["climax:1", "climax:0", "qualquer"]) expect((await send(`${play.id}/pace/dismiss`, { key })).revision).toBe(dismissed.revision)
        expect((await send(`${play.id}/pace/settings`, settings(), { rev: 1 })).state.pace).toMatchObject({ settingsRevision: 2, dismissed: [] })
    })

    it("recusa valores fora dos limites e uma hora de término impossível", async () => {
        const { play } = await start()
        for (const over of [{ epilogue: 241 }, { reserves: { [P("Altar")]: 0 } }, { end: { type: "played" as const, minutes: 5 } }, { end: { type: "clock" as const, at: START - MIN } }, { end: { type: "clock" as const, at: START + 25 * 60 * MIN } }]) await send(`${play.id}/pace/settings`, settings(over), { status: 400 })
        expect((await load(play.id)).state.pace!.settings).toBeNull()
    })

    it("só o mestre lê e muda, o aviso leva só a campanha, e a auditoria não cita cena nem hora", async () => {
        await oneShot()
        const { play } = await start()
        publish.mockClear()
        await send(`${play.id}/pace/settings`, settings())
        await send(`${play.id}/pace/clock`, { paused: true })
        await send(`${play.id}/pace/clock`, { paused: false }, { rev: 1 })
        for (const as of [U.A, U.B]) {
            await read(api(play.id, "GET", undefined, { as }), 403)
            for (const [path, body] of [["clock", { paused: true }], ["settings", settings()], ["dismiss", { key: "end:1" }]] as const) await send(`${play.id}/pace/${path}`, body, { as, rev: 2, status: 403 })
        }
        expect(publish.mock.calls.length).toBeGreaterThan(0)
        for (const [channels, , payload] of publish.mock.calls) expect([channels, payload]).toEqual([[expect.stringContaining(U.gm)], { campaignId: world.id }])
        const rows = JSON.stringify(audit.mock.calls)
        for (const action of ["ajustar-ritmo", "pausar-ritmo", "retomar-ritmo"]) expect(rows).toContain(action)
        expect(rows).not.toMatch(new RegExp(`Altar|${P("Altar")}|${START + 240 * MIN}|epilogue`))
    })

    it("encerrada, a partida não aceita mais mudança de ritmo", async () => {
        const { play } = await start()
        await read(api(`${play.id}/end`, "POST", {}))
        expect((await send(`${play.id}/pace/clock`, { paused: true }, { status: 409 })).code).toBe("PLAY_CLOSED")
    })
})

describe("medição", () => {
    const difference = (direction: string) => published("dndicas_campaign_pacing_difference_minutes_sum", { direction })
    const used = () => outcomes("pacing.use").ok ?? 0

    it("conta uma vez, ao encerrar, quanto a partida passou do combinado", async () => {
        await oneShot()
        const { play } = await start()
        const before = [used(), difference("late"), difference("early")]
        after(255)
        const operation = op()
        for (let i = 0; i < 2; i++) await read(api(`${play.id}/end`, "POST", {}, { operation }))
        await read(api(`${play.id}/end`, "POST", {}))
        expect([used(), difference("late"), difference("early")]).toEqual([before[0]! + 1, before[1]! + 15, before[2]])
    })

    it("em tempo de jogo a pausa não conta como atraso, e desligado não conta nada", async () => {
        await oneShot()
        const first = (await start()).play.id
        const before = [used(), difference("early"), difference("late")]
        after(30)
        await send(`${first}/pace/clock`, { paused: true })
        after(90)
        await send(`${first}/pace/clock`, { paused: false }, { rev: 1 })
        after(280)
        await read(api(`${first}/end`, "POST", {}))
        expect([used(), difference("early"), difference("late")]).toEqual([before[0]! + 1, before[1]! + 20, before[2]])
        const { play, state } = await start()
        await send(`${play.id}/pace/settings`, { ...state.pace!.settings!, on: false })
        await read(api(`${play.id}/end`, "POST", {}))
        expect(used()).toBe(before[0]! + 1)
    })
})
