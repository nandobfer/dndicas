import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryServer } from "mongodb-memory-server"
import { rpcCall, seedUser, toolOutput } from "./maddox-mcp-helpers"

/**
 * DND-28 — combate tático pelo endpoint do MCP com o motor REAL (Maddox 7): a vez do personagem do dono numa campanha
 * singleplayer, `get_combat_state` → `combat_action` → `roll_combat_action` → `end_combat_turn`. Só os serviços externos
 * (provedor de IA, Pusher, dados com valores roteirizados) são simulados.
 */

const auth = vi.hoisted(() => ({ users: new Map<string, { userId: string; permissions: string[] }>() }))
const dice = vi.hoisted(() => ({ players: [] as number[][], server: [] as number[][] }))
function scripted(queue: number[][]) {
    const values = queue.shift() ?? []
    let index = 0
    return (min: number, max: number) => values[index++] ?? Math.floor((min + max - 1) / 2)
}

const { MaddoxHarnessTaskModel } = await import("@/features/maddox/models")

// Dados do servidor (adversários) roteirizados; sem roteiro, o valor do meio.
vi.mock("@/features/dice-roller/server/dice-engine", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/features/dice-roller/server/dice-engine")>()
    return { ...actual, rollDice: (input: Parameters<typeof actual.rollDice>[0], options: Parameters<typeof actual.rollDice>[1] = {}) => actual.rollDice(input, { ...options, randomInt: options.randomInt ?? scripted(dice.server) }) }
})
// Retomada do turno do mestre sem espera (a falha de gravação é retomada na próxima leitura da mesa).
vi.mock("@/features/maddox/constants", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/features/maddox/constants")>()), MADDOX_MASTER_RETRY_MS: 1 }))
vi.mock("@/features/maddox/server/combat-prep-ai", async () => (await import("../../helpers/combat-prep-mock")).combatPrepAiModule)
vi.mock("@/features/dice-roller/server/dice-roll-service", () => ({
    rollGeneralDice: async (input: never) => {
        const { rollDice } = await import("@/features/dice-roller/server/dice-engine")
        return rollDice(input, { randomInt: scripted(dice.players) })
    },
}))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(async () => undefined), recordAudit: vi.fn(async () => undefined), AcaoAuditoria: { CRIAR: "CRIAR", ATUALIZAR: "ATUALIZAR", EXCLUIR: "EXCLUIR", ATRIBUIR: "ATRIBUIR" } }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn(async () => undefined) }))
vi.mock("@/features/maddox/server/game-presence", () => ({ onlineUserIds: vi.fn(async () => null) }))
vi.mock("@/features/character-sheets/realtime/character-sheet-pusher-service", () => ({
    CharacterSheetPusherService: { getInstance: () => ({ publishSheetPatched: vi.fn(async () => undefined), publishCollectionChanged: vi.fn(async () => undefined) }) },
}))
vi.mock("@/lib/ai/jev", () => ({ askJevSystemOne: vi.fn(async () => ({ answers: {} })) }))
vi.mock("@/features/maddox/server/settings", () => ({
    loadMaddoxSettings: vi.fn(async () => ({
        settings: { enabled: true, main: { provider: "gemini", model: "m", agent: null, variant: null, temperature: null, maxOutputTokens: null }, instructions: "Maddox.", avatar: { url: null }, opencode: {}, jev: {} },
        isDefault: false,
        updatedAt: null,
    })),
    maddoxAvailability: vi.fn(async () => ({ available: true, reason: null })),
}))
vi.mock("@/features/ai/server/settings", () => ({ availability: vi.fn(async () => ({ available: true, reason: null })) }))
vi.mock("@/features/ai/server/memory-block", () => ({ memoryBlock: vi.fn(async () => "") }))
vi.mock("@/lib/ai/consumption", () => ({ recordAiConsumption: vi.fn(async () => undefined) }))
vi.mock("@/lib/ai/stream", () => ({
    prepareModel: vi.fn(async () => ({ model: {}, takeStepCost: () => null, dispose: async () => undefined })),
    samplingOptions: () => ({}),
    describeAiError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
    generateAiText: vi.fn(async () => ({ text: '{"valid": true}' })),
}))
vi.mock("ai", () => ({
    dynamicTool: (def: unknown) => def,
    stepCountIs: (count: number) => ({ count }),
    streamText: () => ({
        fullStream: (async function* () {
            yield { type: "start-step" }
            yield { type: "text-delta", text: "O Maddox narra." }
            yield { type: "finish", finishReason: "stop", totalUsage: {} }
        })(),
    }),
}))
vi.mock("@/features/engramind/server/campaign-channels", () => ({ provisionCampaignMemoryNetworkSafely: vi.fn(async () => undefined) }))
vi.mock("@/features/engramind/server/campaign-memories", async () => (await import("../../helpers/campaign-memories-mock")).campaignMemoriesModule)
vi.mock("@/features/mcp/server/mcp-auth-service", async (importOriginal) => {
    const original = await importOriginal<typeof import("@/features/mcp/server/mcp-auth-service")>()
    return {
        ...original,
        resolveMcpAuthContext: vi.fn(async (headers: Headers) => {
            const token = headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? null
            const found = token ? auth.users.get(token) : null
            return found ? { userId: found.userId, username: null, name: null, email: null, role: "user", permissions: found.permissions } : null
        }),
    }
})

const { campaignMemoriesStore } = await import("../../helpers/campaign-memories-mock")
const route = await import("@/app/api/mcp/maddox/route")
const { MaddoxCampaignMemberModel, MaddoxCampaignMessageModel, MaddoxCampaignModel, MaddoxCharacterModel, MaddoxCombatModel } = await import("@/features/maddox/models")
const campaigns = await import("@/features/maddox/server/campaigns")
const tactical = await import("@/features/maddox/server/tactical-combat")
const { monsterStatsFromCustom } = await import("@/features/maddox/server/combat-monsters")
const { CharacterSheet } = await import("@/features/character-sheets/models/character-sheet")
const { CharacterItem } = await import("@/features/character-sheets/models/character-item")
const { ItemModel } = await import("@/features/items/database/item")
const { settleCampaign, shortenCombatTiming } = await import("../../helpers/maddox-sequence")
await shortenCombatTiming()

let mongo: MongoMemoryServer
const TOKEN = "dndicas_mcp_combate000000000000000000000000000000"
const oid = () => new mongoose.Types.ObjectId()
const out = async (name: string, args: Record<string, unknown> = {}) => toolOutput((await rpcCall(route.POST, TOKEN, "tools/call", { name, arguments: args })).body)

/** Campanha Fiel ao D&D singleplayer (só o dono) com combate tático em andamento e a vez do Kael aberta. */
async function soloScene(owner: string) {
    const created = await campaigns.createCampaign({ name: "Beco", rigor: "fiel-dnd" }, owner)
    const member = await MaddoxCampaignMemberModel.findOne({ campaignId: created.id, userId: owner }).lean()
    const sheetId = oid()
    await CharacterSheet.collection.insertOne({ _id: sheetId, slug: `kael-${String(sheetId)}`, userId: owner, name: "Kael", level: 3, strength: 14, dexterity: 12, constitution: 12, intelligence: 10, wisdom: 10, charisma: 10, savingThrows: {}, skills: {}, hpMax: 20, hpCurrent: 20, hpTemp: 0, deathSavesSuccess: 0, deathSavesFailure: 0, spellSlots: {}, resourceCharges: [], coins: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 } })
    await ItemModel.collection.updateOne({ name: "Espada" }, { $setOnInsert: { _id: oid(), name: "Espada", type: "arma", status: "active", damageDice: { quantidade: 1, tipo: "d8" }, damageType: "cortante", properties: [] } }, { upsert: true })
    const sword = await ItemModel.collection.findOne({ name: "Espada" })
    await CharacterItem.collection.insertOne({ sheetId, catalogItemId: sword!._id, name: "<p>Espada</p>", quantity: 1, equipped: true, catalogItemType: "arma", notes: "" })
    const character = await MaddoxCharacterModel.create({ campaignId: created.id, memberId: member!._id, userId: owner, name: "Kael", profile: {}, interview: { status: "done", scriptVersion: 0 }, sheetId })
    await MaddoxCampaignMemberModel.updateOne({ _id: member!._id }, { $set: { characterId: character._id } })
    const kaelKey = `pc:${String(character._id)}`
    const characters = await tactical.combatCharacters(new mongoose.Types.ObjectId(created.id))
    const goblin = tactical.combatantState("npc:gob", "goblin", monsterStatsFromCustom({ ca: 12, pv: 7, acoes: [{ nome: "Faca", tipo: "ataque", bonus: 4, dano: "1d4+2", tipoDano: "perfurante" }] }))
    const combat = await MaddoxCombatModel.create({
        campaignId: created.id,
        status: "active",
        mode: "tactical",
        title: "Beco",
        startedTurn: 1,
        combatants: [{ name: "Goblin", nameKey: "goblin", side: "inimigo", quantity: 1, description: "", condition: "", npcId: null, outcome: null, tactical: goblin }],
        tactical: {
            mode: "tactical",
            phase: "running",
            round: 1,
            activeIndex: 0,
            order: [
                { actorKey: kaelKey, kind: "character", name: "Kael", total: 15, d20: 14, modifier: 1, dexterity: 12, joinIndex: 0, groupKey: kaelKey },
                { actorKey: "npc:gob", kind: "combatant", name: "Goblin", total: 10, d20: 8, modifier: 2, dexterity: 14, joinIndex: 1, groupKey: "goblin" },
            ],
            characters,
            surprise: null,
            staleEndNarrations: 0,
            queue: [],
            nextKey: null,
            queueTurn: null,
        },
        rev: 0,
    })
    await MaddoxCampaignModel.updateOne(
        { _id: created.id },
        { $set: { status: "active", "scenarioInterview.status": "done", turn: { number: 2, phase: "players", startedAt: new Date(), eligibleMemberIds: [member!._id], declaredMemberIds: [], generating: null, failedAt: null, checkRound: 0, awaitingChecks: false, combatActor: { combatId: combat._id, actorKey: kaelKey, memberId: member!._id, offlineSince: null } } } },
    )
    return { id: created.id, kaelKey }
}

beforeAll(async () => {
    mongo = await MongoMemoryServer.create()
    await mongoose.connect(mongo.getUri(), { dbName: "maddox_mcp_combat_flow_test" })
    await Promise.all([MaddoxCampaignModel.init(), MaddoxCampaignMemberModel.init(), MaddoxCharacterModel.init(), MaddoxCampaignMessageModel.init(), MaddoxCombatModel.init()])
}, 180_000)

afterAll(async () => {
    await mongoose.disconnect()
    await mongo?.stop()
}, 30_000)

beforeEach(async () => {
    campaignMemoriesStore.reset()
    dice.players.length = 0
    dice.server.length = 0
    await Promise.all(Object.values(mongoose.connection.collections).map((collection) => collection.deleteMany({})))
    const owner = await seedUser("kael")
    auth.users.clear()
    auth.users.set(TOKEN, { userId: owner, permissions: ["maddox.play"] })
})

describe("vez do adversário narrada pelo terminal", () => {
    it("falha ao gravar as mensagens depois do combate gravado: a retomada não reaplica o dano, grava os cards uma vez e o turno avança", async () => {
        const owner = auth.users.get(TOKEN)!.userId
        const { id, kaelKey } = await soloScene(owner)
        await MaddoxCampaignModel.updateOne({ _id: id }, { $set: { masterEngine: "harness", masterSeat: { userId: owner, takenAt: new Date(), lastSeenAt: new Date(), revertedAt: null, revertReason: null } } })
        const sheetId = (await MaddoxCharacterModel.findOne({ campaignId: id }).lean())!.sheetId!

        expect((await out("end_combat_turn", { campaignId: id })).error).toBeUndefined()
        // A mesa não assenta enquanto o job espera o terminal: as tarefas são lidas por espera, sem settleCampaign.
        const nextTask = async (previous?: string) => {
            for (let attempt = 0; attempt < 200; attempt++) {
                const found = (await out("get_master_task", { campaignId: id })) as { taskId?: string; tools?: string[] }
                if (found.taskId && found.taskId !== previous) return found as { taskId: string; tools: string[] }
                await new Promise((resolve) => setTimeout(resolve, 20))
            }
            throw new Error("sem tarefa do mestre")
        }
        // A narração do bloco do Kael vem antes; o bloco do goblin é o que aceita `monster_action`.
        let task = await nextTask()
        // Goblin acerta (d20 18) e causa 1d4+2 = 6.
        dice.server.push([18], [4])
        let attacked = await out("monster_action", { campaignId: id, taskId: task.taskId, combatente: "Goblin", acao: "Faca", alvos: ["Kael"] })
        if (attacked.error) {
            await out("submit_narration", { campaignId: id, taskId: task.taskId, content: "Kael recua para a porta." })
            task = await nextTask(task.taskId)
            attacked = await out("monster_action", { campaignId: id, taskId: task.taskId, combatente: "Goblin", acao: "Faca", alvos: ["Kael"] })
        }
        expect(attacked.error).toBeUndefined()
        const narrationsBefore = await MaddoxCampaignMessageModel.countDocuments({ campaignId: id, kind: "narration" })
        const beforeDamage = new Date()

        const insert = vi.spyOn(MaddoxCampaignMessageModel, "insertMany").mockRejectedValueOnce(new Error("banco fora do ar"))
        await out("submit_narration", { campaignId: id, taskId: task!.taskId, content: "O goblin crava a faca no ombro de Kael." })
        await settleCampaign(id)
        insert.mockRestore()
        // O combate e os PV foram gravados antes da falha; a narração e os cards, não.
        expect((await CharacterSheet.collection.findOne({ _id: sheetId }))!.hpCurrent).toBe(14)
        expect(await MaddoxCampaignMessageModel.countDocuments({ campaignId: id, kind: "narration" })).toBe(narrationsBefore)
        // A primeira aplicação do dano avança a data de modificação da ficha (listagem por última atualização).
        expect(new Date((await CharacterSheet.collection.findOne({ _id: sheetId }))!.updatedAt).getTime()).toBeGreaterThanOrEqual(beforeDamage.getTime())
        // Antes da retomada, o dono ajusta os PV da ficha pela web: a retomada não pode apagar a edição.
        await new Promise((resolve) => setTimeout(resolve, 5))
        await CharacterSheet.updateOne({ _id: sheetId }, { $set: { hpCurrent: 18 } })
        const editedAt = new Date((await CharacterSheet.collection.findOne({ _id: sheetId }))!.updatedAt).getTime()

        await new Promise((resolve) => setTimeout(resolve, 5))
        await (await import("@/features/maddox/server/game")).getGameState(id, owner)
        await settleCampaign(id)
        expect((await MaddoxCampaignMessageModel.find({ campaignId: id, kind: "narration" }).lean()).filter((item) => item.content.includes("crava a faca"))).toHaveLength(1)
        expect(await MaddoxCampaignMessageModel.countDocuments({ campaignId: id, kind: "combat-action" })).toBe(1)
        const afterRetake = (await CharacterSheet.collection.findOne({ _id: sheetId }))!
        expect(afterRetake.hpCurrent).toBe(18)
        expect(new Date(afterRetake.updatedAt).getTime()).toBe(editedAt)
        // Nenhuma tarefa nova para o bloco do goblin: o resultado aceito foi reaproveitado.
        expect(await MaddoxHarnessTaskModel.countDocuments({ campaignId: id, status: { $in: ["pending", "leased"] } })).toBe(0)
        const campaign = (await MaddoxCampaignModel.findById(id).lean())!
        expect(campaign.turn?.failedAt ?? null).toBeNull()
        expect(campaign.turn?.combatActor?.actorKey).toBe(kaelKey)
        expect((await MaddoxCombatModel.findOne({ campaignId: id }).lean())!.tactical!.round).toBe(2)
    })
})

describe("combate tático pelo terminal (motor real)", () => {
    it("ataque com a Espada: a ação é aplicada, rolada pelo servidor e a vez passa ao goblin", async () => {
        const { id, kaelKey } = await soloScene(auth.users.get(TOKEN)!.userId)

        const state = (await out("get_combat_state", { campaignId: id })) as { myCombat: { options: { action: { id: string; label: string }[] } }; combatActor: { actorKey: string } }
        expect(state.combatActor.actorKey).toBe(kaelKey)
        const sword = state.myCombat.options.action.find((option) => option.label === "Espada")!
        expect(sword).toBeTruthy()

        const afterAction = await out("combat_action", { campaignId: id, economy: "action", optionId: sword.id, targets: ["npc:gob"] })
        expect(afterAction.error).toBeUndefined()
        const card = (await MaddoxCampaignMessageModel.findOne({ campaignId: id, kind: "combat-action" }).lean())!
        expect(card.combatAction).toMatchObject({ economy: "action" })

        // d20 = 18 (acerta CA 12), dano 1d8 = 6.
        dice.players.push([18], [6])
        const rolled = (await out("roll_combat_action", { campaignId: id, actionId: String(card._id) })) as { roll: unknown }
        expect(rolled.roll).toBeTruthy()
        for (let attempt = 0; attempt < 5; attempt++) {
            const pending = (await MaddoxCampaignMessageModel.findOne({ campaignId: id, kind: "combat-action" }).lean())!
            if (pending.combatAction?.status !== "pending") break
            await out("roll_combat_action", { campaignId: id, actionId: String(card._id) })
        }
        expect((await MaddoxCampaignMessageModel.findById(card._id).lean())!.combatAction!.status).not.toBe("pending")
        const goblinHp = (await MaddoxCombatModel.findOne({ campaignId: id }).lean())!.combatants[0]!.tactical!.stats.hp
        expect(goblinHp).toBeLessThan(7)

        const ended = await out("end_combat_turn", { campaignId: id, movimento: "recua para a porta" })
        expect(ended.error).toBeUndefined()
        await settleCampaign(id)
        // O goblin agiu na vez dele (narrada pelo Maddox) e a ordem voltou ao Kael na rodada seguinte, com a Ação renovada.
        const combat = (await MaddoxCombatModel.findOne({ campaignId: id }).lean())!
        expect(combat.tactical!.round).toBe(2)
        expect(await MaddoxCampaignMessageModel.countDocuments({ campaignId: id, kind: "narration" })).toBeGreaterThan(0)
        const campaign = (await MaddoxCampaignModel.findById(id).lean())!
        expect(campaign.turn?.combatActor?.actorKey).toBe(kaelKey)
        expect(campaign.turn?.number).toBeGreaterThan(2)
        expect(combat.tactical!.characters.find((item) => item.actorKey === kaelKey)!.economy.action).toBe(true)
    })
})
