import { randomUUID } from "node:crypto"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { Draft } from "@/features/campaigns/battlemaps/schema"
import { EMPTY_DEFAULTS } from "@/features/campaigns/format/schema"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { CampaignModel } from "@/features/campaigns/models"
import { Versions } from "@/features/campaigns/models/battlemaps"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { MapAssets, Maps, MapVersions } from "@/features/campaigns/models/maps"
import { oneShotRuns } from "@/features/campaigns/models/oneshot"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { readyMarks, readyRuns } from "@/features/campaigns/models/ready"
import { sceneDescriptions } from "@/features/campaigns/models/scene-description"
import { castMembers } from "@/features/campaigns/models/cast"
import { Npcs } from "@/features/campaigns/models/preparation"
import { scenePreps } from "@/features/campaigns/models/scene-prep"
import { Scenes } from "@/features/campaigns/models/scenes"
import { sessionBlocks, sessionPreps } from "@/features/campaigns/models/session-prep"
import type { OneShotDto } from "@/features/campaigns/oneshot/dto"
import type { ReadyDto } from "@/features/campaigns/ready/dto"
import type { PlacesDto } from "@/features/campaigns/scene-prep/dto"
import { NO_EDIT } from "@/features/campaigns/scene-prep/schema"
import type { BattlemapCommand } from "@/features/campaigns/server/battlemaps/command"
import { castRoute } from "@/features/campaigns/server/cast/route"
import { holdCastWorker } from "@/features/campaigns/server/cast/wake"
import { sweepCast } from "@/features/campaigns/server/cast/worker"
import { oneShotRoute } from "@/features/campaigns/server/oneshot/route"
import { holdOneShotWorker } from "@/features/campaigns/server/oneshot/wake"
import { sweepOneShots } from "@/features/campaigns/server/oneshot/worker"
import { readyRoute } from "@/features/campaigns/server/ready/route"
import { holdReadyWorker } from "@/features/campaigns/server/ready/wake"
import { sweepReady } from "@/features/campaigns/server/ready/worker"
import { settleDescriptions } from "@/features/campaigns/server/scene-prep/describe"
import { scenePrepRoute } from "@/features/campaigns/server/scene-prep/route"
import { holdPlaceWorker } from "@/features/campaigns/server/scene-prep/wake"
import { sweepPlaces } from "@/features/campaigns/server/scene-prep/worker"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import { holdPrepWorker } from "@/features/campaigns/server/session-prep/wake"
import { sweepPreps } from "@/features/campaigns/server/session-prep/worker"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { fresh, preparation, results } from "../../telemetry/signals"
import { resetCast, SHEET, writer } from "../cast/mocks"
import { add, P, plan } from "../plan/build"
import { ai as scriptAi, part, resetPreps, sceneOf } from "../session-prep/mocks"
import { caller, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { U } from "../world/mocks"

/** Os recursos da mesa na one-shot: o mapa à espera do mestre, a falha e quando a Conferência fica mesmo utilizável. */
const maps = vi.hoisted(() => ({ command: vi.fn() }))
/** A cena cuja busca de imagens está fora do ar. */
const search = vi.hoisted(() => ({ broken: null as string | null }))
vi.mock("@/features/campaigns/server/scene-prep/candidates", async (original) => {
    const real = await original<typeof import("@/features/campaigns/server/scene-prep/candidates")>()
    return {
        ...real,
        findCandidates: async (...[campaignId, place]: Parameters<typeof real.findCandidates>) => {
            if (place.node.title === search.broken) throw new Error("fora do ar")
            return real.findCandidates(campaignId, place)
        },
    }
})
/** Segura a próxima leitura do gasto: é o que Parar espera antes de gravar. */
const spending = vi.hoisted(() => ({ gate: null as Promise<void> | null, reached: vi.fn() }))
vi.mock("@/features/campaigns/server/oneshot/spending", async (original) => {
    const real = await original<typeof import("@/features/campaigns/server/oneshot/spending")>()
    return {
        ...real,
        spentSince: async (...args: Parameters<typeof real.spentSince>) => {
            const { gate } = spending
            spending.gate = null
            const spent = await real.spentSince(...args)
            if (gate) {
                spending.reached()
                await gate
            }
            return spent
        },
    }
})
vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => {
    const { ai: scripts } = await import("../session-prep/mocks")
    const place = { text: JSON.stringify({ environment: "outdoor", columns: 30, rows: 20, description: "Um pátio de pedra com um portão ao norte.", outside: [] }), finishReason: "stop" }
    const { writer: sheets } = await import("../cast/mocks")
    return { generateAiText: async (call: { consumption: { origin: string } }) => (call.consumption.origin === "campaign-sessions" ? scripts.generate(call as never) : call.consumption.origin === "campaign-cast" ? sheets.generate(call as never) : place) }
})
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../session-prep/mocks")).structurer)
vi.mock("@/features/ai/server/image-generator", async () => (await import("../cast/mocks")).generator)
vi.mock("@/features/ai/server/settings", async () => ({ ...(await import("../cast/mocks")).settings, availability: async () => ({ available: true, reason: null }) }))
vi.mock("@/features/ai/server/battlemaps", () => ({ loadBattlemap: async () => ({ settings: { plan: { enabled: true, provider: "openai", model: "planta", maxOutputTokens: 2000 } } }) }))
vi.mock("@/features/perfix/server/access", async () => (await import("../cast/mocks")).access)
vi.mock("@/features/campaigns/server/battlemaps/command", () => ({ command: maps.command }))
vi.mock("@/features/campaigns/server/battlemaps/jobs", async (original) => ({ ...(await original<object>()), recover: vi.fn() }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U), notifyScenes: vi.fn() }))

const [NIGHT, GATE, TOWER] = [P("Noite 1"), P("Portão"), P("Torre")]
const call = caller("oneshot", (req, { params }) => (oneShotRoute as unknown as Handler)(req, { params: params.then((found) => ({ ...found, action: (found as { path?: string[] }).path })) }))
const ready = caller("ready", readyRoute as unknown as Handler)
const script = caller("session-prep", sessionPrepRoute as unknown as Handler)
const places = caller("scene-prep", scenePrepRoute as unknown as Handler)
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
const latest = async (id?: string) => (await Versions.findOne(id ? { id } : {}).sort({ revision: -1 }).lean())!.data as Draft
const revise = async (change: (draft: Draft) => void, operation: string = op(), id?: string) => {
    const draft = await latest(id)
    change(draft)
    draft.revision++
    await Versions.create({ campaignId: world.id, owner: U.gm, id: draft.id, revision: draft.revision, operation, signature: "", data: draft })
    return draft
}
const commands = () => maps.command.mock.calls.map(([, sent]) => (sent as BattlemapCommand).cmd)
const planned = (id?: string) =>
    revise((draft) => {
        delete draft.job
        delete draft.running
        draft.current = { ...draft.current, plan: { rooms: [] } as never }
    }, op(), id)
const approve = (id?: string) => revise((draft) => void (draft.accepted = structuredClone(draft.current)), op(), id)
const broke = (stage: "plan" | "image", id?: string) =>
    revise((draft) => {
        delete draft.job
        delete draft.running
        Object.assign(draft, { error: "O provedor recusou.", failure: { stage, code: "provider" } })
    }, op(), id)
/** O rascunho que "Preparar tudo" abriu para uma cena. */
const draftOf = async (sceneId: string) => (await readyRuns().findOne({ _id: NIGHT }))!.steps.find((step) => step.key === `place:${sceneId}`)?.draft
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

const mapNamed = async (name: string) => {
    const entry = { campaignId: world.id, operation: op(), createdBy: U.gm }
    const asset = await MapAssets.create({ ...entry, width: 64, height: 64, size: 1, state: "ready", storageKey: `maps/${op()}`, mimeType: "image/png" })
    const map = await Maps.create({ ...entry, status: "active", name })
    const version = await MapVersions.create({ ...entry, command: "upload", mapId: String(map._id), version: 1, assetId: String(asset._id), grid: initialGrid, calibrated: true })
    await Maps.updateOne({ _id: map._id }, { $set: { currentVersionId: String(version._id) } })
    return { source: "map" as const, id: String(map._id), versionId: String(version._id) }
}
/** Na janela do lugar, aberta pela Conferência: o mestre escolhe um mapa que já existe, confere e liga ao roteiro. */
const chooseMap = async (source: Awaited<ReturnType<typeof mapNamed>>) => {
    const send = async (action: string, data: object) => {
        const { places: rows, planRevision } = (await read(places(`sessions/${NIGHT}`))) as PlacesDto
        const { run, sceneId } = rows.find((row) => row.id === GATE)!
        await read(places(`${GATE}/${action}`, "POST", action === "link" ? { ...data, seen: { sceneId, planRevision } } : data, { rev: run!.revision }), 202)
        await sweepPlaces({ schedule: false })
    }
    await send("choose", { kind: "map", source, edit: NO_EDIT, name: "Portão" })
    await send("review", { exposure: "players", findings: [] })
    await send("link", { name: "Portão" })
}

/** O roteiro escrito à mão: só o mapa do lugar falta. */
const writeScript = () => read(script(`${NIGHT}/blocks`, "POST", { id: randomUUID(), sceneId: GATE, index: null, content: { ...emptyBlock("development", "O portão"), text: "Dois guardas vigiam a muralha." } }))

setupWorld()
beforeEach(async () => {
    resetPreps()
    for (const hold of [holdOneShotWorker, holdReadyWorker, holdPlaceWorker, holdPrepWorker]) hold(true)
    maps.command.mockReset()
    search.broken = null
    spending.gate = null
    spending.reached.mockClear()
    maps.command.mockImplementation(async (_actor: unknown, { id, cmd, operation, input }: BattlemapCommand) => {
        const old = await Versions.findOne({ operation }).lean()
        if (old) return old.data
        if (cmd !== "create") return revise((draft) => Object.assign(draft, { job: op(), running: cmd, error: undefined, failure: undefined }), operation, id)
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
        // Sem mais nada a pedir, outra rodada nem começa.
        expect((await read(call("start", "POST", { level: "full", story: null, limitUsd: null }), 409)).code).toBe("NOTHING_TO_DO")
        await turn()
        expect(commands()).toEqual(["create", "plan", "image"])
        // Na Conferência, o pedido dele neste lugar continua valendo.
        await read(ready(`${NIGHT}/start`, "POST", { level: "full", scenes: null, only: [`place:${GATE}`], limitUsd: null }), 202)
        await until(() => expect(commands()).toEqual(["create", "plan", "image", "image"]))
    })
})

describe("um mapa à espera do mestre e outro com falha", () => {
    const place = async (sceneId: string) => (await conference()).items.find((item) => item.key === `place:${sceneId}`)!
    beforeEach(async () => {
        const nodes = [add("A cripta", "chapter"), add("Noite 1", "session", "A cripta"), add("Portão", "scene", "Noite 1", { summary: "Um portão guardado." }), add("Torre", "scene", "Noite 1", { summary: "Uma torre em ruínas." })]
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: plan(...nodes) })
        await writeScript()
        await read(script(`${NIGHT}/blocks`, "POST", { id: randomUUID(), sceneId: TOWER, index: null, content: { ...emptyBlock("development", "A torre"), text: "Corvos vigiam a torre." } }))
    })

    it("a falha aparece com Continuar, que repete só ela e mantém a planta à espera", async () => {
        await start("full")
        await until(() => expect(commands().filter((cmd) => cmd === "plan")).toHaveLength(2))
        const [gate, tower] = [(await draftOf(GATE))!, (await draftOf(TOWER))!]
        await planned(gate)
        await broke("plan", tower)
        const failed = await stopped("failed")
        expect(failed).toMatchObject({ next: "continue", run: { step: "resources" } })
        expect(failed.run!.failure).toBe("Torre: O provedor recusou.")
        expect(await place(GATE)).toMatchObject({ state: "decide", draft: gate })

        maps.command.mockClear()
        await onRun("continue")
        await until(() => expect(commands()).toEqual(["plan"]))
        expect((maps.command.mock.calls[0]![1] as BattlemapCommand).id).toBe(tower)
        await planned(tower)
        expect(await stopped("waiting")).toMatchObject({ next: "maps" })
        expect([await draftOf(GATE), await draftOf(TOWER)]).toEqual([gate, tower])
        await approve(gate)
        await until(() => expect(commands()).toEqual(["plan", "image"]))
        expect((maps.command.mock.calls[1]![1] as BattlemapCommand).id).toBe(gate)
        expect((await Versions.distinct("id")).sort()).toEqual([gate, tower].sort())
    })

    it("a arte que pode ter sido cobrada não interrompe a espera do outro mapa", async () => {
        await start("full")
        await until(() => expect(commands().filter((cmd) => cmd === "plan")).toHaveLength(2))
        const [gate, tower] = [(await draftOf(GATE))!, (await draftOf(TOWER))!]
        await planned(gate)
        await planned(tower)
        await stopped("waiting")
        await approve(tower)
        await until(() => expect(commands()).toContain("image"))
        await broke("image", tower)
        await until(async () => expect((await place(TOWER)).state).toBe("failed"))
        await turn()
        expect(await stopped("waiting")).toMatchObject({ next: "maps" })
    })

    it("Continuar com a preparação da sessão ainda andando espera ela parar e então repete a falha", async () => {
        await start("full")
        await until(() => expect(commands().filter((cmd) => cmd === "plan")).toHaveLength(2))
        const [gate, tower] = [(await draftOf(GATE))!, (await draftOf(TOWER))!]
        await planned(gate)
        await broke("plan", tower)
        await stopped("failed")
        // Aprovar a planta põe a mesma preparação para andar de novo.
        await approve(gate)
        await until(() => expect(commands().filter((cmd) => cmd === "image")).toHaveLength(1))
        await onRun("continue")
        await turn()
        await turn()
        expect((await oneShotRuns().findOne({}))!.state).toBe("running")
        expect(commands().filter((cmd) => cmd === "plan")).toHaveLength(2)
        await revise((draft) => {
            delete draft.job
            delete draft.running
            draft.current = { ...draft.current, asset: { id: op() } as never }
        }, op(), gate)
        await until(() => expect(commands().filter((cmd) => cmd === "plan")).toHaveLength(3))
        expect(commands().filter((cmd) => cmd === "image")).toHaveLength(1)
        await planned(tower)
        expect(await stopped("waiting")).toMatchObject({ next: "maps" })
        expect(await place(GATE)).toMatchObject({ state: "decide", draft: gate })
    })

    it("no Reuso, repetir a busca que falhou não perde a escolha de imagem que espera em outro lugar", async () => {
        const { id } = await mapNamed("Portão")
        search.broken = "Torre"
        await start("reuse")
        const failed = await stopped("failed")
        expect(failed.next).toBe("continue")
        expect(failed.run!.failure).toMatch(/^Torre: /)
        search.broken = null
        await onRun("continue")
        expect(await stopped("waiting")).toMatchObject({ next: "maps" })
        expect((await readyRuns().findOne({ _id: NIGHT }))!.steps.find((step) => step.key === `place:${GATE}`)).toMatchObject({ state: "waiting" })
        await Maps.deleteMany({ _id: id })
    })
})

describe("one-shot depois de Preparar tudo pela Conferência", () => {
    it("no Narrativo, prepara o que falta sem herdar a planta que esperava no Completo", async () => {
        await writeScript()
        await read(ready(`${NIGHT}/start`, "POST", { level: "full", scenes: null, limitUsd: null }), 202)
        await until(() => expect(commands()).toEqual(["create", "plan"]))
        await planned()
        await until(async () => expect((await readyRuns().findOne({ _id: NIGHT }))!.state).toBe("waiting"))
        const { id } = await latest()
        const letter = { id: randomUUID(), name: "Carta do duque", ref: null, count: 1, type: "document" }
        await read(script(`${NIGHT}/blocks`, "POST", { id: randomUUID(), sceneId: GATE, index: null, content: { ...emptyBlock("reward", "O baú"), items: [letter] } }))

        await start("narrative")
        expect(await stopped("done")).toMatchObject({ next: "check", tableReady: false })
        const run = (await readyRuns().findOne({ _id: NIGHT }))!
        expect(run).toMatchObject({ level: "narrative", state: "done" })
        expect(run.steps.map(({ name, state }) => ({ name, state }))).toEqual([{ name: "Carta do duque", state: "done" }])
        expect(preparation("oneshot_pauses_total")).toEqual({})
        // O rascunho continua na Conferência, à espera do mestre.
        expect((await conference()).items.find((item) => item.key === `place:${GATE}`)).toMatchObject({ state: "decide", draft: id })
        expect(commands()).toEqual(["create", "plan"])
    })
})

describe("o que a rodada deixou nos recursos (DND-181)", () => {
    const nineRooms = async () => {
        await CampaignPlans.deleteMany({})
        const rooms = Array.from({ length: 8 }, (_, i) => add(`Sala ${i + 1}`, "scene", "Noite 1", { summary: "Uma sala." }))
        await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Noite 1", "session", "A cripta"), add("Portão", "scene", "Noite 1", { summary: "Um portão guardado." }), ...rooms), revision: 1, editedAt: new Date(), updatedBy: U.gm })
    }
    it("nove buscas sem resultado aparecem no resumo, mesmo depois de a Conferência começar outra rodada", async () => {
        await nineRooms()
        await writeScript()
        await start("reuse")
        const none = [{ kind: "place", result: "none", count: 9 }]
        const done = await stopped("done")
        expect(done).toMatchObject({ tableReady: false, next: "check", run: { state: "done", results: none } })
        expect(done.sessions[0]!.pending).toEqual([{ kind: "place", state: "missing", count: 9 }])
        await read(ready(`${NIGHT}/start`, "POST", { level: "reuse", scenes: [GATE], limitUsd: null }), 202)
        expect((await load()).run!.results).toEqual(none)
    })

    describe("com uma ficha de dois PV", () => {
        const work = async () => {
            await castMembers().updateMany({}, { $set: { next: 0 } })
            await sweepCast({ schedule: false })
        }
        /** Começa pela one-shot, como o mestre, e anda até ela terminar. */
        const prepare = async (level = "narrative") => {
            await start(level)
            await until(async () => {
                await work()
                expect((await oneShotRuns().findOne({}))!.state).toBe("done")
            })
            return load()
        }
        /** Como uma ficha de antes da correção existir, agora com uma fonte que diz o PV. */
        const old = () => castMembers().updateMany({}, { $unset: { fix: "" }, $set: { "sheet.guidance": "Ela tem 105 pontos de vida." } })
        const clear = () => Promise.all([castMembers().deleteMany({}), Npcs.deleteMany({}), JournalEntries.deleteMany({ campaignId: world.id })])
        beforeEach(async () => {
            holdCastWorker(true)
            resetCast()
            await clear()
            writer.answer = (prompt) => (prompt.includes("Conflito:") ? { hitPointsFormula: "14d8 + 42" } : { sheet: { ...SHEET, hitPointsFormula: "105 (8d8 + 24)", attributes: { ...SHEET.attributes, constitution: 16 } }, origins: [] })
            await read(script(`${NIGHT}/blocks`, "POST", { id: randomUUID(), sceneId: GATE, index: null, content: { ...emptyBlock("npc", "Mira"), objective: "Guardar o portão." } }))
            await linkScene()
        })
        afterEach(clear)

        it("com nove buscas vazias e uma ficha corrigível, a retomada só corrige a ficha; Completo ainda cobre os lugares", async () => {
            await nineRooms()
            expect(await prepare("reuse")).toMatchObject({ next: "check", run: { results: [{ kind: "cast", result: "made", count: 1 }, { kind: "place", result: "none", count: 9 }] } })
            const revisions = async () => (await scenePreps().find({}).sort({ _id: 1 }).toArray()).map(({ _id, revision }) => [_id, revision])
            const searched = await revisions()
            expect(searched).toHaveLength(9)
            const estimate = (level: string) => read(call("estimate", "POST", { level, story: null })) as Promise<{ usd: number; partial: boolean }>
            // Gerar os mapas não tem preço conhecido: a estimativa do Completo diz que os inclui.
            expect([await estimate("reuse"), await estimate("full")]).toMatchObject([{ usd: 0, partial: false }, { usd: 0, partial: true }])
            // Sem a ficha, não há o que retomar no Reuso, nem pela API.
            expect((await read(call("start", "POST", { level: "reuse", story: null, limitUsd: null }), 409)).code).toBe("NOTHING_TO_DO")

            await old()
            expect(await load()).toMatchObject({ next: "start" })
            const again = await prepare("reuse")
            expect(await revisions()).toEqual(searched)
            // O resumo não esquece as buscas, e o botão não volta por causa delas.
            expect(again).toMatchObject({ next: "check", run: { results: [{ kind: "cast", result: "made", count: 1 }, { kind: "place", result: "none", count: 9 }] } })
            expect((await Npcs.findOne({ campaignId: world.id }).lean())!.hpMax).toBe(105)

            // As buscas feitas pela Conferência contam igual: sem rodada da one-shot, também não há o que oferecer.
            const mine = (await oneShotRuns().findOne({}))!
            await oneShotRuns().deleteMany({})
            expect(await load()).toMatchObject({ next: "check", run: null })
            await oneShotRuns().insertOne(mine)

            // Um pedido do mestre na Conferência procura de novo.
            await read(ready(`${NIGHT}/start`, "POST", { level: "reuse", scenes: [GATE], limitUsd: null }), 202)
            await until(async () => expect((await readyRuns().findOne({ _id: NIGHT }))!.state).toBe("done"))
            const later = new Map((await revisions()) as [string, number][])
            for (const [id, revision] of searched as [string, number][]) expect(later.get(id)! > revision, id).toBe(id === GATE)
            await start("full")
            await until(() => expect(commands()).toContain("plan"))
        })

        it.each([["antes", ["Noite 1", "Noite 2"]], ["depois", ["Noite 2", "Noite 1"]]])("as buscas vazias de uma sessão ficam no resumo quando só outra tem o que corrigir (%s dela)", async (_, nights) => {
            await CampaignPlans.deleteMany({})
            const rooms = Array.from({ length: 9 }, (_, i) => add(`Sala ${i + 1}`, "scene", "Noite 2", { summary: "Uma sala." }))
            await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), ...nights.map((name) => add(name, "session", "A cripta")), add("Portão", "scene", "Noite 1", { summary: "Um portão guardado." }), ...rooms), revision: 1, editedAt: new Date(), updatedBy: U.gm })
            await linkScene()
            await read(script(`${P("Noite 2")}/blocks`, "POST", { id: randomUUID(), sceneId: P("Sala 1"), index: null, content: { ...emptyBlock("development", "O silêncio"), text: "Nada se move." } }))
            const left = [{ kind: "cast", result: "made", count: 1 }, { kind: "place", result: "none", count: 9 }]
            expect((await prepare("reuse")).run!.results).toEqual(left)
            const revisions = async () => (await scenePreps().find({}).sort({ _id: 1 }).toArray()).map(({ _id, revision }) => [_id, revision])
            const searched = await revisions()

            await old()
            const again = await prepare("reuse")
            expect(await revisions()).toEqual(searched)
            expect(again).toMatchObject({ next: "check", tableReady: false, run: { results: left } })
            // Fica guardado: a Conferência trocar a rodada daquela sessão não o apaga.
            await readyRuns().deleteMany({})
            expect((await load()).run!.results).toEqual(left)
        })

        it("a Conferência troca a rodada antes de o coordenador ler: o resultado fica e nada é pedido de novo", async () => {
            await start("narrative")
            const mine = async () => (await oneShotRuns().findOne({}))!.resources[NIGHT]!
            await vi.waitFor(async () => {
                await oneShotRuns().updateMany({}, { $set: { next: 0 } })
                await sweepOneShots({ schedule: false })
                expect(await readyRuns().countDocuments({ _id: NIGHT })).toBe(1)
            })
            // Daqui em diante só a Conferência e o elenco andam.
            await vi.waitFor(async () => {
                await readyRuns().updateMany({}, { $set: { next: 0 } })
                await sweepReady({ schedule: false })
                await work()
                expect((await readyRuns().findOne({ _id: NIGHT }))!.state).toBe("done")
            }, 30000)
            const { operation, ...before } = await mine()
            expect(before).toEqual({ seen: false })
            const made = [{ kind: "cast", result: "made", count: 1 }]
            await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": GATE }, { $set: { "nodes.$.sceneId": null } })
            // O último passo ainda aparece em aberto na leitura do pedido, e o coordenador da sessão o fecha antes da troca.
            const { state, steps, updatedAt } = (await readyRuns().findOne({ _id: NIGHT }))!
            await readyRuns().updateOne({ _id: NIGHT }, { $set: { state: "waiting", steps: steps.map((step) => ({ ...step, state: "waiting" as const })) } })
            const collection = Object.getPrototypeOf(readyRuns()) as ReturnType<typeof readyRuns>
            const replace = collection.findOneAndReplace
            const swap = vi.spyOn(collection, "findOneAndReplace").mockImplementationOnce(async function (this: unknown, ...args: unknown[]) {
                await readyRuns().updateOne({ _id: NIGHT }, { $set: { state, steps, updatedAt: updatedAt + 1 } })
                return (replace as (...all: unknown[]) => unknown).apply(this, args)
            } as never)
            for (const next of ["reuse", "full"]) {
                await read(ready(`${NIGHT}/start`, "POST", { level: next, scenes: null, limitUsd: null }), 202)
                expect((await load()).run!.results).toEqual(made)
                await readyRuns().updateOne({ _id: NIGHT }, { $set: { state: "done" } })
            }
            swap.mockRestore()
            // Mesmo com outra ficha a corrigir, a rodada que o mestre abriu não é trocada por esta.
            await old()
            const theirs = (await readyRuns().findOne({ _id: NIGHT }))!.operation
            await until(async () => expect((await oneShotRuns().findOne({}))!.state).toBe("done"))
            expect(await mine()).toMatchObject({ operation, seen: true })
            expect((await readyRuns().findOne({ _id: NIGHT }))!.operation).toBe(theirs)
            expect((await load()).run!.results).toEqual(made)
        })

        it("a única pendência é uma ficha que aceita correção: a one-shot a prepara em vez de mandar à Conferência", async () => {
            const cast = caller("cast", castRoute as unknown as Handler)
            const { members } = (await read(cast(NIGHT))) as { members: { id: string; revision: number }[] }
            await read(cast(`${NIGHT}/prepare`, "POST", { items: members.map(({ id, revision }) => ({ id, revision })), images: "none" }), 202)
            await vi.waitFor(async () => {
                await work()
                expect(await castMembers().countDocuments({ busy: true })).toBe(0)
            })
            await old()
            expect((await conference()).items.filter((item) => item.state !== "ready")).toMatchObject([{ name: "Mira", state: "decide", canPrepare: true }])
            expect(await load()).toMatchObject({ next: "start", tableReady: false, run: null })
            expect(await prepare()).toMatchObject({ tableReady: true, run: { results: [{ kind: "cast", result: "made", count: 1 }] } })
            expect((await Npcs.findOne({ campaignId: world.id }).lean())!.hpMax).toBe(105)
        })

        it("reaberta depois de uma rodada concluída, oferece preparar só enquanto a ficha aceita correção", async () => {
            // Sem fonte que diga o PV, a rodada termina com a decisão: é da Conferência.
            expect(await prepare()).toMatchObject({ next: "check", tableReady: false, run: { state: "done" } })
            await old()
            expect(await load()).toMatchObject({ next: "start", run: { state: "done" } })
            expect(await prepare()).toMatchObject({ next: "check", tableReady: true, run: { state: "done" } })
        })

        it("o resultado da última etapa continua no resumo depois de a sessão ser jogada", async () => {
            await prepare()
            await old()
            const made = [{ kind: "cast", result: "made", count: 1 }]
            expect(await prepare()).toMatchObject({ tableReady: true, run: { results: made } })

            const entry = await JournalEntries.collection.insertOne({ campaignId: world.id, deletedAt: null, happened: true } as never)
            await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": NIGHT }, { $set: { "nodes.$.entryId": String(entry.insertedId) } })
            const played = await load()
            expect(played.sessions).toMatchObject([{ lived: true }])
            expect(played.run!.results).toEqual(made)
            await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": NIGHT }, { $set: { "nodes.$.entryId": null } })
            await JournalEntries.deleteMany({ campaignId: world.id })
            // Nem a rodada seguinte da Conferência o apaga.
            await readyRuns().updateOne({ _id: NIGHT }, { $set: { operation: op(), steps: [] } })
            expect((await load()).run!.results).toEqual(made)
        })
    })
})

describe("a mesma operação com mais de um desfecho", () => {
    beforeEach(writeScript)
    it("duas falhas seguidas contam um resultado só, e cada uma delas entra nas falhas", async () => {
        await start("full")
        await until(() => expect(commands()).toEqual(["create", "plan"]))
        await broke("plan")
        const { run } = await stopped("failed")
        expect(results("oneshot.prepare")).toEqual({ partial: 1 })
        expect(preparation("failures_total", "oneshot.prepare")).toEqual({ internal: 1 })

        await onRun("continue")
        await until(() => expect(commands()).toEqual(["create", "plan", "plan"]))
        await broke("plan")
        expect((await stopped("failed")).run!.id).toBe(run!.id)
        expect(results("oneshot.prepare")).toEqual({ partial: 1 })
        expect(preparation("failures_total", "oneshot.prepare")).toEqual({ internal: 2 })
        expect(preparation("requests_total", "oneshot.prepare")).toEqual({ one: 1 })
        expect(preparation("resumes_total", "oneshot.prepare")).toEqual({ master: 1 })

        // Outro pedido é outra operação, e conta de novo.
        await read(call("start", "POST", { level: "full", story: null, limitUsd: null }), 202)
        await until(() => expect(commands()).toHaveLength(4))
        await broke("plan")
        await stopped("failed")
        expect(results("oneshot.prepare")).toEqual({ partial: 2 })
    })

    it("parar, continuar e parar conta uma parada", async () => {
        await start("full")
        await until(() => expect(commands()).toEqual(["create", "plan"]))
        await planned()
        await stopped("waiting")
        await onRun("cancel")
        await onRun("continue")
        await stopped("waiting")
        await onRun("cancel")
        expect(results("oneshot.prepare")).toEqual({ cancelled: 1 })
    })

    it("um Parar atrasado, de antes de Continuar, não para a rodada retomada nem conta outra parada", async () => {
        await start("full")
        await until(() => expect(commands()).toEqual(["create", "plan"]))
        await planned()
        await stopped("waiting")
        const { promise, resolve } = Promise.withResolvers<void>()
        spending.gate = promise
        const late = onRun("cancel")
        await vi.waitFor(() => expect(spending.reached).toHaveBeenCalled())
        await onRun("cancel")
        expect(results("oneshot.prepare")).toEqual({ cancelled: 1 })
        await onRun("continue")
        resolve()
        await late
        expect((await oneShotRuns().findOne({}))!.state).toBe("running")
        expect(results("oneshot.prepare")).toEqual({ cancelled: 1 })

        // O que vem depois de Continuar para a rodada, sem contar de novo.
        expect(await stopped("waiting")).toMatchObject({ next: "maps" })
        await onRun("cancel")
        expect((await load()).run!.state).toBe("canceled")
        expect(results("oneshot.prepare")).toEqual({ cancelled: 1 })
    })
})

describe("a coleta do tempo até a mesa", () => {
    it("depois de uma falha, o mapa que o mestre liga à mão conclui o tempo, uma vez só", async () => {
        await writeScript()
        await start("full")
        await until(() => expect(commands()).toEqual(["create", "plan"]))
        await broke("plan")
        await stopped("failed")
        await conference()
        expect(preparation("oneshot_ready_seconds_count")).toEqual({})

        const source = await mapNamed("Muralha")
        await chooseMap(source)
        expect((await conference()).items.map((item) => item.state)).toEqual(["ready", "ready"])
        expect(Object.values(preparation("oneshot_ready_seconds_count"))).toEqual([1])
        await conference()
        expect(await load()).toMatchObject({ tableReady: true, next: "check", run: { state: "failed" } })
        expect(Object.values(preparation("oneshot_ready_seconds_count"))).toEqual([1])
        // O desfecho da rodada continua um só.
        expect(results("oneshot.prepare")).toEqual({ partial: 1 })
        await Maps.deleteMany({ _id: source.id })
    })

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

        await linkScene()
        expect((await conference()).items.map((item) => item.state)).toEqual(["ready", "ready"])
        expect(Object.values(preparation("oneshot_ready_seconds_count"))).toEqual([1])
        // Ler de novo, em qualquer das duas telas, não conta outra vez.
        await conference()
        expect(await load()).toMatchObject({ tableReady: true })
        expect(Object.values(preparation("oneshot_ready_seconds_count"))).toEqual([1])
    })
})
