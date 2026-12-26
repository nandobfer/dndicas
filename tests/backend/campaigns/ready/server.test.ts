import { randomUUID } from "node:crypto"
import sharp from "sharp"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { Draft } from "@/features/campaigns/battlemaps/schema"
import type { CastDto } from "@/features/campaigns/cast/dto"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { CampaignModel } from "@/features/campaigns/models"
import { Versions } from "@/features/campaigns/models/battlemaps"
import { encounters } from "@/features/campaigns/models/encounters"
import { castMembers } from "@/features/campaigns/models/cast"
import { JournalEntries, type JournalEntryDoc } from "@/features/campaigns/models/journal"
import { MapAssets, Maps, MapVersions } from "@/features/campaigns/models/maps"
import { Assets, Jobs } from "@/features/campaigns/models/media"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { playNotes, plays } from "@/features/campaigns/models/plays"
import { Npcs } from "@/features/campaigns/models/preparation"
import { readyMarks, readyRuns } from "@/features/campaigns/models/ready"
import { sceneDescriptions } from "@/features/campaigns/models/scene-description"
import { scenePreps } from "@/features/campaigns/models/scene-prep"
import { Scenes } from "@/features/campaigns/models/scenes"
import { sessionBlocks, sessionPreps } from "@/features/campaigns/models/session-prep"
import { structureStages } from "@/features/campaigns/models/structure"
import type { ReadyDto, ReadyEstimateDto } from "@/features/campaigns/ready/dto"
import { summaryOf } from "@/features/campaigns/ready/rules"
import type { BattlemapCommand } from "@/features/campaigns/server/battlemaps/command"
import { castRoute } from "@/features/campaigns/server/cast/route"
import { holdCastWorker } from "@/features/campaigns/server/cast/wake"
import { sweepCast } from "@/features/campaigns/server/cast/worker"
import { recoverReady } from "@/features/campaigns/server/ready/recovery"
import { readyRoute } from "@/features/campaigns/server/ready/route"
import { holdReadyWorker } from "@/features/campaigns/server/ready/wake"
import { sweepReady } from "@/features/campaigns/server/ready/worker"
import { editPlan } from "@/features/campaigns/server/plan/plan"
import { settleDescriptions } from "@/features/campaigns/server/scene-prep/describe"
import { scenePrepRoute } from "@/features/campaigns/server/scene-prep/route"
import { holdPlaceWorker } from "@/features/campaigns/server/scene-prep/wake"
import { sweepPlaces } from "@/features/campaigns/server/scene-prep/worker"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import { holdPrepWorker } from "@/features/campaigns/server/session-prep/wake"
import { sweepPreps } from "@/features/campaigns/server/session-prep/worker"
import { NO_EDIT } from "@/features/campaigns/scene-prep/schema"
import type { SessionPrepDto } from "@/features/campaigns/session-prep/dto"
import type { PrepContent } from "@/features/campaigns/session-prep/schema"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { MonsterModel } from "@/features/monsters/models/monster"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, preparation, results } from "../../telemetry/signals"
import { image, resetCast, SHEET, writer } from "../cast/mocks"
import { add, P, plan } from "../plan/build"
import { ai, resetPreps } from "../session-prep/mocks"
import { caller, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, storage, U } from "../world/mocks"

const maps = vi.hoisted(() => ({ describe: vi.fn(), command: vi.fn() }))
vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => {
    const [cast, preps] = await Promise.all([import("../cast/mocks"), import("../session-prep/mocks")])
    const by: Record<string, (call: never) => unknown> = { "campaign-cast": cast.writer.generate, "campaign-sessions": preps.ai.generate }
    return { generateAiText: async (call: { consumption: { origin: string } }) => (by[call.consumption.origin] ?? maps.describe)(call as never) }
})
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../session-prep/mocks")).structurer)
vi.mock("@/features/ai/server/image-generator", async () => (await import("../cast/mocks")).generator)
vi.mock("@/features/ai/server/settings", async () => ({ ...(await import("../cast/mocks")).settings, availability: async () => ({ available: true, reason: null }) }))
vi.mock("@/features/ai/server/battlemaps", () => ({ loadBattlemap: async () => ({ settings: { plan: { enabled: true, provider: "openai", model: "planta", maxOutputTokens: 2000 } } }) }))
vi.mock("@/features/perfix/server/access", async () => (await import("../cast/mocks")).access)
vi.mock("@/features/campaigns/server/battlemaps/command", () => ({ command: maps.command }))
vi.mock("@/features/campaigns/server/battlemaps/jobs", async (original) => ({ ...(await original<object>()), recover: vi.fn() }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U), notifyScenes: vi.fn() }))

const ONE = P("Noite 1")
const [GATE, MOAT] = [P("Portão"), P("Fosso")]
const api = caller("ready", readyRoute as unknown as Handler)
const script = caller("session-prep", sessionPrepRoute as unknown as Handler)
const cast = caller("cast", castRoute as unknown as Handler)
const places = caller("scene-prep", scenePrepRoute as unknown as Handler)
const load = () => read(api(ONE)) as Promise<ReadyDto>
const item = (dto: ReadyDto, name: string) => dto.items.find((row) => row.name === name)!
const states = (dto: ReadyDto) => Object.fromEntries(dto.items.map((row) => [row.name, row.state]))
const steps = (dto: ReadyDto) => Object.fromEntries(dto.run!.steps.map((row) => [row.name, row.state]))
const write = async (scene: string, content: PrepContent) => {
    const id = randomUUID()
    await read(script(`${ONE}/blocks`, "POST", { id, sceneId: scene, index: null, content }))
    return id
}
const fight = (name = "Goblin") => ({ ...emptyBlock("encounter", "Emboscada"), type: "combat", participants: [{ id: randomUUID(), name, ref: null, count: 3, role: "Cercam o grupo." }] }) as PrepContent
const catalogGoblin = () => MonsterModel.collection.insertOne({ name: "Goblin", originalName: "Goblin", status: "active", source: "Manual", description: "Pequeno e verde.", type: "humanoid", size: "S", alignment: "NE", armorClass: "15", hitPointsFormula: "2d6", speed: "9 m", challengeRating: "1/4", attributes: { strength: 8, dexterity: 14, constitution: 10, intelligence: 10, wisdom: 8, charisma: 8 } } as never)
const guide = () => ({ ...emptyBlock("npc", "Mira"), objective: "Levar o grupo à cripta." }) as PrepContent
const letter = () => ({ ...emptyBlock("reward", "O baú"), items: [{ id: randomUUID(), name: "Carta do duque", ref: null, count: 1, type: "document" }] }) as PrepContent
const body = (level = "narrative", over: object = {}) => ({ level, scenes: null, limitUsd: null, ...over })
const start = (level = "narrative", over: object = {}, status = 202, operation = op()) => read(api(`${ONE}/start`, "POST", body(level, over), { operation }), status) as Promise<ReadyDto & { code: string; error: string }>

/** Uma passada do coordenador e de cada fila, como as rotinas fariam. */
const turn = async () => {
    const soon = { $set: { next: 0 } }
    await readyRuns().updateMany({}, soon)
    await sweepReady({ schedule: false })
    await Promise.all([sessionPreps().updateMany({}, soon), castMembers().updateMany({}, soon), scenePreps().updateMany({}, soon)])
    await sweepPreps({ schedule: false })
    await sweepCast({ schedule: false })
    await sweepPlaces({ schedule: false })
    await settleDescriptions()
}
const settle = () =>
    vi.waitFor(async () => {
        await turn()
        const doc = await readyRuns().findOne({ _id: ONE })
        expect(doc!.state).not.toBe("running")
    }, 30000)
const run = async (level = "narrative", over: object = {}) => {
    await start(level, over)
    await settle()
    return load()
}

/** O Battlemaps simulado: guarda as revisões do rascunho como o de verdade, e cada geração fica em andamento até o teste terminar. */
const latest = async (id?: string) => (await Versions.findOne(id ? { id } : {}).sort({ revision: -1 }).lean())!.data as Draft
const revise = async (change: (draft: Draft) => void, operation: string = op()) => {
    const draft = await latest()
    change(draft)
    draft.revision++
    await Versions.create({ campaignId: world.id, owner: U.gm, id: draft.id, revision: draft.revision, operation, signature: "", data: draft })
    return draft
}
const commands = () => maps.command.mock.calls.map(([, call]) => (call as BattlemapCommand).cmd)
const finish = (stage: "plan" | "image") =>
    revise((draft) => {
        delete draft.job
        delete draft.running
        if (stage === "plan") draft.current = { ...draft.current, plan: { rooms: [] } as never }
        else draft.current = { ...draft.current, asset: "arte" }
    })
const approve = () => revise((draft) => void (draft.accepted = structuredClone(draft.current)))

const terrain = (block: string, value: string) => sessionBlocks().updateOne({ _id: block }, { $set: { "content.terrain": value } })
const planRevision = async () => (await CampaignPlans.findOne({ campaignId: world.id }).lean())!.revision
/** Liga pela página do roteiro, como o mestre faria. */
const link = async (place: string, id: string | null) => read(script(`${ONE}/scenes/${place}/resource`, "POST", { kind: "scene", id }, { rev: await planRevision() }))
/** Uma cena da mesa com mapa, e o lugar do roteiro ligado a ela quando pedido. */
const makeScene = async (place?: string) => {
    const entry = { campaignId: world.id, operation: op(), createdBy: U.gm }
    const asset = await MapAssets.create({ ...entry, width: 64, height: 64, size: 1, state: "ready", storageKey: "maps/y", mimeType: "image/png" })
    const map = await Maps.create({ ...entry, status: "active", name: "Pátio" })
    const version = await MapVersions.create({ ...entry, command: "upload", mapId: String(map._id), version: 1, assetId: String(asset._id), grid: initialGrid, calibrated: true })
    const id = String((await Scenes.create({ ...entry, name: "Pátio", mapId: String(map._id), mapVersionId: String(version._id), grid: initialGrid, revision: 1 }))._id)
    if (place) {
        const { nodes } = (await CampaignPlans.findOne({ campaignId: world.id }).lean())!
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { nodes: (nodes as { id: string }[]).map((node) => (node.id === place ? { ...node, sceneId: id } : node)) } })
    }
    return id
}

setupWorld()
beforeAll(async () => {
    image.png = await sharp({ create: { width: 64, height: 64, channels: 3, background: "#884422" } }).png().toBuffer()
})
beforeEach(async () => {
    resetPreps()
    resetCast()
    for (const hold of [holdCastWorker, holdPlaceWorker, holdPrepWorker, holdReadyWorker]) hold(true)
    storage.getFileObject.mockImplementation(async () => ({ contentType: "image/png", body: new Response(new Uint8Array(image.png)).body }))
    maps.describe.mockImplementation(async ({ dispatch }: { dispatch: () => Promise<void> }) => {
        await dispatch()
        return { text: JSON.stringify({ environment: "outdoor", description: "Um portão de pedra no meio da muralha.", outside: [] }) }
    })
    maps.command.mockReset()
    maps.command.mockImplementation(async (_actor: unknown, { id, cmd, operation, input }: BattlemapCommand) => {
        const old = await Versions.findOne({ operation }).lean()
        if (old) return old.data
        if (cmd === "create") {
            const draft = { id: op(), revision: 1, settings: input, grid: initialGrid, upload: false, current: { issues: [], resolved: [] } } as unknown as Draft
            await Versions.create({ campaignId: world.id, owner: U.gm, id: draft.id, revision: 1, operation, signature: "", data: draft })
            return draft
        }
        expect(id).toBeTruthy()
        return revise((draft) => Object.assign(draft, { job: op(), running: cmd, error: undefined }), operation)
    })
    await Promise.all([encounters().deleteMany({}), readyRuns().deleteMany({}), readyMarks().deleteMany({}), castMembers().deleteMany({}), sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), structureStages().deleteMany({}), scenePreps().deleteMany({}), sceneDescriptions().deleteMany({}), plays().deleteMany({}), playNotes().deleteMany({}), Versions.deleteMany({}), AiConsumption.deleteMany({}), CampaignPlans.deleteMany({}), Npcs.deleteMany({}), Assets.deleteMany({}), Jobs.deleteMany({}), Scenes.deleteMany({}), MonsterModel.collection.deleteMany({})])
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Noite 1", "session", "A cripta"), add("Portão", "scene", "Noite 1", { summary: "Um portão guardado." }), add("Fosso", "scene", "Noite 1", { summary: "Um fosso seco." })), revision: 1, editedAt: new Date(), updatedBy: U.gm })
    vi.clearAllMocks()
})

describe("conferência", () => {
    it("diz o que está pronto, ausente e bloqueado, e por quê", async () => {
        await write(GATE, fight())
        await write(GATE, letter())
        const dto = await load()
        expect(states(dto)).toMatchObject({ "Roteiro da sessão": "ready", Portão: "missing", Fosso: "missing", Emboscada: "blocked", "Carta do duque": "missing" })
        expect(item(dto, "Emboscada").detail).toContain("Goblin")
        expect(item(dto, "Goblin").state).not.toBe("ready")
    })

    it("o documento escrito fica pronto e privado, e só uma mudança no roteiro pede ajuste", async () => {
        const id = await write(GATE, letter())
        const done = await run()
        const entry = await JournalEntries.findOne({ campaignId: world.id, kind: "document" }).lean<JournalEntryDoc>()
        expect(entry!.visibility.mode).toBe("master")
        expect(item(done, "Carta do duque")).toMatchObject({ state: "missing", detail: "O documento está em branco.", canPrepare: false })

        const body = async (text: string) => void (await JournalEntries.updateOne({ _id: entry!._id }, { $set: { "draft.body": text } }))
        await body("Venha à cripta.")
        expect(item(await load(), "Carta do duque")).toMatchObject({ state: "ready", canCheck: false, optional: expect.any(String) })
        // Reescrever o documento é trabalho dele, e não uma mudança do roteiro.
        await body("Não venha.")
        expect(item(await load(), "Carta do duque").state).toBe("ready")
        expect((await JournalEntries.findById(entry!._id).lean<JournalEntryDoc>())!).toMatchObject({ visibility: { mode: "master" }, publication: null })

        await sessionBlocks().updateOne({ _id: id }, { $set: { "content.text": "Agora a carta é do rei." } })
        const seen = item(await load(), "Carta do duque")
        expect(seen).toMatchObject({ state: "adjust", canCheck: true })
        expect((await read(api(`${ONE}/check`, "POST", { key: seen.key, stamp: "outra" }), 409)).code).toBe("REVISION_CONFLICT")
        const checked = (await read(api(`${ONE}/check`, "POST", { key: seen.key, stamp: seen.stamp }))) as ReadyDto
        expect(item(checked, "Carta do duque")).toMatchObject({ state: "ready", optional: null })
    })

    it("mudar o roteiro marca só o que nasceu do trecho mudado, sem refazer nada", async () => {
        await write(GATE, fight())
        const guideId = await write(GATE, guide())
        const ready = await run()
        // Escritas pela IA e sem problema: prontas, sem ninguém clicar em nada.
        expect(states(ready)).toMatchObject({ Goblin: "ready", Mira: "ready" })
        expect(item(ready, "Mira")).toMatchObject({ canCheck: false, optional: "A IA escreveu a ficha." })
        const written = writer.generate.mock.calls.length
        const { blocks } = (await read(script(ONE))) as SessionPrepDto
        const block = blocks.find((row) => row.id === guideId)!
        await sessionBlocks().updateOne({ _id: guideId }, { $set: { content: { ...block.content, objective: "Trair o grupo na cripta." } as PrepContent } })
        const after = await load()
        expect(states(after)).toMatchObject({ Goblin: "ready", Mira: "adjust" })
        await start("narrative", {}, 409)
        expect(writer.generate).toHaveBeenCalledTimes(written)
        expect(ready.run!.state).toBe("done")
        const { key, stamp } = item(after, "Mira")
        expect(item((await read(api(`${ONE}/check`, "POST", { key, stamp }))) as ReadyDto, "Mira").state).toBe("ready")
    })
})

describe("o que segura a sessão (DND-181)", () => {
    const NAMES = ["Mira", "Tobias", "Velkan", "Odrun", "Sesshen", "Bartolomeu", "Quirina", "Zephyr", "Hakon", "Lucinda", "Ygritte", "Fausto", "Perenelle", "Drogan", "Wilhelmina", "Nyx", "Caspian"]
    const ODD = new Set(["Mira", "Tobias", "Velkan"])
    const CROWDED = { ...SHEET, hitPointsFormula: "105 (8d8 + 24)", attributes: { ...SHEET.attributes, constitution: 16 } }
    const PLACES = Array.from({ length: 9 }, (_, i) => `Sala ${i + 1}`)
    const count = (dto: ReadyDto, kind: string, state: string) => dto.items.filter((row) => row.kind === kind && row.state === state).length
    const session = async () => {
        await CampaignPlans.deleteMany({})
        await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Noite 1", "session", "A cripta"), ...PLACES.map((name) => add(name, "scene", "Noite 1", { summary: "Uma sala." }))), revision: 1, editedAt: new Date(), updatedBy: U.gm })
        for (const [i, name] of NAMES.entries()) {
            const scene = P(PLACES[i % 9]!)
            await write(scene, { ...emptyBlock("npc", name), objective: "Guardar a sala." } as PrepContent)
            if (i < 9) await write(scene, { ...(fight(name) as object), title: `Luta ${i + 1}`, participants: [{ id: randomUUID(), name, ref: null, count: 1, role: "Guarda." }] } as PrepContent)
        }
        // A correção insiste no número que não fecha.
        writer.answer = (prompt) => (prompt.includes("Conflito:") ? { hitPointsFormula: "20d8 + 60" } : { sheet: [...ODD].some((name) => prompt.includes(`Participante: ${name}`)) ? CROWDED : SHEET, origins: [] })
    }

    it("fichas válidas ficam prontas, as três com PV em conflito e os nove mapas pedem ação, e os encontros só esperam", async () => {
        await session()
        const dto = await run("reuse")
        expect(await Npcs.countDocuments({ campaignId: world.id })).toBe(17)
        expect([count(dto, "cast", "ready"), count(dto, "cast", "decide")]).toEqual([14, 3])
        expect(item(dto, "Mira")).toMatchObject({ detail: "O PV escrito (105) não bate com a média da fórmula (60).", canPrepare: false })
        expect([count(dto, "place", "missing"), count(dto, "encounter", "blocked")]).toEqual([9, 9])
        expect(item(dto, "Luta 1").causes).toEqual([`place:${P("Sala 1")}`])
        const summary = summaryOf(dto.items)
        expect(summary).toMatchObject({ solve: 12, blocked: 9, ready: false })
        // A rodada acabou; a sessão, não.
        expect(dto.run!.state).toBe("done")
        expect(dto.run!.steps.filter((step) => step.result === "none")).toHaveLength(9)
        expect(commands()).toEqual([])
        // Uma ficha, um pedido. Nenhuma fonte diz qual dos dois PV vale: a correção não é cobrada.
        expect(writer.generate).toHaveBeenCalledTimes(17)

        // Abrir de novo não escreve em ficha nem pede nada à IA.
        const before = await Npcs.find({ campaignId: world.id }).sort({ _id: 1 }).lean()
        await load()
        expect(await Npcs.find({ campaignId: world.id }).sort({ _id: 1 }).lean()).toEqual(before)
        expect(writer.generate).toHaveBeenCalledTimes(17)
    }, 60000)

    it("a sessão preparada antes recebe as regras novas só de abrir, e a correção entra na estimativa de Preparar tudo", async () => {
        await session()
        await run("narrative")
        await castMembers().updateMany({}, { $unset: { issues: "", fix: "", resolved: "" } })
        await readyMarks().deleteMany({})
        writer.generate.mockClear()
        const before = await Npcs.find({ campaignId: world.id }).sort({ _id: 1 }).lean()
        const dto = await load()
        expect([count(dto, "cast", "ready"), count(dto, "cast", "decide")]).toEqual([14, 3])
        expect(item(dto, "Mira").canPrepare).toBe(true)
        expect(writer.generate).not.toHaveBeenCalled()
        expect(await Npcs.find({ campaignId: world.id }).sort({ _id: 1 }).lean()).toEqual(before)

        const estimate = (await read(api(`${ONE}/estimate`, "POST", { level: "narrative", scenes: null }))) as ReadyEstimateDto
        expect(estimate.parts.find((part) => part.key === "sheets")).toMatchObject({ count: 3 })
        await castMembers().updateMany({}, { $set: { "sheet.guidance": "Tem 60 pontos de vida." } })
        writer.answer = () => ({ hitPointsFormula: "8d8 + 24" })
        const after = await run("narrative")
        expect(after.run!.steps.map((step) => step.result)).toEqual(["made", "made", "made"])
        expect(count(after, "cast", "ready")).toBe(17)
        expect(writer.generate).toHaveBeenCalledTimes(3)
    }, 60000)

    it("ligar o mapa libera o encontro, mesmo com o plano salvo antes dele", async () => {
        await catalogGoblin()
        const block = await write(GATE, fight())
        const ready = await run()
        expect(item(ready, "Emboscada")).toMatchObject({ state: "blocked", causes: [`place:${GATE}`] })
        await encounters().insertOne({ _id: block, campaignId: world.id, sessionId: ONE, revision: 1, target: "hard", terrain: "neutral", initiative: "group", sceneId: null, mapKey: null, units: [], party: [], areas: [], waves: [], started: null, outcome: null, runs: [], updatedAt: 1 } as never)
        await link(GATE, await makeScene())
        expect(states(await load())).toMatchObject({ Portão: "ready", Emboscada: "ready" })
        // "Nenhuma cena" por escolha dele não volta sozinha.
        await encounters().updateOne({ _id: block }, { $set: { sceneChosen: true } })
        expect(item(await load(), "Emboscada")).toMatchObject({ state: "decide", causes: [] })
    })
})

describe("o que muda por baixo da conferência", () => {
    it("excluir a cena escolhida de um encontro devolve a decisão ao mestre", async () => {
        const block = await write(GATE, { ...(fight() as object), type: "combat" } as PrepContent)
        await run()
        const sceneId = await makeScene()
        await encounters().insertOne({ _id: block, campaignId: world.id, sessionId: ONE, revision: 1, target: "moderate", terrain: "neutral", initiative: "group", sceneId, mapKey: null, units: [], party: [], areas: [], waves: [], started: null, outcome: null, runs: [], updatedAt: 1 } as never)
        expect(item(await load(), "Emboscada").state).toBe("ready")
        await Scenes.deleteOne({ _id: sceneId })
        expect(item(await load(), "Emboscada")).toMatchObject({ state: "decide", causes: [], detail: expect.stringContaining("não existe mais") })
    })

    it("mudar só o terreno do encontro marca o lugar para ajustar, sem pedir outra arte", async () => {
        const block = await write(GATE, { ...(fight() as object), terrain: "Pátio aberto" } as PrepContent)
        await makeScene(GATE)
        expect(states(await load())).toMatchObject({ Portão: "ready", Fosso: "missing" })
        const set = (field: string, value: string) => sessionBlocks().updateOne({ _id: block }, { $set: { [`content.${field}`]: value } })
        // A tática não descreve o lugar.
        await set("strategies", "Fogem cedo.")
        expect(item(await load(), "Portão").state).toBe("ready")
        await set("terrain", "Corredor estreito")
        expect(item(await load(), "Portão")).toMatchObject({ state: "adjust", canPrepare: false })
        await run("full", { scenes: [GATE] })
        expect(maps.command).not.toHaveBeenCalled()
        expect(maps.describe).not.toHaveBeenCalled()
        expect(item(await load(), "Portão").state).toBe("adjust")
    })
})

describe("o roteiro mudou antes de a conferência ser aberta", () => {
    const yard = () => write(GATE, { ...(fight() as object), terrain: "Pátio aberto" } as PrepContent)
    const adjusts = async () => {
        expect(item(await load(), "Portão")).toMatchObject({ state: "adjust", canPrepare: false, canCheck: true })
        await run("full", { scenes: [GATE] })
        expect(commands()).toEqual([])
        expect(maps.describe).not.toHaveBeenCalled()
    }
    it("a cena ligada na página do roteiro ou na linha do tempo guarda de que texto saiu", async () => {
        const block = await yard()
        const [first, second] = [await makeScene(), await makeScene()]
        await link(GATE, first)
        await terrain(block, "Corredor estreito")
        await adjusts()
        // Outro mapa, escolhido já com o texto novo; trocar de volta traz a marca do primeiro.
        await editPlan(world.id, U.gm, await planRevision(), op(), [{ type: "update", id: GATE, changes: { sceneId: second } }])
        expect(item(await load(), "Portão").state).toBe("ready")
        await link(GATE, first)
        expect(item(await load(), "Portão").state).toBe("adjust")
        const { stamp } = item(await load(), "Portão")
        const dto = (await read(api(`${ONE}/check`, "POST", { key: `place:${GATE}`, stamp }))) as ReadyDto
        expect(item(dto, "Portão").state).toBe("ready")
        // O "Continua valendo" é deste mapa e sobrevive a sair e voltar.
        await link(GATE, null)
        await link(GATE, first)
        expect(item(await load(), "Portão").state).toBe("ready")
    })
    it("ligar uma ilustração feita para o texto novo não tira o mapa antigo de Ajustar", async () => {
        const block = await yard()
        await link(GATE, await makeScene())
        await terrain(block, "Corredor estreito")
        expect(item(await load(), "Portão").state).toBe("adjust")

        const prepared = async () => (await scenePreps().findOne({ _id: GATE }))!
        const post = async (action: string, data: object) => {
            await read(places(`${GATE}/${action}`, "POST", data, { rev: (await prepared()).revision }), 202)
            await turn()
        }
        await read(places("start", "POST", { sessionId: ONE, scenes: [GATE], limitUsd: null }), 202)
        await turn()
        const picture = await Assets.create({ campaignId: world.id, memberId: "m", createdBy: U.gm, name: "Corredor", mime: "image/png", size: 1, key: "media/corredor", origin: "upload", status: "ready" })
        await post("choose", { kind: "ambience", source: { source: "media", id: String(picture._id) }, edit: NO_EDIT, name: "Corredor" })
        await post("review", { exposure: "players", findings: [] })
        const { sceneId } = ((await CampaignPlans.findOne({ campaignId: world.id }).lean())!.nodes as { id: string; sceneId: string }[]).find((node) => node.id === GATE)!
        await post("link", { name: "Corredor", replace: false, seen: { sceneId, planRevision: await planRevision() } })

        expect((await prepared()).scene.state).toBe("done")
        await adjusts()
    })
    it("o mapa desenhado no Battlemaps vale para o texto que a IA leu, mesmo escolhido depois da mudança", async () => {
        const block = await yard()
        const description = "Um portão de pedra no meio da muralha."
        await read(places(`${GATE}/description/generate`, "POST", {}, { rev: 0, operation: op() }), 202)
        await settleDescriptions()
        expect((await sceneDescriptions().findOne({ _id: GATE }))!.suggestion).toMatchObject({ description })
        maps.describe.mockClear()
        const id = await makeScene()
        const scene = (await Scenes.findById(id).lean())!
        await Versions.create({ campaignId: world.id, owner: U.gm, id: op(), revision: 1, operation: op(), signature: "", data: { settings: { description }, mapId: scene.mapId, versionId: scene.mapVersionId } as unknown as Draft })
        await terrain(block, "Corredor estreito")
        await link(GATE, id)
        await adjusts()
    })
})

describe("preparar tudo", () => {
    it("no Reuso, procurar um mapa conta como trabalho, mesmo sem custo", async () => {
        await write(GATE, { ...emptyBlock("aloud"), text: "O portão range." } as PrepContent)
        const ask = (level: string) => read(api(`${ONE}/estimate`, "POST", { level, scenes: [GATE] })) as Promise<ReadyEstimateDto>
        expect(await ask("reuse")).toMatchObject({ pending: 1, usd: 0, partial: false, parts: [{ key: "search", count: 1, usd: 0 }] })
        expect(await ask("narrative")).toMatchObject({ pending: 0, parts: [] })
    })

    it("sem roteiro, escreve o roteiro primeiro e só depois pede as fichas e os registros", async () => {
        const estimate = (await read(api(`${ONE}/estimate`, "POST", { level: "narrative", scenes: null }))) as ReadyEstimateDto
        expect(estimate).toMatchObject({ unknownRest: true, parts: [{ key: "script" }] })
        const dto = await run()
        expect(dto.run!.steps[0]).toMatchObject({ key: "script", state: "done" })
        expect(dto.run!.steps.length).toBeGreaterThan(1)
        expect(ai.generate).toHaveBeenCalled()
        expect(writer.generate).toHaveBeenCalled()
        // No nível narrativo, nenhuma imagem e nenhum mapa.
        expect(image.generate).not.toHaveBeenCalled()
        expect(maps.command).not.toHaveBeenCalled()
        expect(dto.items.filter((row) => row.kind === "place").every((row) => row.state === "missing")).toBe(true)
    })

    it("nunca publica cena, começa partida nem revela documento", async () => {
        await write(GATE, fight())
        await write(GATE, letter())
        await run("reuse")
        expect(await Scenes.countDocuments({ publishedAt: { $ne: null } })).toBe(0)
        expect(await plays().countDocuments({})).toBe(0)
        expect(await JournalEntries.countDocuments({ campaignId: world.id, "visibility.mode": { $ne: "master" } })).toBe(0)
        const told = JSON.stringify([publish.mock.calls.filter(([, event]) => event === "campaigns.ready.changed"), audit.mock.calls.filter(([row]) => row.entidade === "ConferenciaSessao")])
        expect(told).toContain("preparar")
        expect(told).not.toMatch(/Goblin|Carta|Portão|Emboscada/)
    })

    it("repetir o pedido não começa outra rodada, e duas janelas começam uma só", async () => {
        await write(GATE, fight())
        const operation = op()
        await start("narrative", {}, 202, operation)
        await start("narrative", {}, 202, operation)
        expect((await start("narrative", {}, 409)).code).toBe("READY_RUNNING")
        await settle()
        expect(writer.generate).toHaveBeenCalledTimes(1)
        await readyRuns().deleteMany({})
        await write(MOAT, guide())
        const answers = await Promise.all([op(), op()].map((id) => api(`${ONE}/start`, "POST", body(), { operation: id })))
        expect(answers.map((row) => row.status).sort()).toEqual([202, 409])
    })

    it("só as cenas escolhidas entram", async () => {
        await write(GATE, fight())
        await write(MOAT, guide())
        const dto = await run("narrative", { scenes: [MOAT] })
        expect(Object.keys(steps(dto))).toEqual(["Mira"])
    })

    it("o retrato que falha não segura os outros, e o que pode ter sido cobrado só repete quando o mestre pede", async () => {
        await write(GATE, fight())
        await write(GATE, guide())
        image.fail = "after"
        const dto = await run("full", { scenes: [GATE], only: (await load()).items.filter((row) => row.kind === "cast").map((row) => row.key) })
        const failed = dto.run!.steps.filter((row) => row.state === "failed")
        expect(failed).not.toHaveLength(0)
        const [sheets, pictures] = [writer.generate.mock.calls.length, image.generate.mock.calls.length]
        // Depois da queda, a rodada nova não refaz as fichas nem paga de novo uma imagem incerta.
        image.fail = null
        const keys = failed.map((row) => row.key)
        const again = await read(api(`${ONE}/start`, "POST", body("full", { scenes: [GATE] }), { operation: op() }), 202)
        expect(again).toBeTruthy()
        await turn()
        await turn()
        expect(image.generate).toHaveBeenCalledTimes(pictures)
        expect((await load()).run!.steps.filter((row) => keys.includes(row.key)).every((row) => row.state === "skipped")).toBe(true)
        await read(api(`${ONE}/cancel`, "POST", {}, { operation: (await readyRuns().findOne({ _id: ONE }))!.operation }))
        const one = await run("full", { only: [keys[0]!] })
        expect(one.run!.steps.find((row) => row.key === keys[0])!.state).toBe("done")
        expect(image.generate).toHaveBeenCalledTimes(pictures + 1)
        expect(writer.generate).toHaveBeenCalledTimes(sheets)
    })
    it.each(["unknown", "provider", "oversize", "storage"] as const)("o retrato com falha “%s” pode ter sido cobrado e não é pedido de novo sozinho", async (failure) => {
        await write(GATE, fight())
        image.fail = "after"
        await run("full", { scenes: [GATE], only: (await load()).items.filter((row) => row.kind === "cast").map((row) => row.key) })
        await castMembers().updateMany({ "image.state": "failed" }, { $set: { "image.failure": failure } })
        const pictures = image.generate.mock.calls.length
        expect(pictures).toBeGreaterThan(0)
        image.fail = null
        await read(api(`${ONE}/cancel`, "POST", {}, { operation: (await readyRuns().findOne({ _id: ONE }))!.operation }))
        await read(api(`${ONE}/start`, "POST", body("full", { scenes: [GATE] }), { operation: op() }), 202)
        await turn()
        await turn()
        expect(image.generate).toHaveBeenCalledTimes(pictures)
    })

    it("com teto, o que não tem preço ou não cabe fica de fora e diz por quê", async () => {
        await write(GATE, fight())
        const dto = await run("full", { limitUsd: 0 })
        const left = dto.run!.steps.filter((row) => row.state === "skipped")
        expect(left).not.toHaveLength(0)
        expect(left.every((row) => /teto/.test(row.note))).toBe(true)
        expect(image.generate).not.toHaveBeenCalled()
        expect(maps.command).not.toHaveBeenCalled()
        expect(maps.describe).not.toHaveBeenCalled()
    })

    it("sem preço, a estimativa diz que é parcial, nunca zero", async () => {
        await write(GATE, fight())
        const estimate = (await read(api(`${ONE}/estimate`, "POST", { level: "full", scenes: null }))) as ReadyEstimateDto
        expect(estimate.partial).toBe(true)
        expect(estimate.parts.find((row) => row.key === "maps")).toMatchObject({ count: 2, usd: null })
        expect(estimate.parts.find((row) => row.key === "sheets")!.count).toBe(1)
    })

    it("parar não pede mais nada", async () => {
        await write(GATE, fight())
        const operation = op()
        await start("narrative", {}, 202, operation)
        const dto = (await read(api(`${ONE}/cancel`, "POST", {}, { operation }))) as ReadyDto
        expect(dto.run!.state).toBe("canceled")
        await turn()
        expect(writer.generate).not.toHaveBeenCalled()
    })

    it("o reinício no meio retoma sem pedir de novo o que já foi enviado", async () => {
        await write(GATE, fight())
        await start()
        await readyRuns().updateMany({}, { $set: { next: 0 } })
        await sweepReady({ schedule: false })
        // O processo morreu com a posse na mão.
        await readyRuns().updateOne({ _id: ONE }, { $set: { claim: randomUUID(), until: Date.now() - 1, next: 0 } })
        expect(await recoverReady()).toBe(1)
        await settle()
        expect(steps(await load())).toEqual({ Goblin: "done" })
        expect(writer.generate).toHaveBeenCalledTimes(1)
    })
})

describe("mapa que falta", () => {
    const only = [`place:${GATE}`]
    it("para na planta, gera a arte só depois do aceite, para de novo e liga o mapa salvo", async () => {
        const block = await write(GATE, fight())
        const working = await start("full", { only })
        expect(working.run!.state).toBe("running")
        await vi.waitFor(async () => {
            await turn()
            expect(commands()).toEqual(["create", "plan"])
        }, 30000)
        await finish("plan")
        await settle()
        let dto = await load()
        expect(dto.run).toMatchObject({ state: "waiting", steps: [{ state: "waiting" }] })
        expect(item(dto, "Portão")).toMatchObject({ state: "decide", draft: (await latest()).id })
        await turn()
        expect(commands()).toEqual(["create", "plan"])

        await approve()
        await turn()
        expect(commands()).toEqual(["create", "plan", "image"])
        await terrain(block, "Corredor estreito")
        await finish("image")
        await settle()
        expect(item(await load(), "Portão").detail).toContain("arte")

        const entry = { campaignId: world.id, operation: op(), createdBy: U.gm }
        const asset = await MapAssets.create({ ...entry, width: 64, height: 64, size: 1, state: "ready", storageKey: "maps/x", thumbnailKey: "maps/x", mimeType: "image/png" })
        const map = new Maps({ ...entry, status: "active", name: "Portão", revision: 1 })
        const version = await MapVersions.create({ ...entry, command: "upload", mapId: String(map._id), version: 1, assetId: String(asset._id), grid: { ...initialGrid, size: 8 }, calibrated: true })
        map.currentVersionId = String(version._id)
        await map.save()
        await revise((draft) => void Object.assign(draft, { mapId: String(map._id), versionId: String(version._id), saved: draft.revision, accepted: structuredClone(draft.current) }))
        await turn()
        await settle()
        dto = await load()
        expect((await scenePreps().findOne({ _id: GATE }))!.source).toMatchObject({ source: "map", id: String(map._id) })
        expect(maps.describe).toHaveBeenCalledTimes(1)
        expect(commands()).toEqual(["create", "plan", "image"])
        // O texto mudou com a arte em andamento: o mapa ligado já nasce em "Ajustar".
        expect((await scenePreps().findOne({ _id: GATE }))!.ground!.stamp).not.toBe(item(dto, "Portão").stamp)
        // Fosso não foi pedido e continua como estava.
        expect(item(dto, "Fosso").state).toBe("missing")
    })

    it("uma rodada narrativa não retoma o mapa pago de outra, e a completa seguinte usa o mesmo rascunho", async () => {
        await write(MOAT, guide())
        const operation = op()
        await start("full", { only }, 202, operation)
        await vi.waitFor(async () => {
            await turn()
            expect(commands()).toEqual(["create", "plan"])
        }, 30000)
        await finish("plan")
        await settle()
        await read(api(`${ONE}/cancel`, "POST", {}, { operation }))
        const { id } = await latest()

        await start("narrative", { scenes: [MOAT] })
        await approve()
        await settle()
        await turn()
        const dto = await load()
        expect(steps(dto)).toEqual({ Mira: "done" })
        expect(commands()).toEqual(["create", "plan"])
        // O rascunho continua conhecido, à espera de uma rodada que possa gerar.
        expect(item(dto, "Portão")).toMatchObject({ state: "missing", draft: id, canPrepare: true })
        // Nem o Reuso, mesmo com a cena dentro do pedido.
        await run("reuse", { only })
        expect(commands()).toEqual(["create", "plan"])

        await start("full", { only })
        await turn()
        expect(commands()).toEqual(["create", "plan", "image"])
        expect(await Versions.distinct("id")).toEqual([id])
    })

    it("a geração que falha não se repete sozinha, e tentar de novo retoma o mesmo rascunho", async () => {
        await write(GATE, fight())
        await start("full", { only })
        await vi.waitFor(async () => {
            await turn()
            expect(commands()).toEqual(["create", "plan"])
        }, 30000)
        await revise((draft) => {
            delete draft.job
            draft.error = "O provedor recusou."
        })
        await settle()
        expect(item(await load(), "Portão")).toMatchObject({ state: "failed", detail: "O provedor recusou.", canPrepare: true })
        await turn()
        expect(commands()).toEqual(["create", "plan"])
        const { id } = await latest()
        await start("full", { only })
        await turn()
        expect(commands()).toEqual(["create", "plan", "plan"])
        expect((await latest()).id).toBe(id)
        expect(await Versions.distinct("id")).toEqual([id])
    })
})

describe("acesso", () => {
    it("é só do mestre dono, e a campanha arquivada só consulta", async () => {
        await write(GATE, fight())
        for (const as of [U.A, U.admin]) {
            expect((await api(ONE, "GET", undefined, { as })).status).toBeGreaterThanOrEqual(403)
            expect((await api(`${ONE}/start`, "POST", body(), { as })).status).toBeGreaterThanOrEqual(403)
        }
        state.realUserId = U.admin
        await read(api(ONE), 404)
        state.realUserId = undefined
        await read(api(ONE, "GET", undefined, { campaign: world.other }), 404)
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        const dto = await load()
        expect(dto.canEdit).toBe(false)
        expect(dto.items.some((row) => row.canPrepare || row.canCheck)).toBe(false)
        expect((await api(`${ONE}/start`, "POST", body())).status).toBeGreaterThanOrEqual(400)
        expect(((await read(cast(ONE))) as CastDto).members).toHaveLength(1)
    })
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(fresh)
    const keysOf = async (...kinds: string[]) => (await load()).items.filter((row) => kinds.includes(row.kind)).map((row) => row.key)
    const cancel = async () => read(api(`${ONE}/cancel`, "POST", {}, { operation: (await readyRuns().findOne({ _id: ONE }))!.operation }))

    it("a rodada conta uma vez, com a espera na fila e sem o tempo, que inclui o mestre", async () => {
        await write(GATE, fight())
        const operation = op()
        for (let i = 0; i < 2; i++) await start("narrative", {}, 202, operation)
        await settle()
        await turn()
        expect((await load()).run!.state).toBe("done")
        expect(results("ready.run")).toEqual({ ok: 1 })
        expect(preparation("wait_seconds_count", "ready.run")).toEqual({ "": 1 })
        expect(preparation("operation_duration_seconds_count", "ready.run")).toEqual({})
        expect(preparation("resumes_total", "ready.run")).toEqual({})
        // Uma ficha feita; o mapa dos dois lugares e o encontro continuam faltando, sem somar causa e efeito.
        expect(preparation("items_total", "ready")).toEqual({ resolved: 1, remaining: 2 })
    })

    it("a correção que não encontrou o PV não conta como resolvida", async () => {
        const [entry] = [{ ...SHEET, hitPointsFormula: "105 (8d8 + 24)", attributes: { ...SHEET.attributes, constitution: 16 } }]
        await write(GATE, guide())
        writer.answer = (prompt) => (prompt.includes("Conflito:") ? { hitPointsFormula: "20d8 + 60" } : { sheet: entry, origins: [] })
        await run()
        // Uma ficha de antes da DND-181, com uma fonte que diz o PV: a correção é pedida, e a resposta não serve.
        await castMembers().updateMany({}, { $unset: { fix: "" }, $set: { "sheet.guidance": "Ela tem 105 pontos de vida." } })
        writer.generate.mockClear()
        fresh()
        const dto = await run()
        expect(writer.generate).toHaveBeenCalledTimes(1)
        expect(dto.run!.steps).toMatchObject([{ name: "Mira", state: "skipped", result: "none" }])
        expect(item(dto, "Mira")).toMatchObject({ state: "decide", canPrepare: false })
        expect(preparation("items_total", "ready")).toEqual({ skipped: 1, remaining: 3 })
    })

    it("a que caiu no meio é retomada e tem um só desfecho", async () => {
        await write(GATE, fight())
        await start()
        await readyRuns().updateOne({ _id: ONE }, { $set: { claim: randomUUID(), until: Date.now() - 1 } })
        await settle()
        expect(results("ready.run")).toEqual({ ok: 1 })
        expect(preparation("resumes_total", "ready.run")).toEqual({ interrupted: 1 })
    })

    it("com parte pronta e parte que falhou, é parcial; sem nada pronto, é falha", async () => {
        await write(GATE, fight())
        await write(GATE, letter())
        image.fail = "after"
        const some = await run("full", { only: await keysOf("cast", "document") })
        expect(steps(some)).toEqual({ Goblin: "failed", "Carta do duque": "done" })
        expect(results("ready.run")).toEqual({ partial: 1 })
        const none = await run("full", { only: await keysOf("cast") })
        expect(steps(none)).toEqual({ Goblin: "failed" })
        expect(results("ready.run")).toEqual({ partial: 1, error: 1 })
    })

    it("perder o acesso no meio é recusa, não defeito", async () => {
        await write(GATE, fight())
        await start()
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        await turn()
        expect((await readyRuns().findOne({ _id: ONE }))!.state).toBe("done")
        expect(results("ready.run")).toEqual({ refused: 1 })
        expect(preparation("failures_total", "ready.run")).toEqual({ access: 1 })
    })

    it("parar conta uma vez, e começar outra encerra a que esperava o mestre", async () => {
        await write(GATE, fight())
        await start()
        for (let i = 0; i < 2; i++) await cancel()
        await turn()
        expect(results("ready.run")).toEqual({ cancelled: 1 })
        // A parada já teve o desfecho dela: começar por cima não conta outro.
        await start()
        expect(results("ready.run")).toEqual({ cancelled: 1 })
        await readyRuns().updateOne({ _id: ONE }, { $set: { state: "waiting" } })
        await start()
        expect(results("ready.run")).toEqual({ cancelled: 2 })
        await settle()
        expect(results("ready.run")).toEqual({ cancelled: 2, ok: 1 })
    })

    it("desligada, nada é gravado para ela; ligada, nenhum nome sai", async () => {
        telemetry.configure({ enabled: false })
        await write(GATE, fight())
        await run()
        expect((await readyRuns().findOne({ _id: ONE }))!.metered).toBeUndefined()
        expect(telemetry.render()).not.toContain("dndicas_preparation")
        fresh()
        await write(GATE, letter())
        await run()
        expect(results("ready.run")).toEqual({ ok: 1 })
        expect(telemetry.render()).not.toMatch(new RegExp(`Goblin|Carta|Portão|${world.id}|${U.gm}`))
    })
})
