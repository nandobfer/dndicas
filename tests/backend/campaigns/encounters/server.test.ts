import { randomUUID } from "node:crypto"
import { Types } from "mongoose"
import { NextRequest } from "next/server"
import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import type { CastDto } from "@/features/campaigns/cast/dto"
import type { Command } from "@/features/campaigns/combat/schema"
import { emptyGraph } from "@/features/campaigns/barriers/schema"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import type { EncounterDto, EncounterRunDto } from "@/features/campaigns/encounters/dto"
import { estimateDuration, remainingDuration } from "@/features/campaigns/encounters/duration"
import type { EncounterCommand } from "@/features/campaigns/encounters/schema"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Barriers } from "@/features/campaigns/models/barriers"
import { castMembers } from "@/features/campaigns/models/cast"
import { CombatFacts } from "@/features/campaigns/models/combat-facts"
import { Combats } from "@/features/campaigns/models/combats"
import { encounterRuns } from "@/features/campaigns/models/encounter-runs"
import { encounters } from "@/features/campaigns/models/encounters"
import { MapAssets, Maps, MapVersions } from "@/features/campaigns/models/maps"
import { Places } from "@/features/campaigns/models/floors"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { Characters, Npcs } from "@/features/campaigns/models/preparation"
import { Scenes } from "@/features/campaigns/models/scenes"
import { plays } from "@/features/campaigns/models/plays"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import { structureStages } from "@/features/campaigns/models/structure"
import { Tokens } from "@/features/campaigns/models/tokens"
import { castRoute } from "@/features/campaigns/server/cast/route"
import { holdCastWorker } from "@/features/campaigns/server/cast/wake"
import { sweepCast } from "@/features/campaigns/server/cast/worker"
import { commitCombat } from "@/features/campaigns/server/combat"
import { snapshot } from "@/features/campaigns/server/combat-dto"
import { expireDrafts, settleDrafts } from "@/features/campaigns/server/encounters/draft"
import { encounterRoute } from "@/features/campaigns/server/encounters/route"
import { transition } from "@/features/campaigns/server/floors/transitions"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { readyRoute } from "@/features/campaigns/server/ready/route"
import type { ReadyDto } from "@/features/campaigns/ready/dto"
import { scenePreps } from "@/features/campaigns/models/scene-prep"
import { runSceneCommand } from "@/features/campaigns/server/scenes"
import { scenePreviewRoute } from "@/features/campaigns/server/scene-preview"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import { tokenService } from "@/features/campaigns/server/tokens"
import type { SessionPrepDto } from "@/features/campaigns/session-prep/dto"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { newToken } from "@/features/campaigns/tokens/schema"
import { MonsterModel } from "@/features/monsters/models/monster"
import { collect, outcomes, published } from "../../telemetry/signals"
import { resetCast, writer } from "../cast/mocks"
import { offTable } from "../legacy-draft"
import { add, P, plan } from "../plan/build"
import { resetPreps } from "../session-prep/mocks"
import { addEntry, addNpc, caller, link, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, U } from "../world/mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("../cast/mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../session-prep/mocks")).structurer)
vi.mock("@/features/ai/server/image-generator", async () => (await import("../cast/mocks")).generator)
vi.mock("@/features/ai/server/settings", async () => ({ ...(await import("../cast/mocks")).settings, availability: async () => ({ available: true, reason: null }) }))
vi.mock("@/features/ai/server/battlemaps", () => ({ loadBattlemap: async () => ({ settings: { plan: { enabled: true, provider: "openai", model: "planta", maxOutputTokens: 2000 } } }) }))
vi.mock("@/features/perfix/server/access", async () => (await import("../cast/mocks")).access)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U), floorUsers: async () => Object.values(U), notifyScenes: vi.fn() }))

setupWorld()
const ONE = P("Noite 1")
const api = caller("encounters", encounterRoute as unknown as Handler)
const cast = caller("cast", castRoute as unknown as Handler)
const script = caller("session-prep", sessionPrepRoute as unknown as Handler)
const play = caller("plays", playsRoute as unknown as Handler)
const NEVER = "0".repeat(64)

let block = "", sceneId = "", ana = "", bia = ""
const cell = (x: number, y: number) => ({ x: (x + 0.5) * initialGrid.size, y: (y + 0.5) * initialGrid.size })
const load = () => read(api(`${ONE}/${block}`)) as Promise<EncounterDto>
const send = (action: string, body: unknown, rev: number, status = 200) => read(api(`${ONE}/${block}/${action}`, "POST", body, { rev }), status)
const edit = async (command: EncounterCommand, status = 200) => send("edit", command, (await load()).revision, status) as Promise<EncounterDto>
const start = async (over: object = {}, status = 200, rev?: number) => send("start", { operation: randomUUID(), seen: (await load()).stamps.start, join: false, accept: false, benched: [], ...over }, rev ?? (await load()).revision, status) as Promise<EncounterRunDto & { code: string }>
const fight = async () => (await Combats.findOne({ campaignId: world.id }).lean())?.fight
const live = async (id = sceneId) => (await Tokens.find({ campaignId: world.id, sceneId: id }).lean()).flatMap((row) => row.live ?? [])
const callWave = async (waveId: string, over: object = {}, status = 200) => send("wave", { operation: randomUUID(), seen: (await load()).stamps.waves[waveId] ?? NEVER, waveId, accept: false, ...over }, (await load()).revision, status) as Promise<EncounterRunDto & { code: string }>
const settle = async (kind: string | null, endCombat: boolean, status = 200) => send("outcome", { outcome: kind && { kind, note: "Deram o mapa." }, endCombat }, (await load()).revision, status) as Promise<EncounterDto & { code: string }>
/** Leva à mesa o que está guardado na cena: ao ativá-la ou, se ela já está lá, com "Aplicar na mesa" (DND-159). */
async function publishScene(id = sceneId) {
    const { revision } = (await Scenes.findById(id).lean())!
    const table = (await CampaignModel.findById(world.id).lean())!.table, version = table?.version ?? 0
    const there = [table?.activeScene, ...(table?.floors ?? [])].some((floor) => floor?.sceneId === id)
    await runSceneCommand({ campaignId: world.id, actor: U.gm, action: there ? "apply" : "activate", target: id, revision, expected: String(version), operation: randomUUID() })
}
/** O que um jogador recebe da mesa. */
const board = async (user = U.A) => (await (await tokenService(false, { id: world.id, path: [] }, { method: "GET", headers: new Headers(), url: "https://local.invalid", json: async () => null }, { id: user })).json()) as object
const wallAt = async (x: number, stamp = "1") => {
    const wall = { a: randomUUID(), b: randomUUID() }
    await Barriers.deleteMany({ sceneId })
    await Barriers.create({ campaignId: world.id, sceneId, stamp, live: { ...emptyGraph(), enabled: true, vertices: [{ id: wall.a, revision: 1, x, y: 0 }, { id: wall.b, revision: 1, x, y: 20 * initialGrid.size }], walls: [{ id: randomUUID(), revision: 1, a: wall.a, b: wall.b }] } } as never)
}
/** Outro encontro da mesma cena, com criaturas próprias. */
async function another() {
    const first = block
    block = randomUUID()
    const second = block
    await read(script(`${ONE}/blocks`, "POST", { id: block, sceneId: P("Portão"), index: null, content: { ...emptyBlock("encounter", "Patrulha"), type: "combat", participants: [{ id: randomUUID(), name: "Goblin", ref: null, count: 2, role: "" }] } }))
    await prepareCast()
    await edit({ type: "scene", sceneId })
    return { use: (which: "first" | "second") => void (block = which === "first" ? first : second) }
}
const goblins = async () => (await live()).filter((token) => token.kind === "npc")

async function makeScene(name: string) {
    const entry = { campaignId: world.id, operation: randomUUID(), createdBy: U.gm }
    const asset = await MapAssets.create({ ...entry, width: 20 * initialGrid.size, height: 20 * initialGrid.size, state: "ready", storageKey: "mapa", mimeType: "image/png" })
    const map = await Maps.create({ ...entry, status: "active", name })
    const version = await MapVersions.create({ ...entry, mapId: String(map._id), version: 1, assetId: String(asset._id), grid: initialGrid, calibrated: true })
    return String((await Scenes.create({ ...entry, name, mapId: String(map._id), mapVersionId: String(version._id), grid: initialGrid, revision: 1 }))._id)
}
async function open(id: string) {
    const { name, mapId, mapVersionId, grid, revision } = (await Scenes.findById(id).lean())!
    const version = ((await CampaignModel.findById(world.id).lean())!.table?.version ?? 0) + 1
    await CampaignModel.updateOne({ _id: world.id }, { $set: { table: { version, activeScene: { sceneId: id, sceneRevision: revision, imageRevision: 1, name, mapId, mapVersionId, grid } } } })
}
async function hero(name: string, memberId: string, userId: string, sheet: object = {}) {
    const row = await Characters.create({ campaignId: world.id, createdBy: userId, memberId, operation: randomUUID(), sheet: { name, slug: name.toLowerCase(), userId, level: 1, dexterity: 12, hpMax: 10, hpCurrent: 10, ...sheet } })
    return String(row._id)
}
async function prepareCast() {
    const { members } = (await read(cast(ONE))) as CastDto
    await read(cast(`${ONE}/prepare`, "POST", { items: members.map(({ id, revision }) => ({ id, revision })), images: "none" }), 202)
    await vi.waitFor(async () => {
        await castMembers().updateMany({}, { $set: { next: 0 } })
        await sweepCast({ schedule: false })
        expect(await castMembers().countDocuments({ busy: true })).toBe(0)
    })
}

beforeEach(async () => {
    resetPreps()
    resetCast()
    holdCastWorker(true)
    await Promise.all([castMembers().deleteMany({}), encounters().deleteMany({}), encounterRuns().deleteMany({}), structureStages().deleteMany({}), sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), sessionVersions().deleteMany({}), plays().deleteMany({}), CampaignPlans.deleteMany({}), Npcs.deleteMany({}), Characters.deleteMany({}), Tokens.deleteMany({}), Scenes.deleteMany({}), Combats.deleteMany({}), CombatFacts.deleteMany({}), Barriers.deleteMany({}), AuditLog.deleteMany({}), MonsterModel.collection.deleteMany({})])
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Noite 1", "session", "A cripta"), add("Portão", "scene", "Noite 1")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
    sceneId = await makeScene("Portão")
    await open(sceneId)
    ana = await hero("Lia", world.a, U.A)
    bia = await hero("Bruna", world.b, U.B)
    await MonsterModel.collection.insertOne({ name: "Goblin", originalName: "Goblin", status: "active", source: "Manual", description: "Pequeno e verde.", type: "humanoid", size: "S", alignment: "NE", armorClass: "15", hitPointsFormula: "2d6", speed: "9 m", challengeRating: "1/4", attributes: { strength: 8, dexterity: 14, constitution: 10, intelligence: 10, wisdom: 8, charisma: 8 } } as never)
    block = randomUUID()
    await read(script(`${ONE}/blocks`, "POST", { id: block, sceneId: P("Portão"), index: null, content: { ...emptyBlock("encounter", "Emboscada"), type: "combat", surrender: "Entregam o mapa.", participants: [{ id: randomUUID(), name: "Goblin", ref: null, count: 4, role: "Cercam." }] } }))
    await prepareCast()
    await edit({ type: "scene", sceneId })
    publish.mockClear()
    audit.mockClear()
})
/** Três goblins no começo (dois à vista e um oculto) e um que chega depois. */
async function stage() {
    const { units } = await load()
    const wave = randomUUID()
    await edit({ type: "positions", items: [...units.map((unit, i) => ({ key: unit.key, position: cell(10 + i, 10) })), { key: ana, position: cell(2, 2) }, { key: bia, position: cell(3, 2) }] })
    await edit({ type: "units", keys: units.slice(0, 2).map((unit) => unit.key), patch: { hidden: false } })
    await edit({ type: "wave", wave: { id: wave, name: "Guardas", trigger: "O alarme toca.", round: 3, entryId: null } })
    await edit({ type: "units", keys: [units[3]!.key], patch: { waveId: wave } })
    return { keys: units.map((unit) => unit.key), wave }
}

describe("a Conferência e o comando de iniciar (DND-181)", () => {
    it("num lugar sem mapa, o combate só fica pronto com a cena que o início exige", async () => {
        const ready = caller("ready", readyRoute as unknown as Handler)
        const seen = async () => ((await read(ready(ONE))) as ReadyDto).items.find((item) => item.kind === "encounter")!
        await scenePreps().deleteMany({})
        await scenePreps().insertOne({ _id: P("Portão"), instance: randomUUID(), campaignId: world.id, createdBy: U.gm, sessionId: ONE, kind: "none", name: "Portão", revision: 1, updatedAt: 1, origin: { state: "ready", candidates: [] }, image: { state: "idle", turn: 0 }, review: { state: "idle", findings: [] }, inspection: null, scene: { state: "idle", turn: 0, sceneId: null }, source: null, edit: null, tasks: [], attempts: 0, next: 0 } as never)
        await edit({ type: "scene", sceneId: null })
        expect(await seen()).toMatchObject({ state: "decide", causes: [], detail: expect.stringContaining("precisa de uma cena da mesa") })
        expect((await start({}, 400)).code).toBe("SCENE_MISSING")

        await edit({ type: "scene", sceneId })
        expect((await seen()).state).toBe("ready")
        await start({ accept: true })
        expect((await fight())?.status).toBe("preparing")
        await scenePreps().deleteMany({})
    })
})

describe("aceitar a sugestão", () => {
    it("muda a dificuldade e as criaturas juntas, ou nada", async () => {
        const before = await load()
        const [key] = before.units.map((unit) => unit.key)
        const seen = async () => ({ target: (await load()).target, out: (await load()).units.filter((unit) => unit.out).map((unit) => unit.key) })
        const adjust = (keys: string[], rev: number, status: number) => send("edit", { type: "adjust", target: "low", keys, out: true }, rev, status)
        await adjust([key!], before.revision + 1, 409)
        await adjust([`${randomUUID()}:1`], before.revision, 400)
        expect(await seen()).toEqual({ target: before.target, out: [] })
        await adjust([key!], before.revision, 200)
        expect(await seen()).toEqual({ target: "low", out: [key] })
        expect((await load()).revision).toBe(before.revision + 1)
    })
})

describe("acesso", () => {
    it("é só do mestre dono; simulação e outra campanha não acham nada; a arquivada só consulta", async () => {
        const path = `${ONE}/${block}`
        await read(api(path, "GET", undefined, { as: U.A }), 403)
        await read(api(path, "GET", undefined, { as: U.admin }), 404)
        await MemberModel.updateOne({ campaignId: world.id, userId: U.B }, { $set: { status: "left" } })
        await read(api(path, "GET", undefined, { as: U.B }), 404)
        for (const action of ["edit", "start", "wave", "reveal", "outcome", "draft", "draft-stop"]) await read(api(`${path}/${action}`, "POST", {}, { as: U.A }), 403)
        state.realUserId = U.admin
        await read(api(path), 404)
        state.realUserId = undefined
        await read(api(path, "GET", undefined, { campaign: world.other }), 404)
        await read(api(`${ONE}/${randomUUID()}`), 404)
        await CampaignModel.updateOne({ _id: world.id }, { status: "archived" })
        expect(await load()).toMatchObject({ canEdit: false })
        await start({}, 409)
        expect(await live()).toEqual([])
    })
})

describe("plano", () => {
    it("lê o roteiro e o Elenco e não mostra nada na mesa até iniciar", async () => {
        const { keys, wave } = await stage()
        const dto = await load()
        expect(dto).toMatchObject({ place: { title: "Portão" }, script: { surrender: "Entregam o mapa." }, scene: { id: sceneId, live: true, stale: false }, waves: [{ id: wave, appliedAt: null }], combat: { status: "ended", mine: false }, started: null })
        expect(dto.units.map((unit) => [unit.name, unit.xp, unit.cr, unit.hidden, unit.waveId])).toEqual([["Goblin 1", 50, "1/4", false, null], ["Goblin 2", 50, "1/4", false, null], ["Goblin 3", 50, "1/4", true, null], ["Goblin 4", 50, "1/4", true, wave]])
        expect(dto.heroes.map((row) => [row.name, row.level])).toEqual([["Lia", 1], ["Bruna", 1]])
        expect(dto.units.map((unit) => unit.key)).toEqual(keys)
        expect(await Tokens.countDocuments({})).toBe(0)
        expect(await fight()).toBeUndefined()
        for (const [channels] of publish.mock.calls) expect(JSON.stringify(channels)).not.toMatch(new RegExp(`${U.A}|${U.B}`))
    })
    it("recusa a mudança feita sobre uma versão antiga", async () => {
        const { revision } = await load()
        await edit({ type: "settings", terrain: "enemies" })
        expect(await send("edit", { type: "settings", terrain: "party" }, revision, 409)).toMatchObject({ code: "REVISION_CONFLICT" })
        expect((await load()).terrain).toBe("enemies")
    })
    it("refazer o texto do encontro e perder vagas não apaga as posições", async () => {
        const { keys } = await stage()
        const row = ((await read(script(ONE))) as SessionPrepDto).blocks.find((entry) => entry.id === block)!
        const content = row.content as Extract<typeof row.content, { kind: "encounter" }>
        await read(script(`${ONE}/blocks/${block}`, "POST", { type: "edit", content: { ...content, strategies: "Fogem cedo.", participants: [] } }, { rev: row.revision }))
        const without = await load()
        expect(without.script.strategies).toBe("Fogem cedo.")
        expect(without.units.every((unit) => !unit.listed)).toBe(true)
        expect(without.units).toHaveLength(4)
        const now = ((await read(script(ONE))) as SessionPrepDto).blocks.find((entry) => entry.id === block)!
        await read(script(`${ONE}/blocks/${block}`, "POST", { type: "edit", content }, { rev: now.revision }))
        const back = await load()
        expect(back.units.find((unit) => unit.key === keys[1])).toMatchObject({ listed: true, position: cell(11, 10) })
    })
    it("o mapa trocado pede conferência e mantém as posições", async () => {
        await stage()
        await Scenes.updateOne({ _id: sceneId }, { grid: { ...initialGrid, x: 7 } })
        await CampaignModel.updateOne({ _id: world.id }, { $set: { "table.activeScene.grid": { ...initialGrid, x: 7 } } })
        const moved = await load()
        expect(moved.scene!.stale).toBe(true)
        expect(moved.units[0]!.position).toEqual(cell(10, 10))
        expect((await edit({ type: "checked" })).scene!.stale).toBe(false)
    })
    it("aponta a criatura sobre a parede da cena publicada", async () => {
        await stage()
        const wall = { a: randomUUID(), b: randomUUID() }
        await Barriers.create({ campaignId: world.id, sceneId, stamp: "1", live: { ...emptyGraph(), enabled: true, vertices: [{ id: wall.a, revision: 1, x: cell(10, 0).x, y: 0 }, { id: wall.b, revision: 1, x: cell(10, 0).x, y: 20 * initialGrid.size }], walls: [{ id: randomUUID(), revision: 1, a: wall.a, b: wall.b }] } } as never)
        const dto = await load()
        expect(dto.problems.start).toEqual([{ kind: "wall", key: dto.units[0]!.key, name: "Goblin 1" }])
        expect(await start({}, 409)).toMatchObject({ code: "PLACEMENT" })
        expect(await live()).toEqual([])
        expect((await start({ accept: true })).result.created).toBe(5)
    })
})

describe("iniciar", () => {
    it("põe só os três do começo e o grupo, monta o combate e rola uma iniciativa para os iguais", async () => {
        await stage()
        // Bônus maior que o dado: sem ele na soma, o total nunca chega a 51.
        await Npcs.updateMany({ campaignId: world.id }, { $set: { "statBlock.initiative": 50 } })
        const { result, encounter } = await start()
        expect(result).toEqual({ created: 5, published: 0, reused: 0, combatants: 5 })
        expect((await goblins()).map((token) => [token.name, token.hidden, token.position])).toEqual([["Goblin 1", false, cell(10, 10)], ["Goblin 2", false, cell(11, 10)], ["Goblin 3", true, cell(12, 10)]])
        const now = (await fight())!
        expect(now.status).toBe("preparing")
        const rolled = now.slots.filter((slot) => slot.key.startsWith("npc:")).map((slot) => slot.total)
        expect(rolled).toHaveLength(3)
        expect(new Set(rolled).size).toBe(1)
        expect(rolled[0]).toBeGreaterThanOrEqual(51)
        expect(rolled[0]).toBeLessThanOrEqual(70)
        // Quem joga rola a própria iniciativa.
        expect(now.slots.filter((slot) => slot.key.startsWith("character:")).map((slot) => slot.total)).toEqual([null, null])
        expect(encounter).toMatchObject({ combat: { status: "preparing", mine: true }, outcome: null })
        expect(encounter.started).not.toBeNull()
        expect(audit).toHaveBeenCalledWith(expect.objectContaining({ entidade: "EncontroSessao", depois: { action: "iniciar", ...result } }))
    })
    it("o jogador não recebe o oculto, o reforço, as áreas nem as notas", async () => {
        await stage()
        await edit({ type: "area", area: { id: randomUUID(), kind: "hazard", name: "Poço secreto", note: "Cai quem pisar.", at: { x: 0, y: 0 }, width: 10, height: 10 } })
        await start()
        const headers = new Headers()
        const board = await (await tokenService(false, { id: world.id, path: [] }, { method: "GET", headers, url: "https://local.invalid", json: async () => null }, { id: U.A })).json()
        const combat = await snapshot(world.id, U.A, sceneId)
        const seen = JSON.stringify([board, combat, publish.mock.calls])
        expect(seen).toContain("Goblin 1")
        for (const secret of ["Goblin 3", "Goblin 4", "Poço secreto", "Cai quem pisar", "Guardas", "O alarme toca", "Entregam o mapa"]) expect(seen).not.toContain(secret)
        // A mesa avisa os jogadores de que os tokens mudaram, sem dizer quais.
        expect(publish.mock.calls.find(([channels, event]) => event === CAMPAIGN_EVENTS.tokens && JSON.stringify(channels).includes(U.A))?.[2]).toEqual({ campaignId: world.id })
        for (const [channels, event] of publish.mock.calls) if (event === CAMPAIGN_EVENTS.encounters) expect(JSON.stringify(channels)).not.toMatch(new RegExp(`${U.A}|${U.B}`))
    })
    it("repetir o pedido devolve a mesma resposta, em sequência e em paralelo", async () => {
        await stage()
        const { revision } = await load()
        const operation = randomUUID()
        const both = await Promise.all([start({ operation }, 200, revision), start({ operation }, 200, revision)])
        const again = await start({ operation }, 200, revision)
        expect(both.map((row) => row.result)).toEqual([again.result, again.result])
        expect(await live()).toHaveLength(5)
        expect((await fight())!.slots).toHaveLength(5)
        // Outro pedido só confere: ninguém entra duas vezes e a iniciativa não é rolada de novo.
        const before = (await fight())!.slots
        expect((await start()).result).toEqual({ created: 0, published: 0, reused: 5, combatants: 5 })
        expect((await fight())!.slots).toEqual(before)
    })
    it("com outro combate em curso, só entra se o mestre mandar, e não mexe nele", async () => {
        await stage()
        const other = { key: `npc:${"f".repeat(24)}`, total: 30, join: 1 }
        await Combats.create({ campaignId: world.id, updatedBy: U.gm, fight: { revision: 4, encounter: "outro", status: "running", round: 2, active: other.key, manual: false, slots: [other] } })
        expect(await start({}, 409)).toMatchObject({ code: "COMBAT_OPEN" })
        expect(await live()).toEqual([])
        expect(await fight()).toMatchObject({ revision: 4, slots: [other] })
        await start({ join: true })
        expect(await fight()).toMatchObject({ encounter: "outro", status: "running", round: 2, active: other.key })
        expect((await fight())!.slots).toContainEqual(other)
        expect((await fight())!.slots).toHaveLength(6)
    })
    it("quem já está na mesa não muda de lugar, de PV nem de condição, nem ao trocar de cena e voltar", async () => {
        await stage()
        const { encounter } = await start()
        const hurt = encounter.units[0]!
        await Npcs.updateOne({ _id: hurt.npcId }, { hpCurrent: 2, conditions: ["poisoned"] })
        await Tokens.updateOne({ campaignId: world.id, id: hurt.tokenId }, { $set: { "live.position": cell(7, 7) } })
        const slots = (await fight())!.slots
        await open(await makeScene("Estrada"))
        expect(await start({}, 409)).toMatchObject({ code: "SCENE_NOT_LIVE" })
        await open(sceneId)
        await start()
        expect((await live()).find((token) => token.id === hurt.tokenId)!.position).toEqual(cell(7, 7))
        expect(await Npcs.findById(hurt.npcId).lean()).toMatchObject({ hpCurrent: 2, conditions: ["poisoned"] })
        expect((await fight())!.slots).toEqual(slots)
    })
    it("a ficha que só estava na preparação vira o mesmo token, e não um segundo", async () => {
        await stage()
        const { units } = await load()
        const draft = { ...newToken({ kind: "npc", npcId: units[0]!.npcId!, name: "Goblin torto" }, "d".repeat(24), 1, cell(1, 1), 1), hidden: true }
        await Tokens.create({ campaignId: world.id, sceneId, id: draft.id, live: null, base: null, draft })
        const { result } = await start()
        expect(result).toMatchObject({ created: 4, published: 1 })
        const mine = (await goblins()).filter((token) => token.kind === "npc" && token.npcId === units[0]!.npcId)
        expect(mine).toMatchObject([{ id: draft.id, name: "Goblin torto", position: cell(10, 10), hidden: false }])
        const row = (await Tokens.findOne({ id: draft.id }).lean())!
        expect("draft" in row || "base" in row).toBe(false)
    })
    it("quem fica fora desta vez entra na cena, mas não no combate; o neutro também", async () => {
        const { keys } = await stage()
        const { units } = await edit({ type: "units", keys: [keys[1]!], patch: { side: "neutral" } })
        await start({ benched: [`npc:${units[0]!.npcId}`, `character:${bia}`] })
        expect(await live()).toHaveLength(5)
        expect((await fight())!.slots.map((slot) => slot.key).sort()).toEqual([`character:${ana}`, `npc:${units[2]!.npcId}`].sort())
    })
    it("sem posição marcada, todos entram no mapa sem se sobrepor", async () => {
        await start()
        const spots = (await live()).map((token) => token.position)
        expect(spots).toHaveLength(6)
        expect(new Set(spots.map((spot) => JSON.stringify(spot))).size).toBe(6)
        expect((await load()).issues.filter((issue) => issue.kind === "overlap" || issue.kind === "outside")).toEqual([])
    })
    it("a falha no meio não deixa nada pela metade", async () => {
        await stage()
        const { revision } = await load()
        const spy = vi.spyOn(Combats, "updateOne").mockImplementationOnce(() => { throw new Error("queda") })
        await start({}, 502)
        spy.mockRestore()
        expect(await live()).toEqual([])
        expect(await fight()).toBeUndefined()
        expect((await load()).revision).toBe(revision)
        expect((await start()).result.created).toBe(5)
    })
})

describe("durante o jogo", () => {
    it("o reforço só entra quando o mestre chama, uma vez, e age junto com os iguais", async () => {
        const { wave } = await stage()
        const call = async (operation: string, status = 200, rev?: number) => send("wave", { operation, seen: (await load()).stamps.waves[wave] ?? NEVER, waveId: wave, accept: false }, rev ?? (await load()).revision, status)
        expect(await call(randomUUID(), 409)).toMatchObject({ code: "NOT_STARTED" })
        await start()
        // Chegar a rodada do lembrete não chama ninguém.
        await Combats.updateOne({ campaignId: world.id }, { $set: { "fight.round": 3, "fight.status": "running" } })
        expect((await load()).waves[0]!.appliedAt).toBeNull()
        expect(await goblins()).toHaveLength(3)
        const { revision } = await load()
        const operation = randomUUID()
        const first = (await call(operation, 200, revision)) as EncounterRunDto
        expect(first.result).toMatchObject({ created: 1, combatants: 6 })
        expect(((await call(operation, 200, revision)) as EncounterRunDto).result).toEqual(first.result)
        expect(await call(randomUUID(), 409)).toMatchObject({ code: "WAVE_APPLIED" })
        expect(await goblins()).toHaveLength(4)
        const totals = (await fight())!.slots.filter((slot) => slot.key.startsWith("npc:")).map((slot) => slot.total)
        expect(new Set(totals).size).toBe(1)
    })
    it("revelar mostra o oculto aos jogadores", async () => {
        const { keys } = await stage()
        await start()
        const reveal = async (status = 200) => send("reveal", { operation: randomUUID(), keys: [keys[2]] }, (await load()).revision, status)
        await reveal()
        expect((await goblins()).map((token) => token.hidden)).toEqual([false, false, false])
        expect(await reveal(400)).toMatchObject({ code: "NOTHING_TO_DO" })
    })
    it("resolver sem luta não cria combate, e encerrar só vale para o combate deste encontro", async () => {
        await stage()
        expect((await settle("deal", false)).outcome).toMatchObject({ kind: "deal", note: "Deram o mapa." })
        expect(await fight()).toBeUndefined()
        expect(await settle("deal", true, 409)).toMatchObject({ code: "COMBAT_CHANGED" })
        expect((await settle(null, false)).outcome).toBeNull()
        await start()
        await Combats.updateOne({ campaignId: world.id }, { $set: { "fight.status": "running", "fight.round": 1 } })
        expect(await settle("surrender", true)).toMatchObject({ outcome: { kind: "surrender" }, combat: { status: "ended", mine: false } })
        expect(await CombatFacts.countDocuments({ campaignId: world.id, kind: "end" })).toBe(1)
        // Os tokens continuam na mesa: o mestre decide o que fazer com eles.
        expect(await live()).toHaveLength(5)
        expect(JSON.stringify(audit.mock.calls)).not.toContain("Deram o mapa")
    })
})

describe("a cena publicada antes da hora (F2)", () => {
    /** "Levar à cena" do Elenco, com todos à vista. */
    async function place() {
        const members = async () => ((await read(cast(ONE))) as CastDto).members
        const [row] = await members()
        await read(cast(`${ONE}/${row!.id}/update`, "POST", { token: { name: null, side: null, hidden: false } }, { rev: row!.revision }))
        await read(cast(`${ONE}/place`, "POST", { sceneId, live: true, items: (await members()).map(({ id, revision }) => ({ id, revision })) }))
    }
    /** Um comando do mestre direto na mesa, fora das ações do encontro. */
    async function onTable(command: (target: { id: string; revision: number }) => object, token: { id: string; revision: number }, floor?: string) {
        const version = (await CampaignModel.findById(world.id).lean())!.table!.version
        await tokenService(false, { id: world.id, path: ["commands"] }, { method: "POST", headers: new Headers({ "If-Match": String(version), "X-Operation": randomUUID(), ...(floor ? { "X-Scene": floor } : {}) }), url: "https://local.invalid", json: async () => command({ id: token.id, revision: token.revision }) }, { id: U.gm })
    }
    const hide = (hidden: boolean, token: { id: string; revision: number }, floor?: string) => onTable((target) => ({ action: "edit", targets: [target], patch: { hidden } }), token, floor)
    /** Põe um sótão na mesa, junto da cena do encontro. */
    async function upstairs() {
        const attic = await makeScene("Sótão")
        const { table } = (await CampaignModel.findById(world.id).lean())!
        const ground = table!.activeScene!, { name, mapId, mapVersionId, grid } = (await Scenes.findById(attic).lean())!
        await CampaignModel.updateOne({ _id: world.id }, { $set: { "table.floors": [{ ...ground, label: "Térreo", elevation: 0 }, { ...ground, sceneId: attic, name, mapId, mapVersionId, grid, label: "Sótão", elevation: 3 }] } })
        return { attic, table }
    }
    it("publicar não mostra a emboscada nem o reforço; cada um entra na sua hora, com o mesmo token", async () => {
        const { keys, wave } = await stage()
        await edit({ type: "units", keys: [keys[2]!], patch: { hidden: true } })
        await place()
        const drafts = (await Tokens.find({ sceneId }).lean()).map((row) => row.id).sort()
        expect(drafts).toHaveLength(4)
        await publishScene()
        expect(await goblins()).toEqual([])
        expect(JSON.stringify(await board())).not.toContain("Goblin")
        // Publicar de novo, com a cena já na mesa, também não.
        await publishScene()
        expect(await goblins()).toEqual([])

        await start()
        expect((await goblins()).map((token) => [token.name, token.hidden, token.position])).toEqual([["Goblin 1", false, cell(10, 10)], ["Goblin 2", false, cell(11, 10)], ["Goblin 3", true, cell(12, 10)]])
        await publishScene()
        const seen = JSON.stringify(await board())
        expect(seen).toContain("Goblin 1")
        expect(seen).not.toMatch(/Goblin [34]/)
        await callWave(wave)
        expect((await goblins()).map((token) => token.id).sort()).toEqual(drafts)
    })
    it("a outra cópia do token continua na preparação depois que uma delas entra", async () => {
        const { keys } = await stage()
        await edit({ type: "units", keys: [keys[0]!], patch: { hidden: true } })
        await place()
        const { npcId } = (await load()).units[0]!
        const copies = async () => (await Tokens.find({ sceneId }).lean()).filter((row) => [row.live, row.draft].some((token) => token?.kind === "npc" && token.npcId === npcId))
        const { id, draft } = (await copies())[0]!
        const headers = new Headers({ "If-Match": String((await Scenes.findById(sceneId).lean())!.revision), "X-Operation": randomUUID() })
        await offTable(world.id, () => tokenService(true, { id: world.id, sceneId, path: ["commands"] }, { method: "POST", headers, url: "https://local.invalid", json: async () => ({ action: "duplicate", targets: [{ id, revision: draft!.revision }] }) }, { id: U.gm }))
        expect((await copies()).map((row) => row.draft!.hidden)).toEqual([false, false])

        await publishScene()
        expect(await goblins()).toEqual([])
        await start()
        await publishScene()
        const rows = await copies()
        expect(rows.filter((row) => row.live).map((row) => row.live!.hidden)).toEqual([true])
        expect(rows.filter((row) => !row.live)).toHaveLength(1)
        expect(JSON.stringify(await board())).not.toContain("Goblin 1")
        // Resolver sem revelar também não entrega a cópia.
        await settle("retreat", false)
        await publishScene()
        expect(JSON.stringify(await board())).not.toContain("Goblin 1")
        await settle(null, false)
        await send("reveal", { operation: randomUUID(), keys: [keys[0]] }, (await load()).revision)
        await publishScene()
        expect((await goblins()).filter((token) => token.kind === "npc" && token.npcId === npcId)).toHaveLength(1)
        expect(JSON.stringify(await board())).toContain("Goblin 1")
        // Resolvido e já visto pelos jogadores, a cópia volta a seguir a publicação normal.
        await settle("defeated", false)
        await publishScene()
        expect((await goblins()).filter((token) => token.kind === "npc" && token.npcId === npcId)).toHaveLength(2)
    })
    describe("a cópia de quem os jogadores ainda não viram", () => {
        /** Uma emboscada oculta com dois tokens da mesma ficha: um entra, e o outro, visível, fica na preparação. */
        async function pair() {
            const { keys } = await stage()
            await edit({ type: "units", keys: [keys[0]!], patch: { hidden: true } })
            await place()
            const { npcId } = (await load()).units[0]!
            const { id, draft } = (await Tokens.find({ sceneId, "draft.npcId": npcId }).lean())[0]!
            const headers = new Headers({ "If-Match": String((await Scenes.findById(sceneId).lean())!.revision), "X-Operation": randomUUID() })
            await offTable(world.id, () => tokenService(true, { id: world.id, sceneId, path: ["commands"] }, { method: "POST", headers, url: "https://local.invalid", json: async () => ({ action: "duplicate", targets: [{ id, revision: draft!.revision }] }) }, { id: U.gm }))
            await start()
            const mine = async () => (await goblins()).filter((token) => token.kind === "npc" && token.npcId === npcId)
            return { key: keys[0]!, mine }
        }
        const remove = (token: { id: string; revision: number }) => onTable((target) => ({ action: "delete", targets: [target] }), token)

        it("remover da mesa o token oculto não a solta, nem depois de levar o encontro para outra cena", async () => {
            const { mine } = await pair()
            expect((await mine()).map((token) => token.hidden)).toEqual([true])
            await settle("retreat", false)
            await remove((await mine())[0]!)
            await publishScene()
            expect(await mine()).toEqual([])
            expect(JSON.stringify(await board())).not.toContain("Goblin 1")
            const bridge = await makeScene("Ponte")
            await edit({ type: "scene", sceneId: bridge })
            await publishScene()
            expect(await mine()).toEqual([])
            // Nem depois de recomeçar na outra cena.
            await publishScene(bridge)
            await start({ accept: true })
            await settle("retreat", false)
            await publishScene()
            expect(await mine()).toEqual([])
        })
        it("revelada pelo encontro, ela volta à publicação normal, mesmo sem o token na mesa", async () => {
            const { key, mine } = await pair()
            await send("reveal", { operation: randomUUID(), keys: [key] }, (await load()).revision)
            await settle("defeated", false)
            await remove((await mine())[0]!)
            await publishScene()
            expect((await mine()).map((token) => token.hidden)).toEqual([false])
        })
        it("mostrada direto na mesa e escondida de novo, também conta como vista", async () => {
            const { mine } = await pair()
            await hide(false, (await mine())[0]!)
            await hide(true, (await mine())[0]!)
            await settle("defeated", false)
            await remove((await mine())[0]!)
            await publishScene()
            expect(await mine()).toHaveLength(1)
        })
        it("a publicação que mostra o token que entrou também conta", async () => {
            const { mine } = await pair()
            const [token] = await mine()
            await Tokens.updateOne({ id: token!.id }, { $set: { base: token, draft: { ...token, hidden: false } } })
            await publishScene()
            expect((await mine()).map((row) => row.hidden)).toEqual([false])
            await settle("defeated", false)
            await remove((await mine())[0]!)
            await publishScene()
            expect(await mine()).toHaveLength(1)
        })
        it("quem já entrou à vista não depende de revelar", async () => {
            await stage()
            await start()
            const { npcId } = (await load()).units[0]!
            const doc = await encounters().findOne({ campaignId: world.id })
            const { tokens } = doc!.started!
            expect(tokens.find((token) => token.npcId === npcId)).toMatchObject({ sceneId, seen: true })
            expect(tokens.map((token) => token.seen).sort()).toEqual([false, true, true])
        })
        /** Outra aparição da mesma ficha, à vista, com token próprio. */
        const appear = async (id: string, npcId: string, draft = false) => {
            const token = newToken({ kind: "npc", npcId, name: "Goblin 1" }, new Types.ObjectId().toString(), 1, cell(4, 4), 1)
            await Tokens.create({ campaignId: world.id, sceneId: id, id: token.id, ...(draft ? { live: null, base: null, draft: token } : { live: token }) })
        }
        it("a mesma ficha à vista em outra cena não solta a cópia desta, com ou sem o token oculto (F11)", async () => {
            const { mine } = await pair()
            const npcId = (await load()).units[0]!.npcId!
            await settle("retreat", false)
            const road = await makeScene("Estrada")
            await appear(road, npcId, true)
            await publishScene(road)
            expect((await live(road)).map((token) => token.hidden)).toEqual([false])
            await publishScene()
            expect((await mine()).map((token) => token.hidden)).toEqual([true])
            expect(JSON.stringify(await board())).not.toContain("Goblin 1")
            await remove((await mine())[0]!)
            await publishScene()
            expect(await mine()).toEqual([])
        })
        it("à vista em outro encontro da mesma cena, também não (F11)", async () => {
            const { mine } = await pair()
            const npcId = (await load()).units[0]!.npcId!
            await settle("retreat", false)
            const token = (await mine())[0]!
            // Outro encontro, já resolvido, em que a mesma ficha apareceu com outro token.
            const doc = (await encounters().findOne({ campaignId: world.id }))!
            await encounters().insertOne({ ...doc, _id: randomUUID(), units: [], started: { ...doc.started!, tokens: [{ id: "f".repeat(24), npcId, sceneId, floorId: sceneId, seen: true }] } })
            await publishScene()
            expect((await mine()).map((row) => row.id)).toEqual([token.id])
        })
        it("já vista num encontro resolvido, a cópia espera o próximo encontro da cena que ainda vai usá-la", async () => {
            const npc = await addNpc("Varn"), entry = await addEntry({ title: "Varn" })
            await read(link("npc", npc.id, { id: entry.id, revision: entry.revision }), 201)
            const encounter = (title: string) => ({ ...emptyBlock("encounter", title), type: "combat", participants: [{ id: randomUUID(), name: "Varn", ref: { type: "entry", id: entry.id }, count: 1, role: "" }] })
            const add = async (id: string, title: string) => read(script(`${ONE}/blocks`, "POST", { id, sceneId: P("Portão"), index: null, content: encounter(title) }))
            const mine = async () => (await goblins()).filter((token) => token.kind === "npc" && token.npcId === npc.id)
            const next = randomUUID()
            block = randomUUID()
            const first = block
            await add(first, "Tocaia")
            await add(next, "Revanche")
            for (block of [next, first]) await edit({ type: "scene", sceneId })
            await appear(sceneId, npc.id, true)
            await start({ accept: true })
            await appear(sceneId, npc.id, true)
            expect((await mine()).map((token) => token.hidden)).toEqual([false])
            await settle("defeated", false)
            await remove((await mine())[0]!)
            await publishScene()
            expect(await mine()).toEqual([])
            const row = ((await read(script(ONE))) as SessionPrepDto).blocks.find((entry) => entry.id === next)!
            await read(script(`${ONE}/blocks/${next}`, "POST", { type: "remove" }, { rev: row.revision }))
            await publishScene()
            expect(await mine()).toHaveLength(1)
        })
        it("com andares, só conta à vista na cena em que ela entrou, inclusive ao voltar pela troca de andar (F11)", async () => {
            const { mine } = await pair()
            const npcId = (await load()).units[0]!.npcId!
            const { attic, table } = await upstairs()
            const token = (await mine())[0]!
            const transfer = async (from: string, to: string) => {
                const { id, revision } = (await live(from)).find((row) => row.id === token.id)!
                await transition(world.id, { id: U.gm }, { version: table!.version, sceneId: from }, { action: "transfer", operation: randomUUID(), to, tokens: [{ id, revision }] })
            }
            const seen = async () => (await encounters().findOne({ campaignId: world.id }))!.started!.tokens.find((row) => row.npcId === npcId)
            await transfer(sceneId, attic)
            await Tokens.updateOne({ id: token.id }, { $set: { "live.hidden": false } })
            expect(await seen()).toEqual({ id: token.id, npcId, sceneId, floorId: sceneId, seen: false })
            await transfer(attic, sceneId)
            expect(await seen()).toEqual({ id: token.id, npcId, sceneId, floorId: sceneId, seen: true })
        })
    })
    describe("quem já estava em outro andar e foi reaproveitado (F13)", () => {
        /** A ficha do primeiro goblin já tem um token no sótão, e uma cópia espera na preparação da cena do encontro. */
        async function above(hidden: boolean) {
            const { keys } = await stage()
            await edit({ type: "units", keys: [keys[0]!], patch: { hidden: true } })
            await place()
            const npcId = (await load()).units[0]!.npcId!
            const { attic } = await upstairs()
            const put = async (x: number) => {
                const token = { ...newToken({ kind: "npc", npcId, name: "Goblin 1" }, new Types.ObjectId().toString(), 1, cell(x, 4), x), hidden }
                await Tokens.create({ campaignId: world.id, sceneId: attic, id: token.id, live: token })
                return token.id
            }
            const show = async (id: string) => hide(false, (await live(attic)).find((token) => token.id === id)!, attic)
            const entry = async () => (await encounters().findOne({ campaignId: world.id }))!.started!.tokens.filter((row) => row.npcId === npcId)
            return { attic, npcId, reused: await put(4), put, show, entry }
        }
        it("revelado no andar dele, conta como visto; outra aparição da ficha ali, não", async () => {
            const { attic, npcId, reused, put, show, entry } = await above(true)
            const other = await put(8)
            await start()
            expect(await entry()).toEqual([{ id: reused, npcId, sceneId, floorId: attic, seen: false }])
            await show(other)
            expect(await entry()).toMatchObject([{ id: reused, seen: false }])
            await show(reused)
            expect(await entry()).toEqual([{ id: reused, npcId, sceneId, floorId: attic, seen: true }])
            // Visto e resolvido: a cópia da cena do encontro volta à publicação normal.
            const mine = async () => (await goblins()).filter((token) => token.kind === "npc" && token.npcId === npcId)
            await publishScene()
            expect(await mine()).toEqual([])
            await settle("defeated", false)
            await publishScene()
            expect(await mine()).toHaveLength(1)
        })
        it("já à vista no andar dele ao iniciar, entra como visto", async () => {
            const { attic, npcId, reused, entry } = await above(false)
            await start()
            expect(await entry()).toEqual([{ id: reused, npcId, sceneId, floorId: attic, seen: true }])
        })
    })
    describe("antes de o mestre gravar qualquer coisa no encontro (F12)", () => {
        /** Liga a cena da mesa à cena do roteiro, como o preparo do lugar faz. */
        const connect = (id: string | null) => CampaignPlans.updateOne({ campaignId: world.id }, { $set: { "nodes.$[scene].sceneId": id } }, { arrayFilters: [{ "scene.id": P("Portão") }] })
        const names = async () => (await goblins()).map((token) => token.name).sort()
        const everyone = ["Goblin 1", "Goblin 2", "Goblin 3", "Goblin 4"]
        beforeEach(async () => {
            await encounters().deleteMany({})
        })
        it("publicar, ver como jogador e duplicar já não entregam a emboscada, e iniciar a leva para a mesa", async () => {
            await connect(sceneId)
            await place()
            expect(await encounters().countDocuments({})).toBe(0)
            state.user = U.gm
            const preview = await scenePreviewRoute(new NextRequest(`http://localhost/?x=${cell(5, 5).x}&y=${cell(5, 5).y}`), { params: Promise.resolve({ id: world.id, sceneId }) })
            expect(await preview.text()).not.toContain("Goblin")
            const { revision } = (await Scenes.findById(sceneId).lean())!
            const copy = await runSceneCommand({ campaignId: world.id, actor: U.gm, action: "duplicate", target: sceneId, revision, expected: "0", operation: randomUUID() })
            expect((await live(copy.id)).map((token) => token.hidden)).toEqual([true, true, true, true])
            for (let i = 0; i < 2; i++) await publishScene()
            expect(await names()).toEqual([])
            expect(JSON.stringify(await board())).not.toContain("Goblin")
            await start({ accept: true })
            expect(await names()).toEqual(everyone)
        })
        it("o plano gravado antes de a cena ser ligada também reserva os seus", async () => {
            await edit({ type: "settings", terrain: "enemies" })
            expect((await load()).scene).toBeNull()
            await connect(sceneId)
            await place()
            await publishScene()
            expect(await names()).toEqual([])
        })
        it("vale a versão em jogo, mesmo que o trecho saia do roteiro; encerrada a partida, a publicação volta ao normal", async () => {
            await connect(sceneId)
            await place()
            const { play: opened } = (await read(play("", "POST", { sessionId: ONE }), 201)) as { play: { id: string } }
            const row = ((await read(script(ONE))) as SessionPrepDto).blocks.find((entry) => entry.id === block)!
            await read(script(`${ONE}/blocks/${block}`, "POST", { type: "remove" }, { rev: row.revision }))
            await read(cast(ONE))
            await publishScene()
            expect(await names()).toEqual([])
            await read(play(`${opened.id}/end`, "POST", {}))
            await read(cast(ONE))
            await publishScene()
            expect(await names()).toEqual(everyone)
        })
        it("cena que o roteiro não liga ao encontro, ou encontro que o mestre levou para outra, publica normalmente", async () => {
            await connect(await makeScene("Estrada"))
            await place()
            await publishScene()
            expect(await names()).toEqual(everyone)
            await connect(sceneId)
            await edit({ type: "scene", sceneId: await makeScene("Ponte") })
            await publishScene()
            expect(await names()).toEqual(everyone)
        })
    })
    describe("o texto do encontro mudou e ninguém abriu o Elenco depois (F14)", () => {
        type Participant = Extract<SessionPrepDto["blocks"][number]["content"], { kind: "encounter" }>["participants"][number]
        const row = async () => ((await read(script(ONE))) as SessionPrepDto).blocks.find((entry) => entry.id === block)!
        const command = async (body: object) => read(script(`${ONE}/blocks/${block}`, "POST", body, { rev: (await row()).revision }))
        async function rewrite(change: (participants: Participant[]) => Participant[]) {
            const content = (await row()).content as Extract<SessionPrepDto["blocks"][number]["content"], { kind: "encounter" }>
            await command({ type: "edit", content: { ...content, participants: change(content.participants) } })
        }
        const names = async () => (await goblins()).map((token) => token.name).sort()
        const everyone = ["Goblin 1", "Goblin 2", "Goblin 3", "Goblin 4"]
        /** O elenco como está guardado: publicar só lê. */
        const stored = () => castMembers().find({ campaignId: world.id }).sort({ _id: 1 }).toArray()
        let varn: Participant, npcId = ""
        /** A cena ligada pelo roteiro, sem plano gravado, e um NPC recorrente que ainda não participa. */
        beforeEach(async () => {
            await encounters().deleteMany({})
            await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { "nodes.$[scene].sceneId": sceneId } }, { arrayFilters: [{ "scene.id": P("Portão") }] })
            const npc = await addNpc("Varn"), entry = await addEntry({ title: "Varn" })
            await read(link("npc", npc.id, { id: entry.id, revision: entry.revision }), 201)
            npcId = npc.id
            varn = { id: randomUUID(), name: "Varn", ref: { type: "entry", id: entry.id }, count: 1, role: "" }
        })
        it.each([
            ["os goblins", (list: Participant[]) => list.filter((entry) => entry.name === "Varn"), everyone],
            ["o NPC recorrente", (list: Participant[]) => list.filter((entry) => entry.name !== "Varn"), ["Varn"]],
        ])("tirar %s do trecho os devolve à publicação, e quem ficou continua reservado", async (_who, keep, shown) => {
            await rewrite((list) => [...list, varn])
            await place()
            await publishScene()
            expect(await names()).toEqual([])
            await rewrite(keep)
            const before = await stored()
            await publishScene()
            expect(await names()).toEqual(shown)
            expect(await stored()).toEqual(before)
            // Abrir o Elenco depois não muda a resposta.
            await read(cast(ONE))
            await publishScene()
            expect(await names()).toEqual(shown)
        })
        it("com o plano já gravado, ou com o participante em preparo, também", async () => {
            await edit({ type: "scene", sceneId })
            await place()
            await castMembers().updateMany({ campaignId: world.id }, { $set: { busy: true } })
            await rewrite(() => [varn])
            await publishScene()
            expect(await names()).toEqual(everyone)
        })
        it("quem acabou de entrar no trecho já fica reservado", async () => {
            const id = "f".repeat(24)
            await Tokens.create({ campaignId: world.id, sceneId, id, live: null, base: null, draft: newToken({ kind: "npc", npcId, name: "Varn" }, id, 1, cell(1, 1), 1) })
            await rewrite((list) => [...list, varn])
            await publishScene()
            expect(await names()).toEqual([])
            await rewrite((list) => list.filter((entry) => entry.id !== varn.id))
            await publishScene()
            expect(await names()).toEqual(["Varn"])
        })
        it("remover o trecho inteiro solta todos", async () => {
            await place()
            await command({ type: "remove" })
            await publishScene()
            expect(await names()).toEqual(everyone)
        })
        it("com a partida aberta, quem a versão em jogo cita continua reservado até ela acabar", async () => {
            await place()
            const { play: opened } = (await read(play("", "POST", { sessionId: ONE }), 201)) as { play: { id: string } }
            await rewrite(() => [varn])
            await publishScene()
            expect(await names()).toEqual([])
            await read(play(`${opened.id}/end`, "POST", {}))
            await publishScene()
            expect(await names()).toEqual(everyone)
        })
    })
    it("a prévia reconhece as fichas como estavam quando começou, mesmo renomeadas no meio (F15)", async () => {
        // Reconhecido só pelo nome: trecho próprio e linha do encontro, sem vínculo com o Diário nem linha no Elenco.
        const { id: npcId } = await addNpc("Varn"), id = "f".repeat(24)
        await read(script(`${ONE}/blocks`, "POST", { id: randomUUID(), sceneId: P("Portão"), index: null, content: emptyBlock("npc", "Varn") }))
        block = randomUUID()
        await read(script(`${ONE}/blocks`, "POST", { id: block, sceneId: P("Portão"), index: null, content: { ...emptyBlock("encounter", "Tocaia"), type: "combat", participants: [{ id: randomUUID(), name: "Varn", ref: null, count: 1, role: "" }] } }))
        await encounters().deleteMany({})
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { "nodes.$[scene].sceneId": sceneId } }, { arrayFilters: [{ "scene.id": P("Portão") }] })
        await Tokens.create({ campaignId: world.id, sceneId, id, live: null, base: null, draft: newToken({ kind: "npc", npcId, name: "Varn" }, id, 1, cell(6, 5), 1) })
        state.user = U.gm
        const preview = async () => (await scenePreviewRoute(new NextRequest(`http://localhost/?x=${cell(5, 5).x}&y=${cell(5, 5).y}`), { params: Promise.resolve({ id: world.id, sceneId }) })).text()
        expect(await preview()).not.toContain("Varn")

        // A prévia para logo depois de ler os tokens, e outra janela renomeia a ficha.
        const find = Tokens.find.bind(Tokens)
        const paused = vi.spyOn(Tokens, "find").mockImplementationOnce(((...args: Parameters<typeof find>) => {
            const query = find(...args), exec = query.exec.bind(query)
            query.exec = async () => {
                const rows = await exec()
                expect((await Npcs.updateOne({ _id: npcId }, { $set: { "statBlock.name": "Zoltan" } })).modifiedCount).toBe(1)
                return rows
            }
            return query
        }) as typeof find)
        const during = await preview()
        paused.mockRestore()
        expect(JSON.parse(during).data.sceneId).toBe(sceneId)
        expect(during).not.toContain("Varn")
        // Na seguinte, o roteiro já não reconhece a ficha renomeada, e o token aparece.
        expect(await preview()).toContain("Varn")
    })
    it("publicar um lugar lê os registros uma vez só, sem o texto do diário, e protege todos os andares (F16)", async () => {
        const attic = await makeScene("Sótão")
        const first = (await load()).units.map((unit) => unit.npcId!)
        await another()
        await edit({ type: "scene", sceneId: attic })
        const second = (await load()).units.map((unit) => unit.npcId!)
        for (const [floor, sheets] of [[sceneId, first], [attic, second]] as const)
            for (const [i, npcId] of sheets.entries()) {
                const id = new Types.ObjectId().toString()
                await Tokens.create({ campaignId: world.id, sceneId: floor, id, live: null, base: null, draft: newToken({ kind: "npc", npcId, name: `Goblin ${i + 1}` }, id, 1, cell(i, 1), 1) })
            }
        await Places.create({ campaignId: world.id, name: "Casa", unit: "m", revision: 1, operation: randomUUID(), floors: [{ sceneId, name: "Térreo", elevation: 0 }, { sceneId: attic, name: "Sótão", elevation: 3 }] })
        await CampaignModel.updateOne({ _id: world.id }, { $unset: { table: 1 } })
        const find = vi.spyOn(JournalEntries, "find")
        await publishScene()
        const queries = find.mock.results.map(({ value }) => value as ReturnType<typeof JournalEntries.find>)
        find.mockRestore()
        expect((await CampaignModel.findById(world.id).lean())!.table!.floors).toHaveLength(2)
        expect(queries.map((query) => Object.keys(query.projection() ?? {}).sort())).toEqual([["draft.aliases", "draft.attachments", "draft.subject", "draft.title", "kind"]])
        expect([...(await live()), ...(await live(attic))]).toEqual([])
    })
    it("a prévia como jogador e a cópia da cena também não entregam ninguém", async () => {
        await stage()
        await place()
        state.user = U.gm
        const preview = await scenePreviewRoute(new NextRequest(`http://localhost/?x=${cell(5, 5).x}&y=${cell(5, 5).y}`), { params: Promise.resolve({ id: world.id, sceneId }) })
        expect(preview.status).toBe(200)
        expect(await preview.text()).not.toContain("Goblin")
        const { revision } = (await Scenes.findById(sceneId).lean())!
        const copy = await runSceneCommand({ campaignId: world.id, actor: U.gm, action: "duplicate", target: sceneId, revision, expected: "0", operation: randomUUID() })
        expect((await live(copy.id)).map((token) => token.hidden)).toEqual([true, true, true, true])
    })
    it("a cena que sai da mesa e volta não traz de volta quem ficou reservado", async () => {
        const { units } = await load()
        await Tokens.create({ campaignId: world.id, sceneId, id: "e".repeat(24), live: newToken({ kind: "npc", npcId: units[0]!.npcId!, name: "Goblin 1" }, "e".repeat(24), 1, cell(4, 4), 1) })
        await publishScene(await makeScene("Estrada"))
        await publishScene()
        expect(await goblins()).toEqual([])
        expect((await Tokens.findOne({ id: "e".repeat(24) }).lean())!.draft).toMatchObject({ npcId: units[0]!.npcId })
    })
    it("quem ficou fora do encontro e quem um jogador controla seguem a publicação normal", async () => {
        const { keys } = await stage()
        await edit({ type: "units", keys: [keys[0]!], patch: { out: true } })
        await place()
        await Npcs.updateOne({ _id: (await load()).units[1]!.npcId }, { controllerMemberId: world.a })
        await publishScene()
        expect((await goblins()).map((token) => token.name).sort()).toEqual(["Goblin 1", "Goblin 2"])
    })
    it("levar à cena da mesa põe em jogo só quem nenhum encontro reserva, e pede para o mestre ver isso antes", async () => {
        const { keys } = await stage()
        await edit({ type: "units", keys: [keys[0]!], patch: { out: true } })
        const { members } = (await read(cast(ONE))) as CastDto
        const items = members.map(({ id, revision }) => ({ id, revision }))
        expect(await read(cast(`${ONE}/place`, "POST", { sceneId, items }), 409)).toMatchObject({ code: "SCENE_ON_TABLE" })
        expect(await Tokens.countDocuments({ sceneId })).toBe(0)
        expect(await read(cast(`${ONE}/place`, "POST", { sceneId, items, live: true }))).toMatchObject({ placed: 4, held: 3 })
        expect((await goblins()).map((token) => token.name)).toEqual(["Goblin 1"])
        expect((await Tokens.find({ sceneId, live: null }).lean()).map((row) => row.draft!.name).sort()).toEqual(["Goblin 2", "Goblin 3", "Goblin 4"])
        expect(JSON.stringify(await board())).not.toMatch(/Goblin [234]/)
    })
})

describe("posições que ninguém marcou (F3)", () => {
    it("a parede no meio do mapa pede aceite no início, e grava o lugar conferido", async () => {
        await wallAt(10 * initialGrid.size)
        await wallAt((await load()).scene!.width / 2 + initialGrid.size / 2)
        const { problems } = await load()
        expect(problems.start.some((issue) => issue.kind === "wall")).toBe(true)
        expect(await start({}, 409)).toMatchObject({ code: "PLACEMENT" })
        expect(await live()).toEqual([])
        await start({ accept: true })
        expect((await load()).issues.filter((issue) => issue.kind === "wall").map((issue) => issue.key).sort()).toEqual(problems.start.filter((issue) => issue.kind === "wall").map((issue) => issue.key).sort())
    })
    it("a entrada do reforço ocupada pede aceite, mesmo por quem ficou fora do encontro", async () => {
        const { keys, wave } = await stage()
        const entry = randomUUID()
        await edit({ type: "area", area: { id: entry, kind: "entry", name: "", note: "", at: { x: 15 * initialGrid.size, y: 15 * initialGrid.size }, width: initialGrid.size, height: initialGrid.size } })
        await edit({ type: "wave", wave: { id: wave, name: "Guardas", trigger: "", round: null, entryId: entry } })
        await edit({ type: "positions", items: [{ key: keys[3]!, position: null }] })
        await start()
        expect((await load()).problems.waves[wave]).toEqual([])
        const lia = (await live()).find((token) => token.kind === "character" && token.characterId === ana)!
        await Tokens.updateOne({ id: lia.id }, { $set: { "live.position": cell(15, 15) } })
        await edit({ type: "party", characterId: ana, out: true })
        expect((await load()).problems.waves[wave]).toEqual([{ kind: "overlap", key: keys[3], name: "Goblin 4", other: "Lia" }])
        expect(await callWave(wave, {}, 409)).toMatchObject({ code: "PLACEMENT" })
        expect(await goblins()).toHaveLength(3)
        await callWave(wave, { accept: true })
        expect((await goblins()).at(-1)!.position).toEqual(cell(15, 15))
    })
})

describe("o tamanho de verdade do token de personagem (F3)", () => {
    const size = { width: 3, height: 3 }
    it("a chegada automática sobre um token redimensionado pede aceite", async () => {
        const { keys, wave } = await stage()
        const entry = randomUUID()
        await edit({ type: "area", area: { id: entry, kind: "entry", name: "", note: "", at: { x: 15 * initialGrid.size, y: 15 * initialGrid.size }, width: initialGrid.size, height: initialGrid.size } })
        await edit({ type: "wave", wave: { id: wave, name: "Guardas", trigger: "", round: null, entryId: entry } })
        await edit({ type: "positions", items: [{ key: keys[3]!, position: null }] })
        await start()
        const lia = (await live()).find((token) => token.kind === "character" && token.characterId === ana)!
        await Tokens.updateOne({ id: lia.id }, { $set: { "live.position": cell(14, 15) } })
        expect((await load()).problems.waves[wave]).toEqual([])
        await Tokens.updateOne({ id: lia.id }, { $set: { "live.size": size } })
        const now = await load()
        expect(now.heroes.find((row) => row.characterId === ana)!.size).toBe(3)
        expect(now.problems.waves[wave]).toEqual([{ kind: "overlap", key: keys[3], name: "Goblin 4", other: "Lia" }])
        expect(await callWave(wave, {}, 409)).toMatchObject({ code: "PLACEMENT" })
        await callWave(wave, { accept: true })
    })
    it("o personagem que só está na preparação entra com o tamanho que tem lá", async () => {
        await stage()
        await edit({ type: "positions", items: [{ key: ana, position: cell(9, 10) }] })
        expect((await load()).problems.start).toEqual([])
        const draft = { ...newToken({ kind: "character", characterId: ana, name: "Lia" }, "d".repeat(24), 1, cell(1, 1), 1), size }
        await Tokens.create({ campaignId: world.id, sceneId, id: draft.id, live: null, base: null, draft })
        expect((await load()).problems.start.some((issue) => issue.kind === "overlap")).toBe(true)
        expect(await start({}, 409)).toMatchObject({ code: "PLACEMENT" })
        await start({ accept: true })
        expect((await live()).find((token) => token.id === draft.id)).toMatchObject({ size, position: cell(9, 10) })
    })
})

describe("o combate de outro encontro (F4)", () => {
    it("quem entrou na luta de outro se resolve sem acabar com ela, e quem a abriu espera os outros", async () => {
        const { use } = await another()
        use("first")
        await start()
        await Combats.updateOne({ campaignId: world.id }, { $set: { "fight.status": "running", "fight.round": 3 } })
        const first = (await fight())!
        await Combats.updateOne({ campaignId: world.id }, { $set: { "fight.active": first.slots[1]!.key } })
        expect((await load()).combat).toMatchObject({ mine: true, ends: true })
        use("second")
        // Longe do meio do mapa, onde o primeiro encontro já está.
        await edit({ type: "positions", items: (await load()).units.map((unit, i) => ({ key: unit.key, position: cell(2 + i, 2) })) })
        await start({ join: true })
        expect((await load()).combat).toMatchObject({ mine: true, ends: false })
        // Repetir o início não transforma a entrada em posse.
        await start({ join: true })
        const before = await fight()
        expect(await settle("surrender", true, 409)).toMatchObject({ code: "COMBAT_CHANGED" })
        expect((await settle("surrender", false)).outcome).toMatchObject({ kind: "surrender" })
        expect(await fight()).toEqual(before)
        expect(await fight()).toMatchObject({ encounter: first.encounter, status: "running", round: 3, active: first.slots[1]!.key })
        // Com o segundo ainda em jogo, o primeiro também não encerra a luta dele.
        await settle(null, false)
        use("first")
        expect((await load()).combat).toMatchObject({ mine: true, ends: false })
        use("second")
        await settle("retreat", false)
        use("first")
        expect((await settle("defeated", true)).combat).toMatchObject({ status: "ended" })
    })
})

describe("a confirmação vale para o que a janela mostrou (F5)", () => {
    const combat = (encounter: string) => ({ revision: 4, encounter, status: "running" as const, round: 2, active: `npc:${"f".repeat(24)}`, manual: false, slots: [{ key: `npc:${"f".repeat(24)}`, total: 30, join: 1 }] })
    it("não entra em outro combate que começou depois", async () => {
        await stage()
        await Combats.create({ campaignId: world.id, updatedBy: U.gm, fight: combat("luta A") })
        const { revision, stamps } = await load()
        await Combats.updateOne({ campaignId: world.id }, { $set: { fight: combat("luta B") } })
        expect(await start({ join: true, seen: stamps.start }, 409, revision)).toMatchObject({ code: "CONFIRMATION_CHANGED" })
        expect(await live()).toEqual([])
        expect(await fight()).toEqual(combat("luta B"))
        await start({ join: true })
        expect((await fight())!.encounter).toBe("luta B")
    })
    it("o aceite de uma colisão não serve depois que o mapa muda; a rodada que anda não atrapalha", async () => {
        const { keys, wave } = await stage()
        await wallAt(cell(10, 0).x)
        const old = await load()
        await wallAt(cell(11, 0).x, "2")
        expect(await start({ accept: true, seen: old.stamps.start }, 409, old.revision)).toMatchObject({ code: "CONFIRMATION_CHANGED" })
        // As mesmas criaturas, mas a cena saiu da mesa e voltou.
        const now = await load()
        await publishScene(await makeScene("Estrada"))
        await publishScene()
        expect(await start({ accept: true, seen: now.stamps.start }, 409, now.revision)).toMatchObject({ code: "CONFIRMATION_CHANGED" })
        await start({ accept: true })
        const asked = await load()
        await Combats.updateOne({ campaignId: world.id }, { $set: { "fight.status": "running", "fight.round": 5 } })
        expect((await load()).stamps.waves[wave]).toBe(asked.stamps.waves[wave])
        const lia = (await live()).find((token) => token.kind === "character")!
        await Tokens.updateOne({ id: lia.id }, { $set: { "live.position": cell(13, 10) } })
        expect(await callWave(wave, { accept: true, seen: asked.stamps.waves[wave] }, 409)).toMatchObject({ code: "CONFIRMATION_CHANGED" })
        expect(await goblins()).toHaveLength(3)
        expect(keys).toHaveLength(4)
    })
})

describe("o aceite vale para quem ocupa a casa (F5)", () => {
    const guard = (id: string, x: number, y: number) => ({ ...newToken({ kind: "npc", npcId: id, name: "Guarda" }, id, 1, cell(x, y), 1) })
    const [one, two] = ["a1".repeat(12), "b2".repeat(12)] as [string, string]
    const move = (id: string, x: number, y: number) => Tokens.updateOne({ id }, { $set: { "live.position": cell(x, y) } })
    it("outro token de mesmo nome na mesma casa, ou o mesmo em outro ponto dela, pede nova conferência", async () => {
        const { wave } = await stage()
        await start()
        await Tokens.create([guard(one, 13, 10), guard(two, 18, 18)].map((token) => ({ campaignId: world.id, sceneId, id: token.id, live: token })))
        const seen = await load()
        expect(seen.problems.waves[wave]).toMatchObject([{ kind: "overlap", other: "Guarda" }])
        // Um token longe dali não invalida o que o mestre aceitou.
        await move(two, 17, 18)
        expect((await load()).stamps.waves[wave]).toBe(seen.stamps.waves[wave])

        await move(one, 18, 18)
        await move(two, 13, 10)
        const now = await load()
        expect(now.problems.waves[wave]).toEqual(seen.problems.waves[wave])
        expect(now.revision).toBe(seen.revision)
        expect(await callWave(wave, { accept: true, seen: seen.stamps.waves[wave] }, 409)).toMatchObject({ code: "CONFIRMATION_CHANGED" })
        await Tokens.updateOne({ id: two }, { $set: { "live.size": { width: 2, height: 2 } } })
        expect(await callWave(wave, { accept: true, seen: now.stamps.waves[wave] }, 409)).toMatchObject({ code: "CONFIRMATION_CHANGED" })
        expect((await goblins()).some((token) => token.name === "Goblin 4")).toBe(false)
        await callWave(wave, { accept: true })
    })
})

describe("reforço com ficha faltando (F8)", () => {
    it("não entra pela metade: espera a ficha, e então entram todos", async () => {
        const { keys, wave } = await stage()
        await edit({ type: "units", keys: [keys[2]!], patch: { waveId: wave } })
        await start()
        const { npcId } = (await load()).units[3]!
        await castMembers().updateOne({ campaignId: world.id }, { $set: { "slots.3.npcId": null, "slots.3.state": "gone" } })
        expect(await callWave(wave, {}, 409)).toMatchObject({ code: "SHEETS_MISSING" })
        expect((await load()).waves[0]!.appliedAt).toBeNull()
        expect(await goblins()).toHaveLength(2)
        await castMembers().updateOne({ campaignId: world.id }, { $set: { "slots.3.npcId": npcId, "slots.3.state": "ready" } })
        expect((await callWave(wave)).result).toMatchObject({ created: 2 })
        expect((await load()).waves[0]!.appliedAt).not.toBeNull()
    })
})

describe("a versão em jogo no Escudo (F9)", () => {
    it("remover o trecho do roteiro não tira do mestre o encontro iniciado", async () => {
        const { keys, wave } = await stage()
        const { play: opened } = (await read(play("", "POST", { sessionId: ONE }), 201)) as { play: { id: string } }
        await start()
        const row = ((await read(script(ONE))) as SessionPrepDto).blocks.find((entry) => entry.id === block)!
        await read(script(`${ONE}/blocks/${block}`, "POST", { type: "remove" }, { rev: row.revision }))
        await read(api(`${ONE}/${block}`), 404)

        const shield = (action = "", body?: unknown, rev?: number, status = 200) => read(api(`${ONE}/${block}${action && `/${action}`}?play=${opened.id}`, body ? "POST" : "GET", body, { rev }), status)
        const seen = (await shield()) as EncounterDto
        expect(seen).toMatchObject({ script: { title: "Emboscada" }, place: { title: "Portão" }, combat: { mine: true } })
        expect(seen.units.map((unit) => [unit.key, unit.listed])).toEqual(keys.map((key) => [key, true]))
        // O reforço continua reservado enquanto a partida usa a versão antiga.
        await Tokens.create({ campaignId: world.id, sceneId, id: "d".repeat(24), live: null, base: null, draft: newToken({ kind: "npc", npcId: seen.units[3]!.npcId!, name: "Goblin 4" }, "d".repeat(24), 1, cell(1, 1), 1) })
        await publishScene()
        expect(await goblins()).toHaveLength(3)
        const called = (await shield("wave", { operation: randomUUID(), seen: ((await shield()) as EncounterDto).stamps.waves[wave], waveId: wave, accept: false }, seen.revision)) as EncounterRunDto
        expect(called.result).toMatchObject({ published: 1, combatants: 6 })
        const shown = (await shield("reveal", { operation: randomUUID(), keys: [keys[2]] }, called.encounter.revision)) as EncounterRunDto
        expect((await goblins()).find((token) => token.name === "Goblin 3")!.hidden).toBe(false)
        expect(await shield("outcome", { outcome: { kind: "defeated", note: "" }, endCombat: true }, shown.encounter.revision)).toMatchObject({ outcome: { kind: "defeated" }, combat: { status: "ended" } })
        await read(api(`${ONE}/${block}?play=${randomUUID()}`), 404)
        await read(api(`${ONE}/${block}?play=${opened.id}`, "GET", undefined, { as: U.A }), 403)
    })
    describe("com um NPC recorrente, de ficha vinculada", () => {
        const row = async () => ((await read(script(ONE))) as SessionPrepDto).blocks.find((entry) => entry.id === block)!
        /** Emboscada só do Varn, que já existe no mundo, iniciada e oculta na mesa. */
        async function ambush() {
            const npc = await addNpc("Varn"), entry = await addEntry({ title: "Varn" })
            await read(link("npc", npc.id, { id: entry.id, revision: entry.revision }), 201)
            block = randomUUID()
            const participants = [{ id: randomUUID(), name: "Varn", ref: { type: "entry" as const, id: entry.id }, count: 1, role: "" }]
            await read(script(`${ONE}/blocks`, "POST", { id: block, sceneId: P("Portão"), index: null, content: { ...emptyBlock("encounter", "Traição"), type: "combat", participants } }))
            const { members } = (await read(cast(ONE))) as CastDto
            expect(members.find((member) => member.name === "Varn")!.sheet.choice).toEqual({ kind: "linked", npcId: npc.id })
            await edit({ type: "scene", sceneId })
            const { play: opened } = (await read(play("", "POST", { sessionId: ONE }), 201)) as { play: { id: string } }
            await start()
            const shield = (action = "", body?: unknown, rev?: number) => read(api(`${ONE}/${block}${action && `/${action}`}?play=${opened.id}`, body ? "POST" : "GET", body, { rev })) as Promise<EncounterDto>
            return { npc, opened, shield, key: (await load()).units[0]!.key }
        }
        const varn = async () => (await goblins()).find((token) => token.name === "Varn")!
        it("remover o trecho em outra janela não o tira de quem o mestre pode revelar", async () => {
            const { npc, opened, shield, key } = await ambush()
            expect((await varn()).hidden).toBe(true)
            await read(script(`${ONE}/blocks/${block}`, "POST", { type: "remove" }, { rev: (await row()).revision }))
            for (let i = 0; i < 2; i++) await read(cast(ONE))
            const seen = await shield()
            expect(seen.units).toMatchObject([{ key, name: "Varn", npcId: npc.id, listed: true, veiled: true }])
            await shield("reveal", { operation: randomUUID(), keys: [key] }, seen.revision)
            expect((await varn()).hidden).toBe(false)

            // Encerrada a partida, a linha que ninguém mais cita sai do Elenco, e a ficha fica.
            await read(play(`${opened.id}/end`, "POST", {}))
            expect(((await read(cast(ONE))) as CastDto).members.some((member) => member.name === "Varn")).toBe(false)
            expect(await Npcs.findById(npc.id).lean()).toMatchObject({ active: true })
        })
        it("a linha que passa a citar outra pessoa não troca quem está em jogo", async () => {
            const { npc, shield, key } = await ambush()
            const other = await addNpc("Mira"), entry = await addEntry({ title: "Mira" })
            await read(link("npc", other.id, { id: entry.id, revision: entry.revision }), 201)
            const now = await row(), content = now.content as Extract<typeof now.content, { kind: "encounter" }>
            await read(script(`${ONE}/blocks/${block}`, "POST", { type: "edit", content: { ...content, participants: [{ ...content.participants[0]!, name: "Mira", ref: { type: "entry", id: entry.id } }] } }, { rev: now.revision }))
            for (let i = 0; i < 2; i++) await read(cast(ONE))
            expect((await load()).units.filter((unit) => unit.listed)).toMatchObject([{ name: "Mira", npcId: other.id }])
            expect((await shield()).units).toMatchObject([{ key, name: "Varn", npcId: npc.id, veiled: true }])
        })
        it("o trecho que volta ao roteiro reencontra a mesma linha", async () => {
            const { key } = await ambush()
            const now = await row(), content = now.content as Extract<typeof now.content, { kind: "encounter" }>
            await read(script(`${ONE}/blocks/${block}`, "POST", { type: "edit", content: { ...content, participants: [] } }, { rev: now.revision }))
            await read(cast(ONE))
            await read(script(`${ONE}/blocks/${block}`, "POST", { type: "edit", content }, { rev: (await row()).revision }))
            expect((await load()).units).toMatchObject([{ key, name: "Varn", listed: true }])
            expect(await castMembers().countDocuments({ campaignId: world.id, name: "Varn" })).toBe(1)
        })
    })
})

describe("duração e saídas (DND-177)", () => {
    const exit = (over: object = {}) => ({ id: randomUUID(), kind: "retreat" as const, title: "Fogem pela fenda", condition: "", how: "", consequences: "", minutes: null, waveId: null, ...over })
    const suggestions = (...titles: string[]) => (writer.answer = () => ({ alternatives: titles.map((title) => ({ kind: "surrender", title, condition: "Metade caiu", how: "Largam as armas.", consequences: "", minutes: 10, wave: null })) }))
    const draft = async (operation = randomUUID(), status = 200) => (await send("draft", { operation }, 0, status)) as EncounterDto & { code: string }
    const asked = () => writer.generate.mock.calls.filter(([call]) => call.consumption.origin === "campaign-encounters")
    const running = (round = 1) => Combats.updateOne({ campaignId: world.id }, { $set: { "fight.status": "running", "fight.round": round } })
    /** Segura a resposta da IA até o teste soltar. */
    function held() {
        let release!: () => void
        const gate = new Promise<void>((resolve) => (release = resolve))
        const answer = writer.generate.getMockImplementation()!
        writer.generate.mockImplementationOnce(async (call) => {
            await gate
            return answer(call)
        })
        return release
    }
    /** O que a saída nunca pode mudar por conta própria. */
    const table = async () => ({ fight: await fight(), tokens: await live(), hp: (await Npcs.find({ campaignId: world.id }).select("hpCurrent hpMax").lean()).map((row) => [String(row._id), row.hpCurrent, row.hpMax]) })
    beforeEach(() => void writer.generate.mockClear())

    it("encontro antigo abre sem saídas; preparar e gerar não mexem na luta em andamento", async () => {
        expect(await load()).toMatchObject({ alternatives: [], draft: { generating: false, failure: null }, estimate: null })
        await stage()
        await start()
        await running(2)
        const before = await table()
        suggestions("Rendem-se")
        await edit({ type: "alternative", alternative: exit() })
        await draft()
        await settleDrafts()
        expect((await load()).alternatives).toMatchObject([{ title: "Fogem pela fenda", origin: "master" }, { title: "Rendem-se", origin: "ai", minutes: 10 }])
        expect(await table()).toEqual(before)
    })
    it("com a IA falhando, o motivo aparece e o combate segue inteiro", async () => {
        const { wave } = await stage()
        await edit({ type: "alternative", alternative: exit() })
        writer.lost = true
        await draft()
        await settleDrafts()
        const after = await load()
        expect(after.draft).toMatchObject({ generating: false, failure: expect.stringMatching(/./) })
        expect(JSON.stringify(after.draft)).not.toContain("rede")
        expect(after.alternatives).toHaveLength(1)
        await start()
        expect((await callWave(wave)).result).toMatchObject({ created: 1 })
        await running()
        expect(await settle("retreat", true)).toMatchObject({ outcome: { kind: "retreat" }, combat: { status: "ended" } })
        // Nada foi repetido sozinho.
        expect(asked()).toHaveLength(1)
    })
    it("a resposta que chega durante a luta não recusa o reforço que o mestre está chamando", async () => {
        const { wave } = await stage()
        await start()
        suggestions("Rendem-se")
        const release = held()
        expect((await draft()).draft.generating).toBe(true)
        const { revision } = await load()
        release()
        await settleDrafts()
        const ready = await load()
        expect(ready).toMatchObject({ revision, alternatives: [{ title: "Rendem-se" }], draft: { generating: false } })
        await send("wave", { operation: randomUUID(), seen: ready.stamps.waves[wave], waveId: wave, accept: false }, revision)
        expect((await load()).alternatives).toHaveLength(1)
    })
    it("gerar de novo preserva o que o mestre escreveu ou ajustou, inclusive enquanto a IA respondia", async () => {
        suggestions("Uma", "Duas")
        await draft()
        await settleDrafts()
        const [one] = (await load()).alternatives
        await edit({ type: "alternative-edit", id: one!.id, patch: { how: "Do meu jeito" } })
        suggestions("Três")
        const release = held()
        await draft()
        await edit({ type: "alternative", alternative: exit({ title: "Minha" }) })
        release()
        await settleDrafts()
        expect((await load()).alternatives.map((row) => [row.title, row.origin, row.how])).toEqual([["Uma", "ai", "Do meu jeito"], ["Minha", "master", ""], ["Três", "ai", "Largam as armas."]])
    })
    it("um pedido repetido ou dado em duas janelas paga uma chamada só, sem mandar o nome de ninguém do grupo", async () => {
        suggestions("Rendem-se")
        const release = held()
        const operation = randomUUID()
        await draft(operation)
        await draft(operation)
        expect(await draft(randomUUID(), 409)).toMatchObject({ code: "DRAFT_RUNNING" })
        release()
        await settleDrafts()
        await draft(operation)
        await settleDrafts()
        expect(asked()).toHaveLength(1)
        const [{ prompt, consumption }] = asked()[0]!
        expect(prompt).toMatch(/Personagens: 2, de nível 1, 1/)
        expect(prompt).not.toMatch(/Lia|Bruna/)
        expect(consumption.subject).toBe(world.id)
    })
    it("parar não grava nada, e a geração de um processo que caiu vira falha", async () => {
        suggestions("Rendem-se")
        const release = held()
        const operation = randomUUID()
        await draft(operation)
        await send("draft-stop", { operation: randomUUID() }, 0)
        expect((await load()).draft.generating).toBe(true)
        expect((await send("draft-stop", { operation }, 0) as EncounterDto).draft).toEqual({ generating: false, operation: null, failure: null })
        release()
        await settleDrafts()
        expect((await load()).alternatives).toEqual([])
        await encounterRuns().updateOne({ _id: block }, { $set: { job: { operation: randomUUID(), until: Date.now() - 1 } } })
        expect(await expireDrafts()).toBe(1)
        expect((await load()).draft).toMatchObject({ generating: false, failure: expect.stringMatching(/./) })
    })
    it("quem perde a campanha no meio não recebe a gravação", async () => {
        suggestions("Rendem-se")
        const release = held()
        await draft()
        await CampaignModel.updateOne({ _id: world.id }, { status: "archived" })
        release()
        await settleDrafts()
        expect((await encounters().findOne({ _id: block }))?.alternatives ?? []).toEqual([])
        expect((await encounterRuns().findOne({ _id: block }))).toMatchObject({ job: null, failure: "access" })
    })
    it("usar uma saída registra qual foi, uma vez, e o combate só encerra se o mestre pedir", async () => {
        collect()
        const used = () => outcomes("encounter.alternative")
        await stage()
        const row = exit()
        await edit({ type: "alternative", alternative: row })
        await start()
        await running()
        const { revision } = await load()
        const before = await table()
        const body = { outcome: { kind: "retreat", note: "" }, endCombat: false, operation: randomUUID(), alternativeId: row.id }
        const counted = used().ok ?? 0
        await send("outcome", body, revision)
        await send("outcome", body, revision)
        expect(used().ok).toBe(counted + 1)
        expect(await table()).toEqual(before)
        await edit({ type: "alternative-remove", id: row.id })
        // Apagada depois, a escolha continua legível.
        expect((await load()).outcome).toMatchObject({ kind: "retreat", alternative: { id: row.id, kind: "retreat", title: row.title } })
        await settle(null, false)
        expect(await send("outcome", { ...body, operation: randomUUID() }, (await load()).revision, 409)).toMatchObject({ code: "ALTERNATIVE_MISSING" })
        expect((await load()).outcome).toBeNull()
        expect(JSON.stringify(audit.mock.calls)).not.toContain(row.title)
    })
    it("o reforço opcional entra pela mesma confirmação, e cada saída só serve para o que ela é", async () => {
        const { wave } = await stage()
        const [flee, help] = [exit(), exit({ kind: "reinforcement", title: "Tocam o sino", waveId: wave })]
        for (const alternative of [flee, help]) await edit({ type: "alternative", alternative })
        await start()
        expect(await callWave(wave, { alternativeId: flee.id }, 400)).toMatchObject({ code: "ALTERNATIVE_MISMATCH" })
        expect(await send("outcome", { outcome: { kind: "retreat", note: "" }, endCombat: false, alternativeId: help.id }, (await load()).revision, 400)).toMatchObject({ code: "ALTERNATIVE_MISMATCH" })
        expect(await goblins()).toHaveLength(3)
        await callWave(wave, { alternativeId: help.id })
        expect(await goblins()).toHaveLength(4)
    })
    it("só quem está na iniciativa conta: o mestre recebe os combatentes de agora, e a estimativa guardada também os segue", async () => {
        const { keys } = await stage()
        const { units } = await load()
        const out = `npc:${units.find((unit) => unit.key === keys[0])!.npcId}`
        const whole = estimateDuration({ units, heroes: (await load()).heroes, waves: (await load()).waves, terrain: "neutral", experience: null }).range!
        await start({ benched: [out, `character:${bia}`] })
        await running()
        const { combat, estimate } = await load()
        expect(combat.fighters).toHaveLength(3)
        expect(combat.fighters).toContain(`character:${ana}`)
        expect(combat.fighters).not.toContain(out)
        expect(estimate).not.toEqual(whole)
        await endFight()
        expect((await load()).combat.fighters).toEqual([])
    })
    /** Varn e um goblin; o encapuzado é o próprio Varn: duas linhas do roteiro, uma ficha. */
    async function twice() {
        const npc = await addNpc("Varn"), entry = await addEntry({ title: "Varn" })
        await read(link("npc", npc.id, { id: entry.id, revision: entry.revision }), 201)
        block = randomUUID()
        const participants = [{ id: randomUUID(), name: "Varn", ref: { type: "entry" as const, id: entry.id }, count: 1, role: "" }, { id: randomUUID(), name: "Encapuzado", ref: null, count: 1, role: "" }, { id: randomUUID(), name: "Goblin", ref: null, count: 1, role: "" }]
        await read(script(`${ONE}/blocks`, "POST", { id: block, sceneId: P("Portão"), index: null, content: { ...emptyBlock("encounter", "Traição"), type: "combat", participants } }))
        const hooded = ((await read(cast(ONE))) as CastDto).members.find((member) => member.name === "Encapuzado")!
        await read(cast(`${ONE}/${hooded.id}/update`, "POST", { sheet: { kind: "linked", npcId: npc.id } }, { rev: hooded.revision }))
        await prepareCast()
        await edit({ type: "scene", sceneId })
        const { units } = await load()
        const [first, second] = units.flatMap((unit) => (unit.npcId === npc.id ? [unit.key] : [])) as [string, string]
        return { npc, first, second, goblin: units.find((unit) => unit.npcId !== npc.id)! }
    }
    /** O que o Escudo calcula com o que o servidor manda. */
    const left = async () => {
        const { units, heroes, waves, terrain, experience, combat } = await load()
        return remainingDuration({ units, heroes, waves, terrain, experience }, { measured: null, fighters: combat.fighters, lines: combat.lines })
    }
    it("chamar o reforço e depois tirar do plano a linha inicial não troca o lado de quem segue na iniciativa", async () => {
        const { npc, first, second, goblin } = await twice()
        const wave = randomUUID()
        await edit({ type: "wave", wave: { id: wave, name: "Aliados", trigger: "", round: null, entryId: null } })
        await edit({ type: "units", keys: [second, goblin.key], patch: { waveId: wave, side: "ally" } })
        await start()
        await running()
        const line = { npcId: npc.id, key: first, side: "enemy" }
        expect((await load()).combat.lines).toEqual([line])
        await callWave(wave)
        const called = await left()
        expect(called).toMatchObject({ over: false, missing: null })
        const order = await fight()
        await edit({ type: "units", keys: [first], patch: { out: true } })
        const dto = await load()
        expect(dto.combat.fighters).toContain(`npc:${npc.id}`)
        expect(dto.combat.lines).toEqual([line, { npcId: goblin.npcId, key: goblin.key, side: "ally" }])
        expect(await left()).toEqual(called)
        expect(await fight()).toEqual(order)
    })
    it("a ficha que ficou fora da iniciativa e o mestre põe na ordem à mão vale pela linha do plano daquela hora", async () => {
        const { npc, first, second, goblin } = await twice()
        await edit({ type: "units", keys: [first], patch: { side: "ally" } })
        await edit({ type: "units", keys: [goblin.key], patch: { out: true } })
        await start({ benched: [`npc:${npc.id}`] })
        await running()
        expect((await load()).combat).toMatchObject({ fighters: [`character:${ana}`, `character:${bia}`], lines: [] })
        await edit({ type: "units", keys: [first], patch: { out: true } })
        await command({ action: "add", key: `npc:${npc.id}` })
        const { combat, units } = await load()
        expect(combat.fighters).toContain(`npc:${npc.id}`)
        expect(units.find((unit) => unit.key === second)).toMatchObject({ side: "enemy", out: false })
        const now = await left()
        expect(now).toMatchObject({ over: false, missing: null })
        expect(now.range).not.toBeNull()
    })
    /** Pela janela de Combate, sem passar pelo encontro. */
    async function command(cmd: Command) {
        const { table, accessVersion } = (await CampaignModel.findById(world.id).lean())!
        await commitCombat({ id: world.id, sceneId, version: table!.version, accessVersion }, { id: U.gm, realUserId: U.gm }, { operation: randomUUID(), revision: (await fight())!.revision, cmd })
    }
    const endFight = () => command({ action: "end" })
    it.each(["pelo desfecho", "pela janela de Combate"])("compara o previsto com o real quando o combate termina de fato %s, sem as pausas e uma vez por luta", async (path) => {
        collect()
        const sum = () => published("dndicas_campaign_encounter_difference_minutes_sum")
        const count = () => published("dndicas_campaign_encounter_difference_minutes_count")
        await stage()
        await start()
        await running()
        // Moderada, com dois personagens e três criaturas: o meio da faixa é 30 min.
        expect((await load()).estimate).toEqual({ min: 15, max: 45 })
        const now = Date.now(), ago = (minutes: number) => now - minutes * 60_000
        await encounters().updateOne({ _id: block }, { $set: { "started.at": new Date(ago(60)) } })
        await plays().insertOne({ _id: randomUUID(), campaignId: world.id, sessionId: ONE, title: "Noite 1", chapter: "", status: "open", versions: [], recordings: [], operations: [], revision: 1, startedAt: ago(90), endedAt: null, createdBy: U.gm, current: { sceneId: null, revision: 0 }, scenes: [], clues: [], notes: [], pace: { track: [{ at: ago(90), sceneId: null, paused: false }, { at: ago(55), sceneId: null, paused: true }, { at: ago(15), sceneId: null, paused: false }], clockRevision: 0, settings: null, settingsRevision: 0, dismissed: [] } } as never)
        const before = sum(), counted = count()
        // O desfecho com a luta ainda aberta não diz quanto ela durou, e não gasta a medição.
        await settle("retreat", false)
        expect((await load()).combat.status).toBe("running")
        expect(count()).toBe(counted)
        await settle(null, false)
        if (path === "pelo desfecho") await settle("retreat", true)
        else await endFight()
        // 60 min de relógio, 40 de pausa: 20 jogados, 10 a menos que o previsto.
        expect(count()).toBe(counted + 1)
        expect(sum() - before).toBeCloseTo(10, 0)
        await settle(null, false)
        await settle("retreat", false)
        expect(count()).toBe(counted + 1)
    })
})
