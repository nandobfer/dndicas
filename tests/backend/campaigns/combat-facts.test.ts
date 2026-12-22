import { beforeAll, afterAll, beforeEach, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Characters, Npcs } from "@/features/campaigns/models/preparation"
import { Combats, CombatOps } from "@/features/campaigns/models/combats"
import { CombatFacts } from "@/features/campaigns/models/combat-facts"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { commitCombat } from "@/features/campaigns/server/combat"
import { snapshot } from "@/features/campaigns/server/combat-dto"
import type { Command } from "@/features/campaigns/combat/schema"

vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: vi.fn() }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn(async () => {}) }))
vi.mock("@/features/campaigns/server/dto", () => ({ userLabels: async () => new Map() }))

const oid = () => String(new mongoose.Types.ObjectId()),
    uuid = () => crypto.randomUUID()
const scope = { id: "", sceneId: oid(), version: 1, accessVersion: 1 },
    gm = { id: "gm", realUserId: "gm" }
let db: MongoMemoryReplSet, hero: string, goblin: string, member: string
const send = (cmd: Command, revision: number, operation = uuid()) => commitCombat(scope, gm, { operation, revision, cmd })
const facts = () => CombatFacts.find({ campaignId: scope.id }).sort({ at: 1, _id: 1 }).lean()

beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await Promise.all([Combats.init(), CombatOps.init(), CombatFacts.init()])
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
})
beforeEach(async () => {
    const campaignId = (scope.id = oid())
    await CampaignModel.create({
        _id: campaignId,
        name: "Campanha",
        ownerId: "gm",
        table: { version: 1, activeScene: { sceneId: scope.sceneId, sceneRevision: 1, imageRevision: 1, name: "Mapa", grid: initialGrid, mapId: oid(), mapVersionId: oid() } },
    })
    await MemberModel.create({ campaignId, userId: "gm", role: "owner", primaryColor: "#ffffff" })
    member = String((await MemberModel.create({ campaignId, userId: "p", role: "player", primaryColor: "#abcdef" }))._id)
    const char = await Characters.create({ campaignId, createdBy: "p", memberId: member, operation: uuid(), sheet: { name: "Ana", slug: `ana-${campaignId}`, userId: "p", hpCurrent: 5, hpMax: 25, hpTemp: 3 } })
    const npc = await Npcs.create({ campaignId, createdBy: "gm", operation: uuid(), hpMax: 10, hpCurrent: 10, instanceNumber: 1, sourceKind: "custom", statBlock: { name: "Goblin", attributes: { dexterity: 14 } } })
    hero = `character:${char._id}`
    goblin = `npc:${npc._id}`
    await send({ action: "create" }, 0)
    await send({ action: "add", key: hero }, 1)
    await send({ action: "add", key: goblin }, 2)
})

it("registra início, rodada, vida antes e depois e fim, ligados à mesma luta", async () => {
    await send({ action: "start" }, 3)
    await send({ action: "state", key: hero, change: { action: "damage", amount: 20 } }, 1)
    await send({ action: "state", key: goblin, change: { action: "damage", amount: 4 } }, 1)
    await send({ action: "round+" }, 4)
    await send({ action: "end" }, 5)
    const rows = await facts()
    expect(rows.map((f) => f.kind)).toEqual(["start", "hp", "hp", "round", "end"])
    expect(new Set(rows.map((f) => f.encounter)).size).toBe(1)
    expect(rows[0]!.encounter).toBeTruthy()
    expect(rows[0]!.actors?.map((a) => a.name).sort()).toEqual(["Ana", "Goblin"])
    expect(rows[1]).toMatchObject({ key: hero, name: "Ana", member, source: "damage", round: 1, before: { hp: 5, temp: 3 }, after: { hp: 0, temp: 0 } })
    expect(rows[2]).toMatchObject({ key: goblin, name: "Goblin", member: null, before: { hp: 10 }, after: { hp: 6 } })
    expect(rows[4]).toMatchObject({ round: 2 })
})

it("a mesma operação repetida grava um fato só, e o que não muda a vida não grava", async () => {
    const operation = uuid(),
        hurt: Command = { action: "state", key: hero, change: { action: "damage", amount: 2 } }
    await Promise.all([send(hurt, 1, operation), send(hurt, 1, operation)])
    await send({ action: "state", key: hero, change: { action: "condition", name: "prone", enabled: true } }, 2)
    await send({ action: "state", key: hero, change: { action: "damage", amount: 0 } }, 3)
    const rows = await facts()
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ kind: "hp", encounter: "", round: 0, operation })
})

it("comando recusado não deixa fato e o jogador não recebe a vida do NPC", async () => {
    await expect(send({ action: "state", key: hero, change: { action: "set", fields: { hpCurrent: 1 } } }, 99)).rejects.toMatchObject({ status: 409 })
    expect(await facts()).toHaveLength(0)
    await send({ action: "state", key: goblin, change: { action: "damage", amount: 1 } }, 1)
    expect(JSON.stringify(await snapshot(scope.id, "p"))).not.toContain("Goblin")
})
