import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Characters } from "@/features/campaigns/models/preparation"
import { CheckRequests } from "@/features/campaigns/models/check-requests"
import { DiceRolls } from "@/features/campaigns/models/dice-rolls"
import { cancelCheck, checksRoute, checkViews, dismissCheck, openCheck } from "@/features/campaigns/server/checks"
import { commitRoll, historyRoute, lookupRoute } from "@/features/campaigns/server/dice-rolls"
import type { CheckView } from "@/features/campaigns/checks/schema"
import * as engine from "@/features/dice-roller/server/dice-engine"
import { oid, tableFixture, uuid, who } from "./table-fixture"
import { collect, outcomes } from "../telemetry/signals"

const m = vi.hoisted(() => ({ audit: vi.fn(), actor: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: m.actor }))
vi.mock("@/features/campaigns/server/dto", () => ({ userLabels: async () => new Map() }))
let db: MongoMemoryReplSet
let t: Awaited<ReturnType<typeof tableFixture>>
beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await Promise.all([DiceRolls.createIndexes(), CheckRequests.createIndexes()])
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db?.stop()
})
beforeEach(async () => {
    vi.restoreAllMocks()
    vi.clearAllMocks()
    t = await tableFixture()
})
/** Dificuldade 73 em qualquer campo, ou o nome do campo. Ids podem conter “73”, mas nunca como número JSON. */
const leak = /"(dc|dcShown|showDc)"|:73[,}\]]/
const request = (extra: object = {}) => ({
    operation: uuid(),
    characters: [t.heroes.ana, t.heroes.bia],
    kind: "skill",
    choice: "Percepção",
    mode: "advantage",
    modifierParts: [{ label: "Névoa", value: -2 }],
    visibility: "public",
    dc: 73,
    reason: "Algo se move no escuro",
    ...extra,
})
const gm = who("gm")
const open = async (extra: object = {}) => (await openCheck(t.scope, gm, request(extra))).check
async function list(user: string, search = ""): Promise<CheckView[]> {
    m.actor.mockResolvedValue(who(user))
    const res = await checksRoute(new NextRequest("http://localhost/checks" + search), { params: Promise.resolve({ id: t.scope.id }) })
    return (await res.json()).data?.items
}
const answerOf = async (user: string, check: string) => ({ operation: (await list(user)).find((c) => c.id === check)!.targets[0].operation, check })
const rolls = () => DiceRolls.countDocuments({ campaignId: t.scope.id })

describe("abrir", () => {
    it("cada jogador recebe só o próprio alvo, com as parcelas da ficha, sem saber da dificuldade", async () => {
        const check = await open()
        const [mine] = await list("ana")
        expect(mine).toMatchObject({ id: check, revision: 1, reason: "Algo se move no escuro", mode: "advantage" })
        expect(mine.targets).toEqual([
            expect.objectContaining({
                name: "Lia",
                status: "pending",
                parts: [
                    { label: "Sabedoria", value: 2 },
                    { label: "Prof.", value: 2 },
                    { label: "Névoa", value: -2 },
                ],
            }),
        ])
        expect(JSON.stringify(mine)).not.toMatch(leak)
        expect(JSON.stringify(mine)).not.toContain("Bruna")
        const [all] = await list("gm")
        expect(all).toMatchObject({ dc: 73, dcShown: false })
        expect(all.targets.map((x) => x.name)).toEqual(["Lia", "Bruna"])
        expect(JSON.stringify(m.audit.mock.calls)).not.toMatch(leak)
    })
    it("com a dificuldade visível, o jogador a recebe", async () => {
        await open({ showDc: true })
        expect((await list("ana"))[0]).toMatchObject({ dc: 73 })
        expect((await list("ana"))[0]).not.toHaveProperty("dcShown")
    })
    it("repete a mesma operação sem duplicar e recusa outra com o mesmo UUID", async () => {
        const input = request()
        collect()
        const before = outcomes("dice.check").ok ?? 0
        const [a, b] = await Promise.all([openCheck(t.scope, gm, input), openCheck(t.scope, gm, input)])
        expect(outcomes("dice.check").ok).toBe(before + 1)
        expect(a).toEqual(b)
        expect(await CheckRequests.countDocuments({ campaignId: t.scope.id })).toBe(1)
        expect(m.audit).toHaveBeenCalledOnce()
        await expect(openCheck(t.scope, gm, { ...input, dc: 5 })).rejects.toMatchObject({ status: 409 })
    })
    it("recusa jogador, ficha de fora, jogador removido, campos inválidos e mesa trocada", async () => {
        await expect(openCheck(t.scope, who("ana"), request())).rejects.toMatchObject({ status: 403 })
        await expect(openCheck(t.scope, gm, request({ characters: [oid()] }))).rejects.toMatchObject({ status: 400 })
        await expect(openCheck({ ...t.scope, version: 2 }, gm, request())).rejects.toMatchObject({ status: 409 })
        for (const extra of [
            { choice: "Voar" },
            { kind: "save" },
            { dc: 0 },
            { characters: [] },
            { characters: [t.heroes.ana, t.heroes.ana] },
            { visibility: "todos" },
        ])
            await expect(openCheck(t.scope, gm, request(extra))).rejects.toThrow()
        await MemberModel.updateOne({ _id: t.members.bia }, { status: "removed" })
        await expect(openCheck(t.scope, gm, request())).rejects.toMatchObject({ status: 400 })
        expect(await CheckRequests.countDocuments({ campaignId: t.scope.id })).toBe(0)
    })
})
describe("limite e reconexão", () => {
    it("alvos que ninguém pode responder não ocupam o limite; os que ainda podem, sim", async () => {
        const first = await open({ characters: [t.heroes.bia] })
        for (let i = 1; i < 60; i++) await open({ characters: [t.heroes.bia] })
        const next = () => open({ characters: [t.heroes.ana] })
        await expect(next()).rejects.toMatchObject({ status: 409 })
        await Characters.updateOne({ _id: t.heroes.bia }, { active: false })
        const added = await next()
        expect(await CheckRequests.countDocuments({ campaignId: t.scope.id, "targets.status": "pending" })).toBe(1)
        expect((await list("gm"))[0]).toMatchObject({ id: added, targets: [{ status: "pending" }] })
        // A ficha reativada não reabre o que já foi encerrado.
        await Characters.updateOne({ _id: t.heroes.bia }, { active: true })
        expect((await list("gm", `?known=${first}`)).find((c) => c.id === first)!.targets[0].status).toBe("cancelled")
        expect(m.audit.mock.calls.filter(([a]) => a.depois.action === "expire").map(([a]) => a.depois.targets)).toEqual([60])
    })
    it("devolve o desfecho de um pedido conhecido que saiu dos recentes, só a quem pode lê-lo", async () => {
        const old = await open({ characters: [t.heroes.ana] })
        await cancelCheck(t.scope, gm, { operation: uuid(), check: old })
        for (let i = 0; i < 21; i++) await cancelCheck(t.scope, gm, { operation: uuid(), check: await open({ characters: [t.heroes.ana] }) })
        expect((await list("ana")).map((c) => c.id)).not.toContain(old)
        const mine = (await list("ana", `?known=${old}`)).find((c) => c.id === old)!
        expect(mine).toMatchObject({ revision: 2, targets: [{ status: "cancelled" }] })
        expect(JSON.stringify(mine)).not.toMatch(leak)
        expect(await list("bia", `?known=${old}`)).toEqual([])
        for (const bad of ["x", "", Array(101).fill(old).join()]) expect(await list("ana", `?known=${bad}`)).toBeUndefined()
    })
})
describe("confirmação do teste às cegas", () => {
    const blind = () => open({ visibility: "secret", characters: [t.heroes.ana] })
    const close = (user: string, input: { operation: string; check: string }) =>
        dismissCheck(t.scope, who(user), { operation: uuid(), check: input.check, target: input.operation })
    it("um pedido antigo, respondido depois de mais de 20 novos, volta na página nova até ser fechado", async () => {
        const old = await blind()
        for (let i = 0; i < 25; i++) await cancelCheck(t.scope, gm, { operation: uuid(), check: await open({ characters: [t.heroes.ana] }) })
        const input = await answerOf("ana", old)
        const { entry } = await commitRoll(t.scope, who("ana"), input)
        // Página nova: sem `known` e sem nada guardado no navegador.
        const mine = (await list("ana")).find((c) => c.id === old)!
        expect(mine.targets).toEqual([{ operation: input.operation, memberId: t.members.ana, name: "Lia", status: "done" }])
        expect(JSON.stringify(mine)).not.toMatch(leak)
        expect(JSON.stringify(mine)).not.toContain(entry.result.rollId)
        expect(await list("bia")).toEqual([])
        await close("ana", input)
        expect((await list("ana")).map((c) => c.id)).not.toContain(old)
        expect((await list("ana", `?known=${old}`)).find((c) => c.id === old)).toMatchObject({ revision: 3, targets: [{ dismissed: true }] })
    })
    it("duas abas fecham confirmações diferentes ao mesmo tempo e nenhuma volta", async () => {
        const inputs = [await answerOf("ana", await blind()), await answerOf("ana", await blind())]
        for (const input of inputs) await commitRoll(t.scope, who("ana"), input)
        await Promise.all(inputs.map((input) => close("ana", input)))
        expect((await list("ana")).map((c) => c.targets[0].dismissed)).toEqual([true, true])
        // Repetir não muda nada; o mestre não recebe a informação.
        expect(await close("ana", inputs[0])).toMatchObject({ members: [t.members.ana] })
        expect(JSON.stringify(await list("gm"))).not.toContain("dismissed")
    })
    it("só o próprio jogador fecha, e só depois de responder", async () => {
        const input = await answerOf("ana", await blind())
        await expect(close("ana", input)).rejects.toMatchObject({ status: 404 })
        await commitRoll(t.scope, who("ana"), input)
        for (const user of ["bia", "gm"]) await expect(close(user, input)).rejects.toMatchObject({ status: 404 })
        expect((await list("ana"))[0].targets[0]).not.toHaveProperty("dismissed")
    })
})
describe("responder", () => {
    it("usa a ficha e o modo do pedido, e A e B respondem ao mesmo tempo sem duplicar", async () => {
        const check = await open()
        const [ana, bia] = [await answerOf("ana", check), await answerOf("bia", check)]
        const draw = vi.spyOn(engine, "rollDice")
        // Clique duplo e duas abas de Ana junto com Bia.
        const saved = await Promise.all([
            commitRoll(t.scope, who("ana"), ana),
            commitRoll(t.scope, who("ana"), ana),
            commitRoll(t.scope, who("bia"), bia),
        ])
        expect(saved[0].entry).toEqual(saved[1].entry)
        expect(saved.filter((s) => s.repeated)).toHaveLength(1)
        expect(draw).toHaveBeenCalledTimes(2)
        expect(await rolls()).toBe(2)
        expect(saved[0].entry).toMatchObject({ label: "Percepção", author: { name: "Lia", memberId: t.members.ana }, result: { mode: "advantage", modifier: 2 } })
        const [all] = await list("gm")
        expect(all.revision).toBe(3)
        expect(all.targets.map((x) => [x.status, x.success])).toEqual([
            ["done", false],
            ["done", false],
        ])
        const [mine] = await list("ana")
        expect(mine.targets[0].result).toEqual(saved[0].entry)
        expect(mine.targets[0]).not.toHaveProperty("success")
        // A revisão do jogador conta só a própria resposta.
        expect(mine.revision).toBe(2)
    })
    it("recupera a confirmação perdida depois da troca de cena com o resultado original", async () => {
        const check = await open()
        const input = await answerOf("ana", check)
        const first = await commitRoll(t.scope, who("ana"), input)
        const sceneId = oid()
        await CampaignModel.updateOne({ _id: t.scope.id }, { "table.version": 2, "table.activeScene.sceneId": sceneId })
        const moved = { ...t.scope, version: 2, sceneId }
        expect(await commitRoll(moved, who("ana"), input)).toMatchObject({ repeated: true, entry: first.entry })
        // O pedido aberto também sobrevive à troca.
        expect((await commitRoll(moved, who("bia"), await answerOf("bia", check))).repeated).toBe(false)
        expect(await rolls()).toBe(2)
    })
    it("não aceita o alvo de outro jogador nem fórmula enviada pelo cliente", async () => {
        const check = await open()
        const input = await answerOf("ana", check)
        await expect(commitRoll(t.scope, who("bia"), input)).rejects.toMatchObject({ status: 409 })
        await expect(commitRoll(t.scope, gm, input)).rejects.toMatchObject({ status: 409 })
        await expect(commitRoll(t.scope, who("ana"), { ...input, mode: "advantage" })).rejects.toThrow()
        expect(await rolls()).toBe(0)
    })
    it("reverte a rolagem quando o pedido não pôde ser concluído", async () => {
        const check = await open()
        const input = await answerOf("ana", check)
        vi.spyOn(CheckRequests.prototype, "save").mockRejectedValueOnce(Error("falha"))
        await expect(commitRoll(t.scope, who("ana"), input)).rejects.toThrow("falha")
        expect(await rolls()).toBe(0)
        expect((await list("ana"))[0].targets[0].status).toBe("pending")
        await commitRoll(t.scope, who("ana"), input)
        expect(await rolls()).toBe(1)
    })
    it("às cegas: o mestre vê o resultado e o jogador só sabe que foi registrado", async () => {
        const check = await open({ visibility: "secret", showDc: true })
        const input = await answerOf("ana", check)
        const { entry, visibility } = await commitRoll(t.scope, who("ana"), input)
        expect(visibility).toBe("secret")
        const [mine] = await list("ana")
        expect(mine.targets[0]).toEqual({ operation: input.operation, memberId: t.members.ana, name: "Lia", status: "done" })
        expect((await list("gm"))[0].targets[0]).toMatchObject({ result: { visibility: "secret", result: { total: entry.result.total } }, success: false })
        m.actor.mockResolvedValue(who("ana"))
        const found = await lookupRoute(new NextRequest("http://localhost"), { params: Promise.resolve({ id: t.scope.id, operationId: input.operation }) })
        expect((await found.json()).data).toEqual({ entry: null, recorded: true })
    })
    it("privado: só o mestre e quem rolou leem", async () => {
        const check = await open({ visibility: "private" })
        await commitRoll(t.scope, who("ana"), await answerOf("ana", check))
        const read = async (user: string) => {
            m.actor.mockResolvedValue(who(user))
            return (await (await historyRoute(new NextRequest("http://localhost"), { params: Promise.resolve({ id: t.scope.id }) })).json()).data.items.length
        }
        expect([await read("gm"), await read("ana"), await read("bia")]).toEqual([1, 1, 0])
    })
    it("a dificuldade secreta não aparece em nenhum texto entregue ao jogador, na rolagem ou na auditoria", async () => {
        const draw = engine.rollDice
        vi.spyOn(engine, "rollDice").mockImplementation((input) => draw(input, { randomInt: () => 10 }))
        const check = await open()
        await commitRoll(t.scope, who("ana"), await answerOf("ana", check))
        const view = (await checkViews(t.scope.id, { _id: check }))({ memberId: t.members.ana, owner: false })
        const row = await DiceRolls.findOne({ check }).lean()
        for (const text of [view, await list("ana"), row, m.audit.mock.calls]) expect(JSON.stringify(text)).not.toMatch(leak)
        expect(JSON.stringify([view, await list("ana")])).not.toContain("success")
        expect(JSON.stringify(m.audit.mock.calls)).not.toContain('"total"')
        expect(JSON.stringify(await list("gm"))).toMatch(leak)
    })
})
describe("cancelar", () => {
    it("cancela um alvo ou todos e preserva quem já respondeu", async () => {
        const check = await open()
        const ana = await answerOf("ana", check),
            bia = await answerOf("bia", check)
        await commitRoll(t.scope, who("ana"), ana)
        await expect(cancelCheck(t.scope, who("ana"), { operation: uuid(), check })).rejects.toMatchObject({ status: 403 })
        expect(await cancelCheck(t.scope, gm, { operation: uuid(), check, target: ana.operation })).toMatchObject({ members: [] })
        expect(await cancelCheck(t.scope, gm, { operation: uuid(), check })).toMatchObject({ members: [t.members.bia] })
        expect((await list("gm"))[0].targets.map((x) => x.status)).toEqual(["done", "cancelled"])
        await expect(commitRoll(t.scope, who("bia"), bia)).rejects.toMatchObject({ status: 409 })
        expect(await rolls()).toBe(1)
    })
    it("em disputa com a resposta, vale só uma das duas", async () => {
        for (let i = 0; i < 6; i++) {
            const check = await open({ characters: [t.heroes.ana] })
            const input = await answerOf("ana", check)
            const before = await rolls()
            const [answered, cancelled] = await Promise.allSettled([
                commitRoll(t.scope, who("ana"), input),
                cancelCheck(t.scope, gm, { operation: uuid(), check }),
            ])
            const won = answered.status === "fulfilled"
            expect(cancelled.status).toBe("fulfilled")
            expect((await rolls()) - before).toBe(won ? 1 : 0)
            expect((await list("gm"))[0].targets[0].status).toBe(won ? "done" : "cancelled")
        }
    })
    it("jogador removido ou ficha desativada aparece como cancelado e não responde", async () => {
        const check = await open()
        const bia = await answerOf("bia", check),
            ana = await answerOf("ana", check)
        await Characters.updateOne({ _id: t.heroes.ana }, { active: false })
        await expect(commitRoll(t.scope, who("ana"), ana)).rejects.toMatchObject({ status: 409 })
        await MemberModel.updateOne({ _id: t.members.bia }, { status: "removed" })
        await expect(commitRoll(t.scope, who("bia"), bia)).rejects.toMatchObject({ status: 404 })
        expect((await list("gm"))[0].targets.map((x) => x.status)).toEqual(["cancelled", "cancelled"])
        expect(await list("bia")).toBeUndefined()
        expect(await rolls()).toBe(0)
    })
})
