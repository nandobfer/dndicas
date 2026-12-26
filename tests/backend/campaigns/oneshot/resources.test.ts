import { randomUUID } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { Draft } from "@/features/campaigns/battlemaps/schema"
import { EMPTY_DEFAULTS } from "@/features/campaigns/format/schema"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { CampaignModel } from "@/features/campaigns/models"
import { Versions } from "@/features/campaigns/models/battlemaps"
import { MapAssets, Maps, MapVersions } from "@/features/campaigns/models/maps"
import { oneShotRuns } from "@/features/campaigns/models/oneshot"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { readyMarks, readyRuns } from "@/features/campaigns/models/ready"
import { sceneDescriptions } from "@/features/campaigns/models/scene-description"
import { scenePreps } from "@/features/campaigns/models/scene-prep"
import { Scenes } from "@/features/campaigns/models/scenes"
import { sessionBlocks, sessionPreps } from "@/features/campaigns/models/session-prep"
import type { OneShotDto } from "@/features/campaigns/oneshot/dto"
import type { ReadyDto } from "@/features/campaigns/ready/dto"
import type { BattlemapCommand } from "@/features/campaigns/server/battlemaps/command"
import { oneShotRoute } from "@/features/campaigns/server/oneshot/route"
import { holdOneShotWorker } from "@/features/campaigns/server/oneshot/wake"
import { sweepOneShots } from "@/features/campaigns/server/oneshot/worker"
import { readyRoute } from "@/features/campaigns/server/ready/route"
import { holdReadyWorker } from "@/features/campaigns/server/ready/wake"
import { sweepReady } from "@/features/campaigns/server/ready/worker"
import { settleDescriptions } from "@/features/campaigns/server/scene-prep/describe"
import { holdPlaceWorker } from "@/features/campaigns/server/scene-prep/wake"
import { sweepPlaces } from "@/features/campaigns/server/scene-prep/worker"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import { holdPrepWorker } from "@/features/campaigns/server/session-prep/wake"
import { sweepPreps } from "@/features/campaigns/server/session-prep/worker"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { fresh, preparation, results } from "../../telemetry/signals"
import { add, P, plan } from "../plan/build"
import { ai as scriptAi, part, resetPreps, sceneOf } from "../session-prep/mocks"
import { caller, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"

/** Os recursos da mesa na one-shot: o mapa à espera do mestre, a falha e quando a Conferência fica mesmo utilizável. */
const maps = vi.hoisted(() => ({ command: vi.fn() }))
vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => {
    const { ai: scripts } = await import("../session-prep/mocks")
    const place = { text: JSON.stringify({ environment: "outdoor", columns: 30, rows: 20, description: "Um pátio de pedra com um portão ao norte.", outside: [] }), finishReason: "stop" }
    return { generateAiText: async (call: { consumption: { origin: string } }) => (call.consumption.origin === "campaign-sessions" ? scripts.generate(call as never) : place) }
})
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../session-prep/mocks")).structurer)
vi.mock("@/features/ai/server/image-generator", async () => (await import("../cast/mocks")).generator)
vi.mock("@/features/ai/server/settings", async () => ({ ...(await import("../cast/mocks")).settings, availability: async () => ({ available: true, reason: null }) }))
vi.mock("@/features/ai/server/battlemaps", () => ({ loadBattlemap: async () => ({ settings: { plan: { enabled: true, provider: "openai", model: "planta", maxOutputTokens: 2000 } } }) }))
vi.mock("@/features/perfix/server/access", async () => (await import("../cast/mocks")).access)
vi.mock("@/features/campaigns/server/battlemaps/command", () => ({ command: maps.command }))
vi.mock("@/features/campaigns/server/battlemaps/jobs", async (original) => ({ ...(await original<object>()), recover: vi.fn() }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U), notifyScenes: vi.fn() }))

const [NIGHT, GATE] = [P("Noite 1"), P("Portão")]
const call = caller("oneshot", (req, { params }) => (oneShotRoute as unknown as Handler)(req, { params: params.then((found) => ({ ...found, action: (found as { path?: string[] }).path })) }))
const ready = caller("ready", readyRoute as unknown as Handler)
const script = caller("session-prep", sessionPrepRoute as unknown as Handler)
const load = () => read(call("")) as Promise<OneShotDto>
const conference = () => read(ready(NIGHT)) as Promise<ReadyDto>
const start = (level: string) => read(call("start", "POST", { level, story: null, limitUsd: null }), 202)
const onRun = async (action: string, status = 200) => read(call(action, "POST", {}, { operation: (await load()).run!.id }), status)

const turn = async () => {
    const soon = { $set: { next: 0 } }
    await oneShotRuns().updateMany({}, soon)
    await sweepOneShots({ schedule: false })
    await Promise.all([sessionPreps().updateMany({}, soon), readyRuns().updateMany({}, soon), scenePreps().updateMany({}, soon)])
    await sweepPreps({ schedule: false })
    await sweepReady({ schedule: false })
    await sweepPlaces({ schedule: false })
    await settleDescriptions()
}
/** Anda até a condição valer: as filas trabalham em segundo plano. */
const until = (check: () => unknown) =>
    vi.waitFor(async () => {
        await turn()
        await check()
    }, 30000)
const stopped = async (state: string) => {
    await until(async () => expect((await oneShotRuns().findOne({}))!.state).toBe(state))
    return load()
}

/** O Battlemaps simulado: cada geração fica em andamento até o teste terminar. */
const latest = async () => (await Versions.findOne({}).sort({ revision: -1 }).lean())!.data as Draft
const revise = async (change: (draft: Draft) => void, operation: string = op()) => {
    const draft = await latest()
    change(draft)
    draft.revision++
    await Versions.create({ campaignId: world.id, owner: U.gm, id: draft.id, revision: draft.revision, operation, signature: "", data: draft })
    return draft
}
const commands = () => maps.command.mock.calls.map(([, sent]) => (sent as BattlemapCommand).cmd)
const planned = () =>
    revise((draft) => {
        delete draft.job
        delete draft.running
        draft.current = { ...draft.current, plan: { rooms: [] } as never }
    })
const approve = () => revise((draft) => void (draft.accepted = structuredClone(draft.current)))
const broke = (stage: "plan" | "image") =>
    revise((draft) => {
        delete draft.job
        delete draft.running
        Object.assign(draft, { error: "O provedor recusou.", failure: { stage, code: "provider" } })
    })
/** O mestre liga, à mão, uma cena da mesa com mapa ao lugar do roteiro. */
const linkScene = async () => {
    const entry = { campaignId: world.id, operation: op(), createdBy: U.gm }
    const asset = await MapAssets.create({ ...entry, width: 64, height: 64, size: 1, state: "ready", storageKey: "maps/y", mimeType: "image/png" })
    const map = await Maps.create({ ...entry, status: "active", name: "Pátio" })
    const version = await MapVersions.create({ ...entry, command: "upload", mapId: String(map._id), version: 1, assetId: String(asset._id), grid: initialGrid, calibrated: true })
    const scene = await Scenes.create({ ...entry, name: "Pátio", mapId: String(map._id), mapVersionId: String(version._id), grid: initialGrid, revision: 1 })
    const { revision } = (await CampaignPlans.findOne({ campaignId: world.id }).lean())!
    await read(script(`${NIGHT}/scenes/${GATE}/resource`, "POST", { kind: "scene", id: String(scene._id) }, { rev: revision }))
}

/** O roteiro escrito à mão: só o mapa do lugar falta. */
const writeScript = () => read(script(`${NIGHT}/blocks`, "POST", { id: randomUUID(), sceneId: GATE, index: null, content: { ...emptyBlock("development", "O portão"), text: "Dois guardas vigiam a muralha." } }))

setupWorld()
beforeEach(async () => {
    resetPreps()
    for (const hold of [holdOneShotWorker, holdReadyWorker, holdPlaceWorker, holdPrepWorker]) hold(true)
    maps.command.mockReset()
    maps.command.mockImplementation(async (_actor: unknown, { cmd, operation, input }: BattlemapCommand) => {
        const old = await Versions.findOne({ operation }).lean()
        if (old) return old.data
        if (cmd !== "create") return revise((draft) => Object.assign(draft, { job: op(), running: cmd, error: undefined, failure: undefined }), operation)
        const draft = { id: op(), revision: 1, settings: input, grid: initialGrid, upload: false, current: { issues: [], resolved: [] } } as unknown as Draft
        await Versions.create({ campaignId: world.id, owner: U.gm, id: draft.id, revision: 1, operation, signature: "", data: draft })
        return draft
    })
    await Promise.all([oneShotRuns().deleteMany({}), readyRuns().deleteMany({}), readyMarks().deleteMany({}), sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), scenePreps().deleteMany({}), sceneDescriptions().deleteMany({}), Versions.deleteMany({}), AiConsumption.deleteMany({}), CampaignPlans.deleteMany({}), Scenes.deleteMany({})])
    await CampaignModel.updateOne({ _id: world.id }, { $set: { format: "one_shot", defaults: { ...EMPTY_DEFAULTS, sessions: 1, minutes: 240, players: 4 } } })
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Noite 1", "session", "A cripta"), add("Portão", "scene", "Noite 1", { summary: "Um portão guardado." })), revision: 1, editedAt: new Date(), updatedBy: U.gm })
    fresh()
})

describe("parar com um mapa à espera do mestre", () => {
    beforeEach(writeScript)
    it("Continuar volta a acompanhar o mesmo rascunho, sem refazer a planta nem encerrar sem ele", async () => {
        await start("full")
        await until(() => expect(commands()).toEqual(["create", "plan"]))
        await planned()
        expect(await stopped("waiting")).toMatchObject({ next: "maps" })
        const { id } = await latest()
        await onRun("cancel")
        expect(await load()).toMatchObject({ next: "continue", run: { state: "canceled" } })

        await onRun("continue")
        // Sem a aprovação, ela espera de novo: a rodada não termina com o mapa para trás.
        expect(await stopped("waiting")).toMatchObject({ next: "maps" })
        expect(commands()).toEqual(["create", "plan"])
        await approve()
        await until(() => expect(commands()).toEqual(["create", "plan", "image"]))
        expect(await Versions.distinct("id")).toEqual([id])
    })

    it("a planta aprovada enquanto a rodada estava parada segue para a arte ao continuar", async () => {
        await start("full")
        await until(() => expect(commands()).toEqual(["create", "plan"]))
        await planned()
        await stopped("waiting")
        await onRun("cancel")
        await approve()
        expect(await load()).toMatchObject({ next: "continue" })
        await onRun("continue")
        await until(() => expect(commands()).toEqual(["create", "plan", "image"]))
    })
})

describe("falha nos recursos", () => {
    beforeEach(writeScript)
    it("não encerra como pronta: diz o que falhou, e Continuar retoma o mesmo rascunho", async () => {
        await start("full")
        await until(() => expect(commands()).toEqual(["create", "plan"]))
        await broke("plan")
        const failed = await stopped("failed")
        expect(failed).toMatchObject({ next: "continue", run: { step: "resources" } })
        expect(failed.run!.failure).toContain("O provedor recusou.")
        expect(results("oneshot.prepare")).toEqual({ partial: 1 })
        expect(preparation("oneshot_ready_seconds_count")).toEqual({})
        const { id } = await latest()

        await onRun("continue")
        await until(() => expect(commands()).toEqual(["create", "plan", "plan"]))
        expect(await Versions.distinct("id")).toEqual([id])
        await planned()
        expect(await stopped("waiting")).toMatchObject({ next: "maps" })
    })

    it("a arte que pode ter sido cobrada não é pedida de novo pela one-shot: fica para o clique na Conferência", async () => {
        await start("full")
        await until(() => expect(commands()).toEqual(["create", "plan"]))
        await planned()
        await stopped("waiting")
        await approve()
        await until(() => expect(commands()).toEqual(["create", "plan", "image"]))
        await broke("image")
        expect(await stopped("done")).toMatchObject({ next: "check", tableReady: false })
        expect(results("oneshot.prepare")).toEqual({ partial: 1 })
        await onRun("continue", 409)
        await read(call("start", "POST", { level: "full", story: null, limitUsd: null }), 202)
        await stopped("done")
        expect(commands()).toEqual(["create", "plan", "image"])
        // Na Conferência, o pedido dele neste lugar continua valendo.
        await read(ready(`${NIGHT}/start`, "POST", { level: "full", scenes: null, only: [`place:${GATE}`], limitUsd: null }), 202)
        await until(() => expect(commands()).toEqual(["create", "plan", "image", "image"]))
    })
})

describe("a coleta do tempo até a mesa", () => {
    it("com mapa ausente no Narrativo, termina em parte, e o tempo só conta quando a Conferência fica sem pendência", async () => {
        const text = (value: string) => [part(value, [], true)]
        scriptAi.answers = {
            ...scriptAi.answers,
            outline: () => ({ scenes: [{ is: GATE, title: "Portão", type: "exploration", required: true, minutes: 200, summary: text("Um portão guardado."), involved: [], covers: [] }], clues: [] }),
            scene: (prompt) => ({ development: text(`Os guardas vigiam: ${sceneOf(prompt)}.`) }),
            frame: () => ({ opening: text("Um sino toca.") }),
        }
        await start("narrative")
        const done = await stopped("done")
        expect(done).toMatchObject({ next: "check", tableReady: false })
        expect(commands()).toEqual([])
        expect(results("oneshot.prepare")).toEqual({ partial: 1 })
        await conference()
        expect(preparation("oneshot_ready_seconds_count")).toEqual({})

        const { stamp } = (await conference()).items.find((item) => item.key === "script")!
        await read(ready(`${NIGHT}/check`, "POST", { key: "script", stamp }))
        await linkScene()
        expect((await conference()).items.map((item) => item.state)).toEqual(["ready", "ready"])
        expect(Object.values(preparation("oneshot_ready_seconds_count"))).toEqual([1])
        // Ler de novo, em qualquer das duas telas, não conta outra vez.
        await conference()
        expect(await load()).toMatchObject({ tableReady: true })
        expect(Object.values(preparation("oneshot_ready_seconds_count"))).toEqual([1])
    })
})
