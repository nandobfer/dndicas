import { beforeAll, afterAll, beforeEach, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { DiceRolls } from "@/features/campaigns/models/dice-rolls"
import { commitRoll, historyRoute, lookupRoute } from "@/features/campaigns/server/dice-rolls"
import * as engine from "@/features/dice-roller/server/dice-engine"
import { DomainError } from "@/lib/api/route"
const m = vi.hoisted(() => ({ audit: vi.fn(), actor: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: m.actor }))
vi.mock("@/features/campaigns/server/dto", () => ({ userLabels: async () => new Map([["p", { name: "Lia" }]]) }))
let db: MongoMemoryReplSet
const oid = () => String(new mongoose.Types.ObjectId())
const scope = { id: "", sceneId: oid(), version: 1, accessVersion: 1 },
    actor = { id: "p", realUserId: "original" }
const roll = () => ({
    operation: crypto.randomUUID(),
    terms: [{ dice: "d20", quantity: 1 }],
    mode: "advantage",
    modifierParts: [
        { label: "A", value: 3 },
        { label: "B", value: -3 },
    ],
})
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await DiceRolls.createIndexes()
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
})
beforeEach(async () => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
    m.actor.mockResolvedValue(actor)
    scope.id = oid()
    await CampaignModel.create({
        _id: scope.id,
        name: "Mesa",
        ownerId: "gm",
        table: {
            version: 1,
            activeScene: {
                sceneId: scope.sceneId,
                sceneRevision: 1,
                imageRevision: 1,
                name: "Praça",
                grid: initialGrid,
                mapId: oid(),
                mapVersionId: oid(),
            },
        },
    })
    await MemberModel.create(
        ["p", "gm"].map(
            (userId) => ({ campaignId: scope.id, userId, role: userId === "p" ? "player" : "owner", primaryColor: "#ffffff" }) as const,
        ),
    )
})
const get = (search = "") => historyRoute(new NextRequest("http://localhost/rolls" + search), { params: Promise.resolve({ id: scope.id }) })
const lookup = async (operationId: string) =>
    (
        await (
            await lookupRoute(new NextRequest("http://localhost/rolls"), { params: Promise.resolve({ id: scope.id, operationId }) })
        ).json()
    ).data.entry
it("preserva as faces se o driver repetir a transação e reverte falha definitiva", async () => {
    const draw = vi.spyOn(engine, "rollDice")
    const error = new mongoose.mongo.MongoServerError({ message: "retry" })
    error.addErrorLabel("TransientTransactionError")
    const write = vi.spyOn(DiceRolls.prototype, "save").mockRejectedValueOnce(error)
    const saved = await commitRoll(scope, actor, roll())
    expect(draw).toHaveBeenCalledOnce()
    expect(saved.entry.result).toEqual(draw.mock.results[0].value)
    write.mockRejectedValueOnce(Error("falha"))
    await expect(commitRoll(scope, actor, roll())).rejects.toThrow("falha")
    expect(await DiceRolls.countDocuments({ campaignId: scope.id })).toBe(1)
    expect(m.audit).toHaveBeenCalledOnce()
})
it("serializa repetições simultâneas e isola o autor real", async () => {
    const draw = vi.spyOn(engine, "rollDice"),
        input = roll()
    const run = () => commitRoll(scope, actor, input)
    const [a, b] = await Promise.all([run(), run()])
    expect(a.entry).toEqual(b.entry)
    expect((await run()).repeated).toBe(true)
    expect(draw).toHaveBeenCalledOnce()
    expect(m.audit).toHaveBeenCalledOnce()
    expect(a.entry.result.modifierParts).toEqual(input.modifierParts)
    expect(await lookup(input.operation)).toEqual(a.entry)
    m.actor.mockResolvedValue({ ...actor, realUserId: "outro" })
    expect(await lookup(input.operation)).toBeNull()
    await expect(commitRoll(scope, actor, { ...input, mode: "normal" })).rejects.toMatchObject({ status: 409 })
    await MemberModel.updateMany({ campaignId: scope.id }, { primaryColor: "#000000" })
    await CampaignModel.updateOne({ _id: scope.id }, { $unset: { "table.activeScene": 1 } })
    const res = await get(),
        data = (await res.json()).data
    expect(res.headers.get("cache-control")).toContain("no-store")
    expect(data.items).toEqual([a.entry])
    expect(JSON.stringify(data)).not.toMatch(/signature|realUserId|original|operation/)
    expect(m.actor).toHaveBeenCalledWith("campaigns.play")
})
it("bloqueia versão vencida, estranho, remoção, perfil negado e arquivamento", async () => {
    for (const patch of [{ version: 2 }, { accessVersion: 2 }, { sceneId: oid() }])
        await expect(commitRoll({ ...scope, ...patch }, actor, roll())).rejects.toMatchObject({ status: 409 })
    m.actor.mockRejectedValueOnce(new DomainError(403, "Negado"))
    expect((await get()).status).toBe(403)
    m.actor.mockResolvedValueOnce({ id: "admin", permissions: ["*"] })
    expect((await get()).status).toBe(404)
    await CampaignModel.updateOne({ _id: scope.id }, { status: "archived" })
    expect((await get()).status).toBe(200)
    await expect(commitRoll(scope, actor, roll())).rejects.toMatchObject({ status: 409 })
    await MemberModel.deleteMany({ campaignId: scope.id })
    expect((await get()).status).toBe(404)
    expect(m.audit).not.toHaveBeenCalled()
})
it("pagina sem lacunas nas duas direções e preserva os percentis", async () => {
    const draw = engine.rollDice
    const faces = [1, 10, 42, 90, 99, 100]
    const spy = vi.spyOn(engine, "rollDice")
    for (const face of faces) spy.mockImplementationOnce((input) => draw(input, { randomInt: () => face }))
    for (let i = 0; i < 31; i++)
        await commitRoll(scope, { id: "gm", realUserId: "gm" }, { ...roll(), mode: "normal", terms: [{ dice: "d100", quantity: 1 }] })
    const page = async (q = "") => (await (await get(q)).json()).data
    const first = await page()
    expect(first.items).toHaveLength(30)
    expect(first.more).toBe(true)
    expect((await page("?before=" + first.items.at(-1).sequence)).items).toHaveLength(1)
    const next = await page("?after=0")
    faces.forEach((value, i) => expect(next.items[i].result.total).toBe(value))
})
