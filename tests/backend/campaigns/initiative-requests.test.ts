import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import type { CheckView } from "@/features/campaigns/checks/schema"
import type { Command } from "@/features/campaigns/combat/schema"
import { MemberModel } from "@/features/campaigns/models"
import { CheckRequests } from "@/features/campaigns/models/check-requests"
import { CombatOps, Combats } from "@/features/campaigns/models/combats"
import { DiceRolls } from "@/features/campaigns/models/dice-rolls"
import { Characters } from "@/features/campaigns/models/preparation"
import { Tokens } from "@/features/campaigns/models/tokens"
import { cancelCheck, checksRoute, openCheck, openInitiative } from "@/features/campaigns/server/checks"
import { commitCombat } from "@/features/campaigns/server/combat"
import { snapshot } from "@/features/campaigns/server/combat-dto"
import { commitRoll } from "@/features/campaigns/server/dice-rolls"
import { tableListeners, type TableNotice } from "@/features/campaigns/server/floors/hub"
import { tableFixture, uuid, who } from "./table-fixture"

const m = vi.hoisted(() => ({ audit: vi.fn(), actor: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: m.actor }))
vi.mock("@/features/campaigns/server/dto", () => ({ userLabels: async () => new Map() }))
let db: MongoMemoryReplSet
let t: Awaited<ReturnType<typeof tableFixture>>
let ana: string, bia: string
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await Promise.all([DiceRolls.createIndexes(), CheckRequests.createIndexes(), Combats.createIndexes(), CombatOps.createIndexes()])
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
})
const gm = who("gm")
const fight = async () => (await Combats.findOne({ campaignId: t.scope.id }).lean())!.fight
const command = async (cmd: Command) =>
    commitCombat(t.scope, gm, { cmd, operation: uuid(), revision: (await Combats.findOne({ campaignId: t.scope.id }).lean())?.fight.revision ?? 0 })
const totals = async () => Object.fromEntries((await fight()).slots.map((s) => [s.key, s.total]))
const ask = async (character = t.heroes.ana, extra: object = {}) =>
    (await openInitiative(t.scope, gm, { operation: uuid(), character, encounter: (await fight()).encounter, ...extra })).check
async function list(user: string): Promise<CheckView[]> {
    m.actor.mockResolvedValue(who(user))
    const res = await checksRoute(new NextRequest("http://localhost/checks"), { params: Promise.resolve({ id: t.scope.id }) })
    return (await res.json()).data.items
}
const answerOf = async (user: string, check: string) => ({ operation: (await list(user)).find((c) => c.id === check)!.targets[0].operation, check })
/** O que as salas recebem enquanto `run` grava, com a situação do pedido lida no instante do aviso. */
async function noticesOf(run: () => Promise<unknown>) {
    const seen: Promise<{ notice: TableNotice; status?: string }>[] = []
    const listen = (notice: TableNotice) => void seen.push((async () => ({ notice, status: notice.kind === "check" ? await statusOf(notice.change.check) : undefined }))())
    tableListeners.add(listen)
    try {
        await run()
    } finally {
        tableListeners.delete(listen)
    }
    return Promise.all(seen)
}
const hide = (hidden: boolean) => Tokens.updateOne({ campaignId: t.scope.id, "live.characterId": t.heroes.ana }, { "live.hidden": hidden })
const statusOf = async (check: string) => (await CheckRequests.findById(check).lean())!.targets[0].status
beforeEach(async () => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
    t = await tableFixture()
    ana = `character:${t.heroes.ana}`
    bia = `character:${t.heroes.bia}`
    // Destreza 16 (+3) na Lia.
    await Characters.updateOne({ _id: t.heroes.ana }, { "sheet.dexterity": 16 })
    await command({ action: "create" })
    for (const key of [ana, bia, t.goblin]) await command({ action: "add", key })
})

describe("solicitar", () => {
    it("só o responsável recebe o pedido, sem rolar nem mexer na ordem", async () => {
        const before = await fight()
        const check = await ask()
        const [mine] = await list("ana")
        expect(mine).toMatchObject({ id: check, kind: "initiative", mode: "normal", visibility: "public" })
        expect(mine.targets).toEqual([expect.objectContaining({ name: "Lia", status: "pending", parts: [{ label: "Destreza", value: 3 }] })])
        expect(mine.targets[0]).not.toHaveProperty("characterId")
        expect(await list("bia")).toEqual([])
        expect((await list("gm"))[0].targets[0]).toMatchObject({ characterId: t.heroes.ana, status: "pending" })
        expect(await fight()).toEqual(before)
        expect(await DiceRolls.countDocuments({ campaignId: t.scope.id })).toBe(0)
        expect(m.audit).toHaveBeenLastCalledWith(expect.objectContaining({ entidade: "TesteCampanha", acao: "CRIAR", depois: expect.objectContaining({ kind: "initiative" }) }))
    })
    it("repetir a mesma operação não duplica, e um segundo pedido é recusado", async () => {
        const input = { operation: uuid(), character: t.heroes.ana, encounter: (await fight()).encounter }
        const [a, b] = await Promise.all([openInitiative(t.scope, gm, input), openInitiative(t.scope, gm, input)])
        expect(a).toEqual(b)
        await expect(ask()).rejects.toMatchObject({ status: 409 })
        expect(await CheckRequests.countDocuments({ campaignId: t.scope.id })).toBe(1)
    })
    it("em dois pedidos simultâneos para o mesmo personagem, só um é aberto", async () => {
        const saved = await Promise.allSettled([ask(), ask()])
        expect(saved.map((s) => s.status).sort()).toEqual(["fulfilled", "rejected"])
        expect(await CheckRequests.countDocuments({ campaignId: t.scope.id })).toBe(1)
    })
    it("recusa jogador, criatura, quem está fora da ordem, já tem valor ou não tem token público", async () => {
        const { encounter } = await fight()
        await expect(openInitiative(t.scope, who("ana"), { operation: uuid(), character: t.heroes.ana, encounter })).rejects.toMatchObject({ status: 403 })
        await expect(ask(t.goblin.split(":")[1])).rejects.toMatchObject({ status: 400 })
        await expect(ask(t.heroes.ana, { encounter: "outro" })).rejects.toMatchObject({ status: 409 })
        await command({ action: "initiative", key: ana, total: 0 })
        await expect(ask()).rejects.toMatchObject({ status: 409 })
        await command({ action: "remove", key: ana })
        await expect(ask()).rejects.toMatchObject({ status: 409 })
        await Tokens.updateOne({ campaignId: t.scope.id, "live.characterId": t.heroes.bia }, { "live.hidden": true })
        await expect(ask(t.heroes.bia)).rejects.toMatchObject({ status: 409 })
        expect(await CheckRequests.countDocuments({ campaignId: t.scope.id })).toBe(0)
    })
    it("o formulário de testes não aceita iniciativa", async () => {
        const input = { operation: uuid(), characters: [t.heroes.ana], kind: "initiative", choice: "", mode: "normal", modifierParts: [], visibility: "public" }
        await expect(openCheck(t.scope, gm, input)).rejects.toThrow()
    })
})
describe("responder", () => {
    it("usa a ficha atual e grava o total na ordem uma única vez, mesmo repetida", async () => {
        const check = await ask()
        const input = await answerOf("ana", check)
        await Characters.updateOne({ _id: t.heroes.ana }, { "sheet.dexterity": 18 })
        const saved = await Promise.all([commitRoll(t.scope, who("ana"), input), commitRoll(t.scope, who("ana"), input)])
        expect(saved.map((s) => s.ordered).sort()).toEqual([false, true])
        expect(saved[0].entry).toEqual(saved[1].entry)
        const { result, label } = saved[0].entry
        expect(label).toBe("Iniciativa")
        expect(result).toMatchObject({ mode: "normal", modifier: 4 })
        expect(await totals()).toEqual({ [ana]: result.total, [bia]: null, [t.goblin]: null })
        expect((await fight()).slots[0].key).toBe(ana)
        expect(await statusOf(check)).toBe("done")
        expect(await DiceRolls.countDocuments({ campaignId: t.scope.id })).toBe(1)
    })
    it("não encerra o pedido de outro personagem que continua esperando", async () => {
        const [a, b] = [await ask(), await ask(t.heroes.bia)]
        await commitRoll(t.scope, who("ana"), await answerOf("ana", a))
        expect([await statusOf(a), await statusOf(b)]).toEqual(["done", "pending"])
        await commitRoll(t.scope, who("bia"), await answerOf("bia", b))
        expect(Object.values(await totals()).filter((n) => n === null)).toHaveLength(1)
    })
    it("um teste comum não mexe na ordem", async () => {
        const { check } = await openCheck(t.scope, gm, {
            operation: uuid(), characters: [t.heroes.ana], kind: "skill", choice: "Percepção", mode: "normal", modifierParts: [], visibility: "public",
        })
        expect(await commitRoll(t.scope, who("ana"), await answerOf("ana", check))).toMatchObject({ ordered: false })
        expect((await totals())[ana]).toBeNull()
    })
    it.each<[string, () => Promise<unknown>]>([
        ["o encontro terminou", () => command({ action: "end" })],
        [
            "outro encontro começou",
            async () => {
                await command({ action: "end" })
                await command({ action: "create" })
                await command({ action: "add", key: ana })
            },
        ],
        ["o personagem saiu da ordem", () => command({ action: "remove", key: ana })],
        ["o mestre informou o valor", () => command({ action: "initiative", key: ana, total: 7 })],
        [
            "o jogador rolou pelo menu",
            async () => {
                const { revision } = (await Characters.findById(t.heroes.ana).lean())!
                await commitRoll(t.scope, who("ana"), { operation: uuid(), key: ana, revision, mode: "normal", roll: "initiative", encounter: (await fight()).encounter })
            },
        ],
    ])("encerra o pedido e recusa a resposta quando %s", async (_, change) => {
        const check = await ask()
        const input = await answerOf("ana", check)
        // O aviso sai depois do commit: quem o recebe já lê o pedido encerrado.
        const notices = await noticesOf(change)
        expect(notices).toContainEqual({ notice: { campaignId: t.scope.id, kind: "check", change: { campaignId: t.scope.id, check, members: [t.members.ana] } }, status: "cancelled" })
        const [before, rolls] = [await fight(), await DiceRolls.countDocuments({ campaignId: t.scope.id })]
        expect(await statusOf(check)).toBe("cancelled")
        expect((await list("ana"))[0]).toMatchObject({ revision: 2, targets: [{ status: "cancelled" }] })
        await expect(commitRoll(t.scope, who("ana"), input)).rejects.toMatchObject({ status: 409 })
        expect(await fight()).toEqual(before)
        expect(await DiceRolls.countDocuments({ campaignId: t.scope.id })).toBe(rolls)
    })
    it("avisa o encerramento mesmo quando nada muda na visão do jogador", async () => {
        const check = await ask()
        await Tokens.updateMany({ campaignId: t.scope.id }, { "live.hidden": true })
        const seen = async () => ({ ...(await snapshot(t.scope.id, "ana")), sequence: 0 })
        const before = await seen()
        expect(before.encounter).toBe("")
        const notices = await noticesOf(() => command({ action: "end" }))
        expect(await seen()).toEqual(before)
        expect(notices).toEqual([{ notice: expect.objectContaining({ kind: "check", change: { campaignId: t.scope.id, check, members: [t.members.ana] } }), status: "cancelled" }])
    })
    it("com o token ocultado depois do pedido, recusa a resposta sem rolar nem mexer na ordem", async () => {
        const check = await ask()
        const input = await answerOf("ana", check)
        const before = await fight()
        await hide(true)
        await expect(commitRoll(t.scope, who("ana"), input)).rejects.toMatchObject({ status: 409 })
        expect(await fight()).toEqual(before)
        expect(await DiceRolls.countDocuments({ campaignId: t.scope.id })).toBe(0)
        expect(await statusOf(check)).toBe("pending")
        // De volta à mesa, o mesmo pedido pode ser respondido.
        await hide(false)
        const { entry } = await commitRoll(t.scope, who("ana"), input)
        expect(entry.author.name).toBe("Lia")
        expect((await totals())[ana]).toBe(entry.result.total)
    })
    it("confere a ordem na hora da resposta, mesmo que o pedido continue aberto", async () => {
        const check = await ask()
        const input = await answerOf("ana", check)
        // Fora de `saveFight`, nada encerra o pedido.
        await Combats.updateOne({ campaignId: t.scope.id, "fight.slots.key": ana }, { $set: { "fight.slots.$.total": 7 } })
        await expect(commitRoll(t.scope, who("ana"), input)).rejects.toMatchObject({ status: 409 })
        expect((await totals())[ana]).toBe(7)
        expect(await DiceRolls.countDocuments({ campaignId: t.scope.id })).toBe(0)
    })
    it("disputada com o valor do mestre, só uma das duas gravações vale", async () => {
        const check = await ask()
        const input = await answerOf("ana", check)
        const [answer, typed] = await Promise.allSettled([commitRoll(t.scope, who("ana"), input), command({ action: "initiative", key: ana, total: 99 })])
        const total = (await totals())[ana]
        // O valor do mestre sempre pode substituir o da rolagem, mas a rolagem nunca substitui o dele.
        if (typed.status === "fulfilled") expect(total).toBe(99)
        else if (answer.status === "fulfilled") expect(total).toBe(answer.value.entry.result.total)
        expect(await statusOf(check)).toBe(answer.status === "fulfilled" ? "done" : "cancelled")
    })
    it("depois de cancelado, pode ser pedido de novo", async () => {
        const check = await ask()
        await cancelCheck(t.scope, gm, { operation: uuid(), check })
        expect(await ask()).not.toBe(check)
        expect((await totals())[ana]).toBeNull()
    })
    it("o pedido feito ao responsável anterior não impede um novo", async () => {
        const check = await ask()
        await MemberModel.updateOne({ _id: t.members.ana }, { status: "removed" })
        await Characters.updateOne({ _id: t.heroes.ana }, { memberId: t.members.bia })
        const next = await ask()
        expect(await statusOf(check)).toBe("cancelled")
        expect((await list("bia")).map((c) => c.id)).toEqual([next])
    })
})
