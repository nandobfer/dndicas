import { randomUUID } from "node:crypto"
import { beforeEach, describe, expect, it, vi } from "vitest"
import AuditLog from "@/core/database/audit-log"
import { emptyGraph } from "@/features/campaigns/barriers/schema"
import type { DistributionDto, OccurrenceDto, PlacementEstimateDto } from "@/features/campaigns/cast/distribution/dto"
import type { CastDto } from "@/features/campaigns/cast/dto"
import type { EncounterCommand } from "@/features/campaigns/encounters/schema"
import type { EncounterDto } from "@/features/campaigns/encounters/dto"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { CampaignModel } from "@/features/campaigns/models"
import { Barriers } from "@/features/campaigns/models/barriers"
import { castMembers } from "@/features/campaigns/models/cast"
import { distributions, occurrences } from "@/features/campaigns/models/cast-distribution"
import { encounters } from "@/features/campaigns/models/encounters"
import { MapAssets, Maps, MapVersions } from "@/features/campaigns/models/maps"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { plays } from "@/features/campaigns/models/plays"
import { Characters, Npcs } from "@/features/campaigns/models/preparation"
import { Scenes } from "@/features/campaigns/models/scenes"
import { sessionBlocks, sessionPreps } from "@/features/campaigns/models/session-prep"
import { structureStages } from "@/features/campaigns/models/structure"
import { TokenOps, Tokens } from "@/features/campaigns/models/tokens"
import { recoverDistributions } from "@/features/campaigns/server/cast/distribution/recovery"
import { sweepDistributions } from "@/features/campaigns/server/cast/distribution/worker"
import { castRoute } from "@/features/campaigns/server/cast/route"
import { holdCastWorker } from "@/features/campaigns/server/cast/wake"
import { sweepCast } from "@/features/campaigns/server/cast/worker"
import { encounterRoute } from "@/features/campaigns/server/encounters/route"
import { runSceneCommand } from "@/features/campaigns/server/scenes"
import { sessionPrepRoute } from "@/features/campaigns/server/session-prep/route"
import { tokenService } from "@/features/campaigns/server/tokens"
import type { SessionPrepDto } from "@/features/campaigns/session-prep/dto"
import { newToken } from "@/features/campaigns/tokens/schema"
import type { PrepContent } from "@/features/campaigns/session-prep/schema"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { MonsterModel } from "@/features/monsters/models/monster"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { logger } from "@/lib/logger"
import { resetCast, SHEET, writer } from "../cast/mocks"
import { add, P, plan } from "../plan/build"
import { resetPreps } from "../session-prep/mocks"
import { addCharacter, caller, read, setupWorld, world, type Handler } from "../world/fixture"
import { publish, state, U } from "../world/mocks"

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
const ONE = P("Noite 1"), MODEL = "openai/mestre"
const cast = caller("cast", castRoute as unknown as Handler)
const script = caller("session-prep", sessionPrepRoute as unknown as Handler)
const fights = caller("encounters", encounterRoute as unknown as Handler)

const load = () => read(cast(`${ONE}/distribution`)) as Promise<DistributionDto>
const send = (action: string, body: unknown = {}, status = 200) => read(cast(`${ONE}/distribution/${action}`, "POST", body), status) as Promise<DistributionDto & { code: string }>
const of = (dto: DistributionDto, name: string) => dto.occurrences.find((row) => row.name === name)!
const board = (dto: DistributionDto) => Object.fromEntries(dto.occurrences.map((row) => [row.name, row.situation]))
const cell = (x: number, y: number) => ({ x: (x + 0.5) * initialGrid.size, y: (y + 0.5) * initialGrid.size })
const tokens = async (sceneId: string) => (await Tokens.find({ campaignId: world.id, sceneId }).sort({ _id: 1 }).lean()).flatMap((row) => row.draft ?? [])
const names = async (sceneId: string) => (await tokens(sceneId)).map((row) => row.name).sort()

const write = async (place: string, content: PrepContent) => {
    const id = randomUUID()
    await read(script(`${ONE}/blocks`, "POST", { id, sceneId: P(place), index: null, content }))
    return id
}
const person = (name: string) => ({ ...emptyBlock("npc", name), attitude: "Desconfiada.", play: "Fala baixo.", knows: "A porta pede sangue.", hides: "Ela abriu a cripta.", objective: "Levar o grupo à cripta." }) as PrepContent
/** O trecho de Mira muda no roteiro, sem mexer na cena ligada. */
const rewrite = async (play: string) => expect((await sessionBlocks().updateOne({ "content.title": "Mira" }, { $set: { "content.play": play } })).modifiedCount).toBe(1)
const fight = (count = 3) => ({ ...emptyBlock("encounter", "Emboscada"), type: "combat", participants: [{ id: randomUUID(), name: "Goblin", ref: null, count, role: "Cercam o grupo." }] }) as PrepContent
async function prepareCast() {
    const { members } = (await read(cast(ONE))) as CastDto
    await read(cast(`${ONE}/prepare`, "POST", { items: members.map(({ id, revision }) => ({ id, revision })), images: "none" }), 202)
    await vi.waitFor(async () => {
        await castMembers().updateMany({}, { $set: { next: 0 } })
        await sweepCast({ schedule: false })
        expect(await castMembers().countDocuments({ busy: true })).toBe(0)
    })
}
/** Uma passada da fila da distribuição. */
const sweep = async () => {
    await distributions().updateMany({}, { $set: { next: 0 } })
    await sweepDistributions({ schedule: false })
}
async function makeMap(name: string) {
    const entry = { campaignId: world.id, operation: randomUUID(), createdBy: U.gm }
    const asset = await MapAssets.create({ ...entry, width: 20 * initialGrid.size, height: 20 * initialGrid.size, state: "ready", storageKey: "mapa", mimeType: "image/png" })
    const map = await Maps.create({ ...entry, status: "active", name })
    const version = await MapVersions.create({ ...entry, mapId: String(map._id), version: 1, assetId: String(asset._id), grid: initialGrid, calibrated: true })
    return { mapId: String(map._id), mapVersionId: String(version._id) }
}
async function makeScene(name: string) {
    return String((await Scenes.create({ campaignId: world.id, createdBy: U.gm, name, ...(await makeMap(name)), grid: initialGrid, revision: 1 }))._id)
}
/** Liga pela rota do roteiro, como a tela faz. */
const linkScene = async (place: string, id: string | null) => {
    const { planRevision } = (await read(script(ONE))) as SessionPrepDto
    await read(script(`${ONE}/scenes/${P(place)}/resource`, "POST", { kind: "scene", id }, { rev: planRevision }))
}
async function open(sceneId: string) {
    const { name, mapId, mapVersionId, grid, revision } = (await Scenes.findById(sceneId).lean())!
    const version = ((await CampaignModel.findById(world.id).lean())!.table?.version ?? 0) + 1
    await CampaignModel.updateOne({ _id: world.id }, { $set: { table: { version, activeScene: { sceneId, sceneRevision: revision, imageRevision: 1, name, mapId, mapVersionId, grid } } } })
}
const activate = async (sceneId: string) => {
    const { revision } = (await Scenes.findById(sceneId).lean())!
    const version = (await CampaignModel.findById(world.id).lean())!.table?.version ?? 0
    await runSceneCommand({ campaignId: world.id, actor: U.gm, action: "activate", target: sceneId, revision, expected: String(version), operation: randomUUID() })
}
/** Um personagem do jogador, na mesa publicada: sem ele, o jogador não enxerga nada e "não ver" não provaria nada. */
async function watch(id: string) {
    const { _id: characterId } = await addCharacter("Ezmerelda")
    await Characters.updateOne({ _id: characterId }, { $set: { memberId: world.a } })
    const token = newToken({ kind: "character", characterId, name: "Ezmerelda" }, "e".repeat(24), 1, cell(13, 10), 1)
    await Tokens.create({ campaignId: world.id, sceneId: id, id: token.id, live: token })
}
const asPlayer = async () => JSON.stringify(await (await tokenService(false, { id: world.id, path: [] }, { method: "GET", headers: new Headers(), url: "https://local.invalid", json: async () => null }, { id: U.A })).json())

/** A IA responde lendo os códigos do próprio pedido. */
type Answer = { presence: string; cell?: [number, number] | null; hidden?: boolean; reason?: string; sure?: boolean }
const placing = (byName: Record<string, Answer>) => {
    writer.answer = (prompt) =>
        prompt.includes("<participantes>")
            ? { people: [...prompt.matchAll(/^(P\d+) \| ([^|]+) \|/gm)].flatMap(([, code, name]) => (byName[name!.trim()] ? [{ code, cell: null, hidden: false, reason: "O texto diz.", sure: true, ...byName[name!.trim()] }] : [])) }
            : { sheet: SHEET, origins: [] }
}
const placements = () => writer.generate.mock.calls.filter(([call]) => call.prompt.includes("<participantes>"))

const quoted = async (ids: string[]) => ((await send("estimate", { scenes: ids })) as unknown as PlacementEstimateDto).scenes.map((row) => ({ id: row.sceneId, quote: row.quote }))
/** Confirma a estimativa, como a janela faz. */
const ask = async (ids: string[]) => send("analyse", { scenes: await quoted(ids), model: MODEL })
const analyse = async () => {
    await ask([sceneId])
    await sweep()
}

let sceneId = ""
beforeEach(async () => {
    resetPreps()
    resetCast()
    holdCastWorker(true)
    await Promise.all([castMembers().deleteMany({}), distributions().deleteMany({}), occurrences().deleteMany({}), encounters().deleteMany({}), sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), structureStages().deleteMany({}), plays().deleteMany({}), CampaignPlans.deleteMany({}), Npcs.deleteMany({}), Tokens.deleteMany({}), TokenOps.deleteMany({}), Scenes.deleteMany({}), Barriers.deleteMany({}), AuditLog.deleteMany({}), AiConsumption.deleteMany({}), MonsterModel.collection.deleteMany({})])
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Noite 1", "session", "A cripta"), add("Portão", "scene", "Noite 1"), add("Fosso", "scene", "Noite 1")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
    await MonsterModel.collection.insertOne({ name: "Goblin", originalName: "Goblin", status: "active", source: "Manual", description: "Pequeno e verde.", type: "humanoid", size: "S", alignment: "NE", armorClass: "15", hitPointsFormula: "2d6", speed: "9 m", challengeRating: "1/4", attributes: { strength: 8, dexterity: 14, constitution: 10, intelligence: 10, wisdom: 8, charisma: 8 } } as never)
    sceneId = await makeScene("Portão da cripta")
})

describe("acesso", () => {
    it("é só do mestre dono; a arquivada só consulta", async () => {
        await write("Portão", person("Mira"))
        const path = `${ONE}/distribution`
        await read(cast(path, "GET", undefined, { as: U.A }), 403)
        await read(cast(path, "GET", undefined, { as: U.admin }), 404)
        for (const action of ["run", "edit", "estimate", "analyse", "auto", "stop"]) await read(cast(`${path}/${action}`, "POST", {}, { as: U.A }), 403)
        state.realUserId = U.admin
        await read(cast(path), 404)
        state.realUserId = undefined
        await read(cast(path, "GET", undefined, { campaign: world.other }), 404)
        await CampaignModel.updateOne({ _id: world.id }, { status: "archived" })
        expect(await load()).toMatchObject({ canEdit: false, occurrences: [{ name: "Mira" }] })
        await send("run", { sceneId: null }, 409)
    })
})

describe("sem IA", () => {
    it("chega ao mesmo resultado com o mapa antes ou depois das fichas, sem duplicar nem mexer nas fichas", async () => {
        await write("Portão", person("Mira"))
        await write("Portão", fight())
        await prepareCast()
        await sweep()
        expect(board(await load())).toEqual({ Mira: "waiting-map", "Goblin 1": "waiting-map", "Goblin 2": "waiting-map", "Goblin 3": "waiting-map" })
        const hurt = of(await load(), "Goblin 2").npcId!
        await Npcs.updateOne({ _id: hurt }, { hpCurrent: 2 })
        await linkScene("Portão", sceneId)
        await sweep()
        const dto = await load()
        expect(board(dto)).toEqual({ Mira: "placed", "Goblin 1": "placed", "Goblin 2": "placed", "Goblin 3": "placed" })
        const placed = await tokens(sceneId)
        expect(new Set(placed.map((row) => `${row.position.x},${row.position.y}`)).size).toBe(4)
        expect(placed.every((row) => row.hidden)).toBe(true)
        expect(await Npcs.findById(hurt).lean()).toMatchObject({ hpCurrent: 2 })

        // Repetir não cria nem move ninguém, e nada foi pago.
        const before = JSON.stringify(placed)
        await send("run", { sceneId: null })
        await sweep()
        expect(JSON.stringify(await tokens(sceneId))).toBe(before)
        expect(placements()).toHaveLength(0)

        // A outra ordem: a cena seguinte já tem mapa quando a ficha chega.
        const second = await makeScene("Fosso")
        await linkScene("Fosso", second)
        await write("Fosso", person("Tobias"))
        await prepareCast()
        await sweep()
        expect(await names(second)).toEqual(["Tobias"])
        expect(await names(sceneId)).toEqual(["Goblin 1", "Goblin 2", "Goblin 3", "Mira"])
    })

    it("resolve só o que faltava e diz o que cada um espera", async () => {
        await linkScene("Portão", sceneId)
        await write("Portão", person("Mira"))
        await write("Fosso", person("Tobias"))
        await prepareCast()
        await write("Portão", person("Ismark"))
        await sweep()
        const dto = await load()
        expect(board(dto)).toEqual({ Mira: "placed", Tobias: "waiting-map", Ismark: "waiting-sheet" })
        expect(of(dto, "Mira")).toMatchObject({ notes: ["script"], token: { hidden: true, live: false } })
        expect(dto.scenes).toMatchObject([{ id: sceneId, name: "Portão da cripta", live: false, blocked: null }])
    })

    it("não toca no que o mestre ajustou, e desfazer a cena conta como tirar", async () => {
        await linkScene("Portão", sceneId)
        await write("Portão", person("Mira"))
        await write("Portão", person("Tobias"))
        await prepareCast()
        await sweep()
        const mira = of(await load(), "Mira")
        await Tokens.updateOne({ id: mira.token!.id }, { $set: { "draft.position": cell(15, 15) } })
        await Tokens.updateOne({ id: of(await load(), "Tobias").token!.id }, { $set: { draft: null } })
        await send("run", { sceneId: null })
        await sweep()
        const dto = await load()
        expect(of(dto, "Mira")).toMatchObject({ situation: "present", notes: ["adjusted"], token: { position: cell(15, 15) } })
        expect(of(dto, "Tobias")).toMatchObject({ situation: "out", reason: "removed", token: null })
        // Pôr de volta é decisão do mestre, e voltar ao automático solta o ajuste.
        await send("edit", { type: "in", key: of(dto, "Tobias").key })
        const back = await send("edit", { type: "auto", key: mira.key })
        expect(board(back)).toEqual({ Mira: "placed", Tobias: "placed" })
        expect(of(back, "Mira").token!.position).not.toEqual(cell(15, 15))
    })

    it("ajusta, oculta e tira pela tela, só no rascunho", async () => {
        await linkScene("Portão", sceneId)
        await write("Portão", person("Mira"))
        await prepareCast()
        await sweep()
        const { key } = of(await load(), "Mira")
        const moved = await send("edit", { type: "move", key, position: cell(4, 6) })
        expect(of(moved, "Mira")).toMatchObject({ situation: "present", token: { position: cell(4, 6) } })
        expect(of(await send("edit", { type: "hide", key, hidden: false }), "Mira").token!.hidden).toBe(false)
        await send("edit", { type: "move", key, position: { x: -500, y: 0 } }, 400)
        const out = await send("edit", { type: "out", key })
        expect(of(out, "Mira")).toMatchObject({ situation: "out", reason: "master", decision: "out", token: null })
        await sweep()
        expect(await tokens(sceneId)).toEqual([])
        expect((await Tokens.find({ sceneId }).lean()).every((row) => !row.live)).toBe(true)
    })

    it("a troca de mapa leva quem ninguém ajustou e deixa o resto", async () => {
        await linkScene("Portão", sceneId)
        await write("Portão", person("Mira"))
        await write("Portão", person("Tobias"))
        await prepareCast()
        await sweep()
        await send("edit", { type: "move", key: of(await load(), "Tobias").key, position: cell(3, 3) })
        const next = await makeScene("Outro mapa")
        await linkScene("Portão", next)
        await sweep()
        expect(await names(sceneId)).toEqual(["Tobias"])
        expect(await names(next)).toEqual(["Mira", "Tobias"])
        const dto = await load()
        expect(new Set(dto.occurrences.map((row) => row.sceneId))).toEqual(new Set([next]))
        // O ajustado aparece como conflito, com os dois mapas à mão, e continua depois de outra distribuição.
        expect(of(dto, "Tobias")).toMatchObject({ situation: "placed", left: [{ sceneId, live: false }], notes: expect.arrayContaining(["left"]) })
        expect(of(dto, "Mira").left).toEqual([])
        expect(dto.scenes.map((row) => row.id).sort()).toEqual([sceneId, next].sort())
        await send("run", { sceneId: null })
        await sweep()
        const again = of(await load(), "Tobias")
        expect(again.left).toEqual([{ sceneId, live: false }])
        // O mestre resolve: tira a cópia do mapa antigo, e só ela.
        const solved = await send("edit", { type: "left", key: again.key, sceneId, keep: false })
        expect(of(solved, "Tobias")).toMatchObject({ left: [], notes: ["script"], token: { live: false } })
        expect(await names(sceneId)).toEqual([])
        expect(await names(next)).toEqual(["Mira", "Tobias"])
        await send("edit", { type: "left", key: again.key, sceneId, keep: true }, 404)
    })

    it("fora de parede, e o mesmo mapa em duas cenas do roteiro ganha um token por ficha", async () => {
        const wall = { a: randomUUID(), b: randomUUID() }
        const x = 10.5 * initialGrid.size
        await Barriers.create({ campaignId: world.id, sceneId, stamp: "1", live: { ...emptyGraph(), enabled: true, vertices: [{ id: wall.a, revision: 1, x, y: 0 }, { id: wall.b, revision: 1, x, y: 20 * initialGrid.size }], walls: [{ id: randomUUID(), revision: 1, a: wall.a, b: wall.b }] } } as never)
        await linkScene("Portão", sceneId)
        await linkScene("Fosso", sceneId)
        await write("Portão", person("Mira"))
        await write("Fosso", person("Mira"))
        await prepareCast()
        await sweep()
        const placed = await tokens(sceneId)
        expect(placed).toHaveLength(1)
        expect(Math.abs(placed[0]!.position.x - x)).toBeGreaterThanOrEqual(initialGrid.size / 2)
        // Tirar de uma cena do roteiro muda só a linha dela; voltar a incluir não solta o ajuste do token que a outra usa.
        const [first, second] = (await load()).occurrences
        await send("edit", { type: "move", key: second!.key, position: cell(3, 3) })
        const out = await send("edit", { type: "out", key: first!.key })
        expect(out.occurrences).toMatchObject([{ situation: "out", reason: "master", decision: "out", token: null }, { situation: "present", token: { id: placed[0]!.id, position: cell(3, 3) } }])
        const back = await send("edit", { type: "in", key: first!.key })
        expect(back.occurrences.map((row) => row.token?.position)).toEqual([cell(3, 3), cell(3, 3)])
    })

    it("respeita o encontro: excluído fica fora, reforço espera oculto e a posição marcada vale", async () => {
        await linkScene("Portão", sceneId)
        const block = await write("Portão", fight())
        await prepareCast()
        const encounter = () => read(fights(`${ONE}/${block}`)) as Promise<EncounterDto>
        const edit = async (command: EncounterCommand) => read(fights(`${ONE}/${block}/edit`, "POST", command, { rev: (await encounter()).revision }))
        const [one, two, three] = (await encounter()).units.map((unit) => unit.key)
        const wave = randomUUID()
        await edit({ type: "positions", items: [{ key: one!, position: cell(5, 5) }] })
        await edit({ type: "units", keys: [two!], patch: { out: true } })
        await edit({ type: "wave", wave: { id: wave, name: "Guardas", trigger: "O alarme toca.", round: 3, entryId: null } })
        await edit({ type: "units", keys: [three!], patch: { waveId: wave } })
        const plan = JSON.stringify(await encounters().findOne({ _id: block }))
        await sweep()
        const dto = await load()
        expect(of(dto, "Goblin 1")).toMatchObject({ situation: "placed", pinned: true, token: { position: cell(5, 5) } })
        expect(of(dto, "Goblin 2")).toMatchObject({ situation: "out", reason: "encounter", token: null })
        expect(of(dto, "Goblin 3")).toMatchObject({ situation: "placed", token: { hidden: true } })
        expect(JSON.stringify(await encounters().findOne({ _id: block }))).toBe(plan)
        await send("edit", { type: "hide", key: of(dto, "Goblin 3").key, hidden: false }, 409)
        await send("edit", { type: "move", key: of(dto, "Goblin 1").key, position: cell(1, 1) }, 409)
    })

    it("com a cena aberta, só grava a pedido, e sempre no rascunho; com partida, nem assim", async () => {
        await linkScene("Portão", sceneId)
        await write("Portão", person("Mira"))
        await open(sceneId)
        await watch(sceneId)
        await prepareCast()
        await sweep()
        expect(of(await load(), "Mira")).toMatchObject({ situation: "review", reason: "open", token: null })
        const asked = await send("run", { sceneId })
        expect(of(asked, "Mira").token).toMatchObject({ hidden: true, live: false })
        expect((await Tokens.findOne({ sceneId, "draft.name": "Mira" }).lean())!.live).toBeNull()
        const seen = await asPlayer()
        expect(seen).toContain("Ezmerelda")
        expect(seen).not.toContain("Mira")
        await plays().insertOne({ _id: randomUUID(), campaignId: world.id, sessionId: ONE, status: "open", versions: [] } as never)
        expect(await send("run", { sceneId }, 409)).toMatchObject({ code: "SCENE_LOCKED" })
    })

    it("duas distribuições ao mesmo tempo não duplicam ninguém", async () => {
        await linkScene("Portão", sceneId)
        await write("Portão", person("Mira"))
        await write("Portão", fight())
        await prepareCast()
        await Promise.all([send("run", { sceneId }), send("run", { sceneId }), sweep()])
        expect(await names(sceneId)).toEqual(["Goblin 1", "Goblin 2", "Goblin 3", "Mira"])
    })

    it("o token que o mestre já tinha levado à cena conta, e a publicação mantém a reserva do encontro", async () => {
        await linkScene("Portão", sceneId)
        await write("Portão", person("Mira"))
        await write("Portão", fight(2))
        await prepareCast()
        await sweep()
        expect(await names(sceneId)).toEqual(["Goblin 1", "Goblin 2", "Mira"])
        await send("edit", { type: "hide", key: of(await load(), "Mira").key, hidden: false })
        await watch(sceneId)
        await activate(sceneId)
        const live = (await Tokens.find({ sceneId }).lean()).flatMap((row) => row.live ?? [])
        expect(live.map((row) => row.name).sort()).toEqual(["Ezmerelda", "Mira"])
        const seen = await asPlayer()
        expect(seen).toContain("Mira")
        expect(seen).not.toContain("Goblin")
        const dto = await load()
        expect(of(dto, "Mira")).toMatchObject({ situation: "present", token: { live: true } })
        await send("edit", { type: "out", key: of(dto, "Mira").key }, 409)
    })
})

describe("com IA", () => {
    const ready = async () => {
        await linkScene("Portão", sceneId)
        for (const name of ["Mira", "Tobias", "Strahd"]) await write("Portão", person(name))
        await prepareCast()
        await sweep()
    }

    it("posiciona quem está, tira quem é só citado e mostra a estimativa antes", async () => {
        await ready()
        placing({ Mira: { presence: "here", cell: [3, 4] }, Tobias: { presence: "away" }, Strahd: { presence: "cited", reason: "Só falam <b>dele</b>." } })
        const estimate = (await send("estimate", { scenes: null })) as unknown as PlacementEstimateDto
        expect(estimate).toMatchObject({ model: MODEL, scenes: [{ sceneId, people: 3, reused: false }] })
        expect(placements()).toHaveLength(0)
        await analyse()
        const dto = await load()
        expect(of(dto, "Mira")).toMatchObject({ situation: "placed", token: { position: cell(2, 3), hidden: false }, proposal: { presence: "here", sure: true } })
        expect(of(dto, "Tobias")).toMatchObject({ situation: "out", reason: "away", token: null })
        expect(of(dto, "Strahd")).toMatchObject({ situation: "out", reason: "cited", proposal: { reason: "Só falam dele." } })
        expect(dto.scenes[0]!.analysis).toMatchObject({ state: "done", stale: false, usd: 0.02 })
        const [request] = placements()[0]!
        expect(request.consumption).toMatchObject({ origin: "campaign-cast-placement" })
        for (const id of [sceneId, world.id, U.gm, of(dto, "Mira").npcId!]) expect(request.prompt).not.toContain(id)

        // O mestre discorda: a escolha dele vale mais, sem nova chamada.
        expect(of(await send("edit", { type: "in", key: of(dto, "Tobias").key }), "Tobias").token).not.toBeNull()
        expect(placements()).toHaveLength(1)
    })

    it("a mesma entrada reaproveita a resposta paga", async () => {
        await ready()
        placing({ Mira: { presence: "here", cell: [3, 4] }, Tobias: { presence: "here", cell: [5, 4] }, Strahd: { presence: "here", cell: [7, 4] } })
        await analyse()
        expect(await send("estimate", { scenes: [sceneId] })).toMatchObject({ scenes: [{ reused: true, usd: 0 }], usd: 0 })
        await analyse()
        expect(placements()).toHaveLength(1)
        expect((await load()).scenes[0]!.analysis).toMatchObject({ state: "done", reused: true })
    })

    it("o roteiro novo invalida a proposta: quem era só citado volta oculto, e o que o mestre decidiu fica", async () => {
        await ready()
        placing({ Mira: { presence: "cited" }, Tobias: { presence: "here", cell: [5, 4] }, Strahd: { presence: "here", cell: [7, 4] } })
        await analyse()
        await send("edit", { type: "out", key: of(await load(), "Strahd").key })
        expect(of(await load(), "Mira")).toMatchObject({ situation: "out", reason: "cited" })
        await rewrite("Está na praça, à vista de todos.")
        await send("run", { sceneId: null })
        await sweep()
        const dto = await load()
        expect(of(dto, "Mira")).toMatchObject({ situation: "placed", proposal: null, notes: ["script"], token: { hidden: true } })
        expect(of(dto, "Tobias")).toMatchObject({ situation: "placed", proposal: null, token: { hidden: true } })
        expect(of(dto, "Strahd")).toMatchObject({ situation: "out", reason: "master" })
        expect(dto.scenes[0]!.analysis).toMatchObject({ state: "done", stale: true })
        expect(placements()).toHaveLength(1)
    })

    it("outra versão do mapa na mesma cena também invalida a proposta", async () => {
        await ready()
        placing({ Mira: { presence: "cited" }, Tobias: { presence: "cited" }, Strahd: { presence: "cited" } })
        await analyse()
        expect(await names(sceneId)).toEqual([])
        await Scenes.updateOne({ _id: sceneId }, { $set: await makeMap("Versão 2") })
        await send("run", { sceneId: null })
        await sweep()
        expect(await names(sceneId)).toEqual(["Mira", "Strahd", "Tobias"])
    })

    it("uma segunda análise move os intactos para as casas novas e não toca no ajustado", async () => {
        await ready()
        placing({ Mira: { presence: "here", cell: [3, 4] }, Tobias: { presence: "here", cell: [5, 4] }, Strahd: { presence: "here", cell: [7, 4] } })
        await analyse()
        await send("edit", { type: "move", key: of(await load(), "Strahd").key, position: cell(15, 15) })
        await rewrite("A entrada agora é pelo sul.")
        placing({ Mira: { presence: "here", cell: [3, 14] }, Tobias: { presence: "here", cell: [5, 14] }, Strahd: { presence: "here", cell: [7, 14] } })
        await analyse()
        const dto = await load()
        expect([of(dto, "Mira").token!.position, of(dto, "Tobias").token!.position, of(dto, "Strahd").token!.position]).toEqual([cell(2, 13), cell(4, 13), cell(15, 15)])
        expect(placements()).toHaveLength(2)
    })

    it("o custo confirmado vale só para o que foi estimado", async () => {
        await ready()
        placing({ Mira: { presence: "here", cell: [3, 4] }, Tobias: { presence: "here", cell: [5, 4] }, Strahd: { presence: "here", cell: [7, 4] } })
        await analyse()
        const free = await quoted([sceneId])
        // Mudou antes de confirmar: recusa na hora.
        await rewrite("Outra aba mudou o texto.")
        expect(await send("analyse", { scenes: free, model: MODEL }, 409)).toMatchObject({ code: "ESTIMATE_CHANGED" })
        // Mudou depois de confirmar e antes do envio: o worker para sem gastar.
        await ask([sceneId])
        await rewrite("Mudou de novo.")
        await sweep()
        expect((await load()).scenes[0]!.analysis).toMatchObject({ state: "failed", failure: expect.stringContaining("Nada foi cobrado") })
        expect(placements()).toHaveLength(1)
        await analyse()
        expect(placements()).toHaveLength(2)
    })

    it("uma porta que muda durante a resposta recusa o resultado, e outra parede não reaproveita a resposta paga", async () => {
        const [a, b, wall, door] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()], x = 10 * initialGrid.size
        const graph = (open: boolean) => ({ ...emptyGraph(), enabled: true, vertices: [{ id: a, revision: 1, x, y: 0 }, { id: b, revision: 1, x, y: 20 * initialGrid.size }], walls: [{ id: wall, revision: 1, a, b }], doors: [{ id: door, wall, start: 0.45, end: 0.55, open, locked: false, secret: false, revision: 1 }] })
        await Barriers.create({ campaignId: world.id, sceneId, stamp: "1", live: graph(true) } as never)
        await ready()
        const before = JSON.stringify(await tokens(sceneId))
        placing({ Mira: { presence: "here", cell: [3, 4] }, Tobias: { presence: "here", cell: [5, 4] }, Strahd: { presence: "here", cell: [7, 4] } })
        const answer = writer.answer
        writer.generate.mockImplementationOnce(async (request) => {
            await request.dispatch?.()
            await Barriers.updateOne({ sceneId }, { $set: { live: graph(false) } })
            return { text: JSON.stringify(answer(request.prompt)) }
        })
        await analyse()
        expect((await load()).scenes[0]!.analysis).toMatchObject({ state: "failed", failure: expect.stringContaining("mudou durante a análise") })
        expect(JSON.stringify(await tokens(sceneId))).toBe(before)
        expect(placements()[0]![0].prompt).toContain("Porta aberta: coluna 11, linha 11")
        expect(placements()[0]![0].prompt).toContain("Parede entre as colunas 10 e 11")
        expect(await send("estimate", { scenes: [sceneId] })).toMatchObject({ scenes: [{ reused: false }] })
        await analyse()
        expect(placements()).toHaveLength(2)
        expect(placements()[1]![0].prompt).toContain("Porta fechada")
    })

    it("a resposta parcial vale para quem veio, e a nova tentativa pede só quem faltou", async () => {
        await ready()
        placing({ Mira: { presence: "here", cell: [3, 4] } })
        await analyse()
        const partial = await load()
        expect(partial.scenes[0]).toMatchObject({ eligible: 2, analysis: { state: "done", stale: false, missing: 2 } })
        expect([of(partial, "Mira").notes, of(partial, "Tobias").notes]).toEqual([[], ["script", "unread"]])
        expect(await send("estimate", { scenes: [sceneId] })).toMatchObject({ scenes: [{ people: 2, reused: false }] })
        // Está na cena, mas sem dizer onde: ainda falta.
        placing({ Tobias: { presence: "here", cell: [5, 4] }, Strahd: { presence: "here", cell: [900, 900] } })
        await analyse()
        expect(placements()[1]![0].prompt).not.toMatch(/^P\d+ \| Mira/m)
        expect((await load()).scenes[0]!.analysis).toMatchObject({ missing: 1 })
        // Uma resposta que não serve para ninguém não fica guardada como paga.
        placing({ Mira: { presence: "cited" } })
        writer.answer = () => ({ people: [{ code: "P9", presence: "cited", sure: true }] })
        await analyse()
        expect((await load()).scenes[0]!.analysis!.state).toBe("failed")
        placing({ Strahd: { presence: "cited" } })
        await analyse()
        const dto = await load()
        expect(dto.scenes[0]!.analysis).toMatchObject({ state: "done", stale: false, missing: 0 })
        expect([of(dto, "Mira").token!.position, of(dto, "Tobias").token!.position, of(dto, "Strahd").reason]).toEqual([cell(2, 3), cell(4, 3), "cited"])
        expect(placements()).toHaveLength(4)
    })

    it("um registro por lote, com quem falta e sem afetar o resultado quando a coleta falha", async () => {
        const info = vi.spyOn(logger, "info")
        const lots = (operation: string) => info.mock.calls.map(([row]) => row as Record<string, unknown>).filter((row) => row.operation === operation)
        await ready()
        await write("Fosso", person("Ireena"))
        await prepareCast()
        info.mockClear()
        await sweep()
        expect(lots("elenco/distribuir")).toEqual([expect.objectContaining({ eligible: 4, resolved: 3, pending: { map: 1 } })])
        const second = await makeScene("Fosso")
        await linkScene("Fosso", second)
        await sweep()
        info.mockClear()
        placing({ Mira: { presence: "here", cell: [3, 4] }, Ireena: { presence: "here", cell: [3, 4] } })
        await ask([sceneId, second])
        await sweep()
        expect(lots("elenco/posicionar")).toEqual([expect.objectContaining({ scenes: 2, eligible: 4, resolved: 2, pending: { unread: 2 }, failures: {}, reused: 0, usd: 0.04, unknownCost: 0 })])
        placing({ Tobias: { presence: "here", cell: [5, 4] }, Strahd: { presence: "here", cell: [7, 4] } })
        await ask([sceneId])
        info.mockImplementation(() => {
            throw new Error("coletor fora do ar")
        })
        await sweep()
        info.mockRestore()
        const dto = await load()
        expect(dto).toMatchObject({ busy: false, failed: false })
        expect(of(dto, "Tobias").token!.position).toEqual(cell(4, 3))
    })

    it("falha ou resposta inútil mantém a distribuição sem IA e não paga de novo sozinha", async () => {
        await ready()
        const before = JSON.stringify(await tokens(sceneId))
        writer.lost = true
        await analyse()
        expect((await load()).scenes[0]!.analysis).toMatchObject({ state: "failed", failure: expect.stringContaining("pode ter sido cobrada") })
        const sent = placements().length
        await sweep()
        await send("run", { sceneId: null })
        await sweep()
        expect(placements()).toHaveLength(sent)
        writer.lost = false
        writer.answer = () => ({ people: [] })
        await analyse()
        expect((await load()).scenes[0]!.analysis!.state).toBe("failed")
        expect(JSON.stringify(await tokens(sceneId))).toBe(before)
    })

    it("recusa o resultado se a cena mudou enquanto a IA pensava", async () => {
        await ready()
        const before = await names(sceneId)
        placing({ Mira: { presence: "cited" }, Tobias: { presence: "cited" }, Strahd: { presence: "cited" } })
        const answer = writer.answer
        const map = await makeMap("Novo")
        writer.generate.mockImplementationOnce(async (request) => {
            await request.dispatch?.()
            await Scenes.updateOne({ _id: sceneId }, { $set: map })
            return { text: JSON.stringify(answer(request.prompt)) }
        })
        await analyse()
        expect((await load()).scenes[0]!.analysis).toMatchObject({ state: "failed", failure: expect.stringContaining("mudou durante a análise") })
        expect(await names(sceneId)).toEqual(before)
    })

    it("o servidor que caiu depois do envio não paga de novo, e o que ficou na fila é retomado", async () => {
        await ready()
        placing({ Mira: { presence: "here", cell: [3, 4] } })
        await ask([sceneId])
        await distributions().updateOne({ _id: ONE }, { $set: { next: 0, claim: "antigo", until: 1, "analyses.0.state": "sent" } })
        expect(await recoverDistributions()).toBe(1)
        await vi.waitFor(async () => expect((await distributions().findOne({ _id: ONE }))!.busy).toBe(false))
        expect((await load()).scenes[0]!.analysis).toMatchObject({ state: "failed", failure: expect.stringContaining("parou depois do envio") })
        expect(placements()).toHaveLength(0)
    })

    it("parar antes do envio não gasta nada; outro modelo pede nova conferência", async () => {
        await ready()
        await send("analyse", { scenes: await quoted([sceneId]), model: "openai/outro" }, 409)
        await ask([sceneId])
        const stopped = await send("stop")
        expect(stopped).toMatchObject({ busy: false, scenes: [{ analysis: { state: "failed", failure: expect.stringContaining("Nada foi cobrado") } }] })
        await sweep()
        expect(placements()).toHaveLength(0)
    })

    it("a autorização do preparo vale uma análise por cena, quando ela fica pronta, e a escolha é lembrada", async () => {
        await write("Portão", person("Mira"))
        placing({ Mira: { presence: "here", cell: [3, 4] } })
        expect((await load()).ai).toMatchObject({ available: true, model: MODEL, wanted: false })
        await send("auto", { model: MODEL })
        await prepareCast()
        await sweep()
        expect(placements()).toHaveLength(0)
        await linkScene("Portão", sceneId)
        await sweep()
        expect(placements()).toHaveLength(1)
        expect(of(await load(), "Mira").token!.position).toEqual(cell(2, 3))
        await write("Portão", person("Tobias"))
        await prepareCast()
        await sweep()
        expect(placements()).toHaveLength(1)
        expect((await load()).ai.wanted).toBe(true)
    })

    it("não revela nem tira quem está no encontro", async () => {
        await linkScene("Portão", sceneId)
        await write("Portão", fight(1))
        await prepareCast()
        await sweep()
        placing({ Goblin: { presence: "cited", hidden: false } })
        await analyse()
        expect(of(await load(), "Goblin")).toMatchObject({ situation: "placed", token: { hidden: true } })
    })

    it("nada disso chega ao jogador, e o registro só leva contagens", async () => {
        const info = vi.spyOn(logger, "info")
        await ready()
        placing({ Mira: { presence: "here", cell: [3, 4], reason: "SEGREDO DA CENA" } })
        await analyse()
        const sent = JSON.stringify(publish.mock.calls)
        expect(sent).not.toMatch(/SEGREDO|Mira|Strahd/)
        for (const [channels, , body] of publish.mock.calls as unknown as [unknown, string, unknown][]) if (JSON.stringify(body ?? "").includes("distribution")) expect(JSON.stringify(channels)).not.toMatch(new RegExp(`${U.A}|${U.B}`))
        const rows = info.mock.calls.map(([row]) => row as Record<string, unknown>).filter((row) => row.module === "campaign-distribution")
        expect(rows.find((row) => row.operation === "elenco/distribuir")).toMatchObject({ eligible: 3, resolved: 3, pending: {}, adjusted: 0, version: expect.any(String), environment: expect.any(String), ms: expect.any(Number) })
        expect(rows.find((row) => row.operation === "elenco/posicionar")).toMatchObject({ scenes: 1, eligible: 3, resolved: 1, pending: { unread: 2 }, failures: {}, reused: 0, usd: 0.02, unknownCost: 0 })
        const text = JSON.stringify(rows)
        expect(text).not.toMatch(/SEGREDO|Mira|Portão/)
        for (const id of [world.id, sceneId, ONE, U.gm]) expect(text).not.toContain(id)
        info.mockRestore()
    })
})

it("os códigos trocados não chegam a quem não existe", async () => {
    await linkScene("Portão", sceneId)
    await write("Portão", person("Mira"))
    await prepareCast()
    await sweep()
    writer.answer = () => ({ people: [{ code: "P99", presence: "cited", sure: true }, null, { code: "P1", presence: "here", cell: [900, 900], hidden: false, reason: "", sure: true }] })
    await analyse()
    const mira: OccurrenceDto = of(await load(), "Mira")
    expect(mira).toMatchObject({ situation: "placed", token: { live: false } })
})
