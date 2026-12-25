import { beforeAll, afterAll, beforeEach, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Characters, Npcs } from "@/features/campaigns/models/preparation"
import { Tokens } from "@/features/campaigns/models/tokens"
import { Combats, CombatOps } from "@/features/campaigns/models/combats"
import { DiceRolls } from "@/features/campaigns/models/dice-rolls"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { commitCombat } from "@/features/campaigns/server/combat"
import { snapshot } from "@/features/campaigns/server/combat-dto"
import { commitRoll } from "@/features/campaigns/server/dice-rolls"
import type { Command } from "@/features/campaigns/combat/schema"
import { collect, outcomes } from "../telemetry/signals"
const audit = vi.hoisted(() => vi.fn())
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: audit }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn(async () => {}) }))
vi.mock("@/features/campaigns/server/dto", () => ({ userLabels: async () => new Map() }))
const oid = () => String(new mongoose.Types.ObjectId()),
    uuid = () => crypto.randomUUID()
let db: MongoMemoryReplSet, key: string, other: string
const scope = { id: "", sceneId: oid(), version: 1, accessVersion: 1 },
    gm = { id: "gm", realUserId: "gm" },
    p = { id: "p", realUserId: "p" }
const send = (cmd: Command, revision: number, actor = gm, operation = uuid()) => commitCombat(scope, actor, { operation, revision, cmd })
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await Promise.all([Combats.init(), CombatOps.init(), DiceRolls.init()])
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
})
beforeEach(async () => {
    audit.mockClear()
    const campaignId = (scope.id = oid())
    await CampaignModel.create({
        _id: campaignId,
        name: "Campanha",
        ownerId: "gm",
        table: {
            version: 1,
            activeScene: {
                sceneId: scope.sceneId,
                sceneRevision: 1,
                imageRevision: 1,
                name: "Mapa",
                grid: initialGrid,
                mapId: oid(),
                mapVersionId: oid(),
            },
        },
    })
    await MemberModel.create({ campaignId, userId: "gm", role: "owner", primaryColor: "#ffffff" })
    const member = await MemberModel.create({ campaignId, userId: "p", role: "player", primaryColor: "#abcdef" })
    const hero = await Characters.create({
        campaignId,
        createdBy: "p",
        memberId: String(member._id),
        operation: uuid(),
        sheet: { name: "Ana", slug: "ana", userId: "p", hpCurrent: 15, hpMax: 25, hpTemp: 3 },
    })
    const npc = await Npcs.create({
        campaignId,
        createdBy: "gm",
        operation: uuid(),
        hpMax: 10,
        hpCurrent: 10,
        instanceNumber: 1,
        sourceKind: "custom",
        statBlock: { name: "Goblin", attributes: { dexterity: 14 } },
        masterNotes: "privado",
    })
    key = `character:${hero._id}`
    other = `npc:${npc._id}`
    for (const name of ["Ana", "Outra"])
        await Tokens.create({
            campaignId,
            sceneId: scope.sceneId,
            id: oid(),
            live: {
                id: oid(),
                kind: "character",
                name,
                characterId: String(hero._id),
                layer: "creatures",
                position: { x: 35, y: 35 },
                rotation: 0,
            },
        })
    await send({ action: "create" }, 0)
    await send({ action: "add", key }, 1)
    await send({ action: "add", key: other }, 2)
})
it("recupera dano sem ACK, serializa cura e turno e mantém recursos após o fim", async () => {
    await send({ action: "start" }, 3)
    collect()
    const before = outcomes("combat.command")
    const op = uuid(),
        hurt = { action: "state", key, change: { action: "damage", amount: 7 } } as const
    await Promise.all([send(hurt, 1, p, op), send(hurt, 1, p, op)])
    expect((await snapshot(scope.id, "p")).actors[0].hp).toEqual({ current: 11, max: 25, temp: 0 })
    expect(audit).toHaveBeenCalledTimes(5)
    await expect(send(hurt, 1, gm, op)).rejects.toMatchObject({ status: 409 })
    await expect(send(hurt, 2, p, op)).rejects.toMatchObject({ status: 409 })
    // Dois envios do mesmo pedido são um comando; as duas disputas ficam à parte (DND-108).
    expect(outcomes("combat.command")).toEqual({ ...before, ok: (before.ok ?? 0) + 1, conflict: (before.conflict ?? 0) + 2 })
    await Promise.all([send({ action: "state", key, change: { action: "heal", amount: 5 } }, 2, p), send({ action: "next" }, 4)])
    const view = await snapshot(scope.id, "p")
    expect(view.actors).toHaveLength(1)
    expect(view.actors[0]).toMatchObject({ active: false, hp: { current: 16 } })
    expect(JSON.stringify(view)).not.toMatch(/Goblin|privado/)
    await send({ action: "state", key, change: { action: "focus", spell: "Névoa" } }, 3, p)
    await send({ action: "state", key, change: { action: "condition", name: "prone", enabled: true } }, 4, p)
    await send(
        {
            action: "state",
            key,
            change: {
                action: "set",
                fields: {
                    spellSlots: { "1": { used: 1, total: 2 } },
                    resourceCharges: [{ id: "a", name: "Ki", source: null, total: 3, used: 1 }],
                },
            },
        },
        5,
        p,
    )
    await send({ action: "end" }, 5)
    expect((await snapshot(scope.id, "p")).actors[0]).toMatchObject({ conditions: ["prone"], spell: "Névoa", hp: { current: 16 } })
    expect((await Characters.findOne({ campaignId: scope.id }).lean())?.sheet).toMatchObject({
        spellSlots: { "1": { used: 1 } },
        resourceCharges: [{ used: 1 }],
    })
})
it("registra uma vez cada dano do bloco, fixo e composto do catálogo", async () => {
    const npcId = other.split(":")[1]
    const actions = [
        { name: "Arco", hitRoll: "5 perfurante" },
        { name: "Wind Staff", hitRoll: "1d8 + 3 concussão + 2d10 elétrico" },
    ]
    await Npcs.updateOne({ _id: npcId }, { $set: { "statBlock.actions": actions } })
    await Tokens.create({
        campaignId: scope.id,
        sceneId: scope.sceneId,
        id: oid(),
        live: { id: oid(), kind: "npc", npcId, name: "Goblin", layer: "creatures", position: { x: 70, y: 35 }, rotation: 0 },
    })
    const input = { key: other, operation: uuid(), mode: "normal", revision: 1, roll: "damage", group: "actions", choice: "0" }
    await commitRoll(scope, gm, input)
    expect((await commitRoll(scope, gm, input)).repeated).toBe(true)
    await commitRoll(scope, gm, { ...input, operation: uuid(), choice: "1" })
    expect(await DiceRolls.find({ campaignId: scope.id }).sort({ sequence: 1 }).lean()).toMatchObject([
        { label: "Dano", result: { terms: [], total: 5, diceTotal: 0 } },
        {
            label: "Dano",
            result: {
                terms: [
                    { dice: "d8", quantity: 1 },
                    { dice: "d10", quantity: 2 },
                ],
                modifier: 3,
            },
        },
    ])
})
it("revalida vínculos e ocultação e só a primeira iniciativa autorizada preenche a ordem", async () => {
    await expect(send({ action: "next" }, 3, p)).rejects.toMatchObject({ status: 403 })
    await expect(send({ action: "state", key: other, change: { action: "heal", amount: 1 } }, 1, p)).rejects.toMatchObject({ status: 404 })
    const view = await snapshot(scope.id, "p")
    expect(view.actors[0].tokens).toHaveLength(2)
    const intent = { key, operation: uuid(), mode: "normal", revision: 1, roll: "initiative", encounter: view.encounter }
    await expect(commitRoll(scope, gm, { ...intent, key: other })).rejects.toMatchObject({ status: 400 })
    const saved = await commitRoll(scope, p, intent)
    expect(saved.entry.author.primaryColor).toBe("#abcdef")
    expect((await commitRoll(scope, p, intent)).repeated).toBe(true)
    await commitRoll(scope, p, { ...intent, operation: uuid() })
    expect((await snapshot(scope.id, "gm")).revision).toBe(4)
    expect((await snapshot(scope.id, "p")).actors[0].initiative).toBe(saved.entry.result.total)
    expect(await DiceRolls.countDocuments({ campaignId: scope.id })).toBe(2)
    await CampaignModel.updateOne({ _id: scope.id }, { $set: { "table.activeScene.sceneId": oid(), "table.version": 2 } })
    expect((await snapshot(scope.id, "p")).status).toBe("ended")
    expect((await snapshot(scope.id, "gm")).encounter).toBe(view.encounter)
    await expect(send({ action: "end" }, 4)).rejects.toMatchObject({ status: 409 })
})
