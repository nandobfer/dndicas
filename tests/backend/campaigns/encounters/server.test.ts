import { randomUUID } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import type { CastDto } from "@/features/campaigns/cast/dto"
import { emptyGraph } from "@/features/campaigns/barriers/schema"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import type { EncounterDto, EncounterRunDto } from "@/features/campaigns/encounters/dto"
import type { EncounterCommand } from "@/features/campaigns/encounters/schema"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { CampaignModel } from "@/features/campaigns/models"
import { Barriers } from "@/features/campaigns/models/barriers"
import { castMembers } from "@/features/campaigns/models/cast"
import { CombatFacts } from "@/features/campaigns/models/combat-facts"
import { Combats } from "@/features/campaigns/models/combats"
import { encounters } from "@/features/campaigns/models/encounters"
import { MapAssets, Maps, MapVersions } from "@/features/campaigns/models/maps"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { Characters, Npcs } from "@/features/campaigns/models/preparation"
import { Scenes } from "@/features/campaigns/models/scenes"
import { sessionBlocks, sessionPreps } from "@/features/campaigns/models/session-prep"
import { Tokens } from "@/features/campaigns/models/tokens"
import { castRoute } from "@/features/campaigns/server/cast/route"
import { holdCastWorker } from "@/features/campaigns/server/cast/wake"
import { sweepCast } from "@/features/campaigns/server/cast/worker"
import { snapshot } from "@/features/campaigns/server/combat-dto"
import { encounterRoute } from "@/features/campaigns/server/encounters/route"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import { tokenService } from "@/features/campaigns/server/tokens"
import type { SessionPrepDto } from "@/features/campaigns/session-prep/dto"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { newToken } from "@/features/campaigns/tokens/schema"
import { MonsterModel } from "@/features/monsters/models/monster"
import { resetCast } from "../cast/mocks"
import { add, P, plan } from "../plan/build"
import { resetPreps } from "../session-prep/mocks"
import { caller, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, U } from "../world/mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("../cast/mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../session-prep/mocks")).structurer)
vi.mock("@/features/ai/server/image-generator", async () => (await import("../cast/mocks")).generator)
vi.mock("@/features/ai/server/settings", async () => (await import("../cast/mocks")).settings)
vi.mock("@/features/perfix/server/access", async () => (await import("../cast/mocks")).access)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U), floorUsers: async () => Object.values(U), notifyScenes: vi.fn() }))

setupWorld()
const ONE = P("Noite 1")
const api = caller("encounters", encounterRoute as unknown as Handler)
const cast = caller("cast", castRoute as unknown as Handler)
const script = caller("session-prep", sessionPrepRoute as unknown as Handler)

let block = "", sceneId = "", ana = "", bia = ""
const cell = (x: number, y: number) => ({ x: (x + 0.5) * initialGrid.size, y: (y + 0.5) * initialGrid.size })
const load = () => read(api(`${ONE}/${block}`)) as Promise<EncounterDto>
const send = (action: string, body: unknown, rev: number, status = 200) => read(api(`${ONE}/${block}/${action}`, "POST", body, { rev }), status)
const edit = async (command: EncounterCommand, status = 200) => send("edit", command, (await load()).revision, status) as Promise<EncounterDto>
const start = async (over: object = {}, status = 200, rev?: number) => send("start", { operation: randomUUID(), join: false, accept: false, benched: [], ...over }, rev ?? (await load()).revision, status) as Promise<EncounterRunDto & { code: string }>
const fight = async () => (await Combats.findOne({ campaignId: world.id }).lean())?.fight
const live = async (id = sceneId) => (await Tokens.find({ campaignId: world.id, sceneId: id }).lean()).flatMap((row) => row.live ?? [])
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
    await Promise.all([castMembers().deleteMany({}), encounters().deleteMany({}), sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), CampaignPlans.deleteMany({}), Npcs.deleteMany({}), Characters.deleteMany({}), Tokens.deleteMany({}), Scenes.deleteMany({}), Combats.deleteMany({}), CombatFacts.deleteMany({}), Barriers.deleteMany({}), AuditLog.deleteMany({}), MonsterModel.collection.deleteMany({})])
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

describe("acesso", () => {
    it("é só do mestre dono; simulação e outra campanha não acham nada; a arquivada só consulta", async () => {
        const path = `${ONE}/${block}`
        await read(api(path, "GET", undefined, { as: U.A }), 403)
        await read(api(path, "GET", undefined, { as: U.admin }), 404)
        for (const action of ["edit", "start", "wave", "reveal", "outcome"]) await read(api(`${path}/${action}`, "POST", {}, { as: U.A }), 403)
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
        const { result, encounter } = await start()
        expect(result).toEqual({ created: 5, published: 0, reused: 0, combatants: 5 })
        expect((await goblins()).map((token) => [token.name, token.hidden, token.position])).toEqual([["Goblin 1", false, cell(10, 10)], ["Goblin 2", false, cell(11, 10)], ["Goblin 3", true, cell(12, 10)]])
        const now = (await fight())!
        expect(now.status).toBe("preparing")
        const rolled = now.slots.filter((slot) => slot.key.startsWith("npc:")).map((slot) => slot.total)
        expect(rolled).toHaveLength(3)
        expect(new Set(rolled).size).toBe(1)
        expect(rolled[0]).toBeGreaterThanOrEqual(3)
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
        const call = async (operation: string, status = 200, rev?: number) => send("wave", { operation, waveId: wave, accept: false }, rev ?? (await load()).revision, status)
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
        const settle = async (kind: string | null, endCombat: boolean, status = 200) => send("outcome", { outcome: kind && { kind, note: "Deram o mapa." }, endCombat }, (await load()).revision, status) as Promise<EncounterDto>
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
