import mongoose from "mongoose"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { JournalEntries, type JournalEntryDoc } from "@/features/campaigns/models/journal"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { playNotes, plays } from "@/features/campaigns/models/plays"
import { Characters } from "@/features/campaigns/models/preparation"
import { rewardMoves, rewards } from "@/features/campaigns/models/rewards"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import type { RewardsDto } from "@/features/campaigns/rewards/dto"
import { noCoins } from "@/features/campaigns/rewards/rules"
import { removeMember } from "@/features/campaigns/server/members"
import { playsRoute } from "@/features/campaigns/server/plays/route"
import { rewardsRoute } from "@/features/campaigns/server/rewards/route"
import { emptyBlock } from "@/features/campaigns/session-prep/types"
import { add, P, plan } from "../plan/build"
import { addCharacter, addEntry, caller, link, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, state, U } from "../world/mocks"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values(U) }))

const S = P("Descida")
const CHEST = P("bau")
const [GEM, SWORD, FAVOR, LETTER] = [P("gema"), P("espada"), P("favor"), P("carta")]
const gp = (value: number) => ({ ...noCoins(), gp: value })
const api = caller("rewards", rewardsRoute as unknown as Handler)
const playApi = caller("plays", playsRoute as unknown as Handler)
const list = () => read(api(`?session=${S}`)) as Promise<RewardsDto>
const send = (path: string, body: unknown, rev: number, status = 200, over: { operation?: string; as?: string; campaign?: string } = {}) =>
    read(api(`${CHEST}/${path}?session=${S}`, "POST", body, { rev, ...over }), status) as Promise<RewardsDto & { code: string; error: string }>
const share = (characterId: string, items: [string, number][], coins: ReturnType<typeof noCoins> | null = null) => ({ characterId, items: items.map(([id, count]) => ({ id, count })), coins })
const sheet = async (id: string) => (await Characters.findById(id).lean())!
const line = (dto: RewardsDto, id: string) => dto.rewards[0]!.lines.find((row) => row.id === id)!
const holders = (dto: RewardsDto, id: string) => line(dto, id).holders.map((row) => [row.name, row.count, row.coins?.gp ?? null])
const edit = (set: Record<string, unknown>) => sessionBlocks().updateOne({ _id: CHEST }, { $set: set })

setupWorld()
let ana = "", bruno = ""
beforeEach(async () => {
    await Promise.all([plays().deleteMany({}), playNotes().deleteMany({}), rewards().deleteMany({}), rewardMoves().deleteMany({}), sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), sessionVersions().deleteMany({}), CampaignPlans.deleteMany({})])
    await CampaignPlans.create({ campaignId: world.id, ...plan(add("A cripta", "chapter"), add("Descida", "session", "A cripta"), add("Altar", "scene", "Descida")), revision: 1, editedAt: new Date(), updatedBy: U.gm })
    const content = {
        ...emptyBlock("reward", "O baú"),
        items: [
            { id: GEM, name: "Gema", ref: null, count: 3, type: "treasure" },
            { id: SWORD, name: "Espada do duque", ref: null, count: 1, type: "special" },
            { id: FAVOR, name: "Favor do barão", ref: null, count: 1, type: "narrative" },
            { id: LETTER, name: "Carta", ref: null, count: 1, type: "document" },
        ],
        coins: gp(10),
    }
    await sessionBlocks().insertOne({ _id: CHEST, campaignId: world.id, sessionId: S, sceneId: P("Altar"), order: 0, content, trace: [], alerts: [], edited: true, locked: false, removed: false, suggestion: null, revision: 1, updatedAt: 1 } as never)
    const [a, b] = await Promise.all([addCharacter("Ana"), addCharacter("Bruno")])
    ana = a._id
    bruno = b._id
    await Characters.updateOne({ _id: ana }, { $set: { memberId: world.a } })
    await Characters.updateOne({ _id: bruno }, { $set: { memberId: world.b } })
    vi.clearAllMocks()
})

describe("entregar", () => {
    it("põe itens e moedas na ficha, registra quem tem e deixa o documento para ser revelado", async () => {
        const before = await list()
        expect(before.rewards[0]!.lines.map((row) => row.id)).toEqual([GEM, SWORD, FAVOR, "coins"])
        const after = await send("deliver", { shares: [share(ana, [[GEM, 2], [SWORD, 1], [FAVOR, 1]], gp(4)), share(bruno, [[GEM, 1], [FAVOR, 1]], gp(3))] }, 0)
        const [own, other] = [await sheet(ana), await sheet(bruno)]
        expect(own.items.map((row) => [row.name, row.quantity])).toEqual([["<p>Gema</p>", 2], ["<p>Espada do duque</p>", 1]])
        expect(other.items.map((row) => [row.name, row.quantity])).toEqual([["<p>Gema</p>", 1]])
        expect([own.sheet.coins?.gp, other.sheet.coins?.gp]).toEqual([4, 3])
        expect(line(after, "coins").remaining.coins).toEqual(gp(3))
        expect(line(after, GEM).remaining.count).toBe(0)
        expect(holders(after, FAVOR)).toEqual([["Ana", 1, null], ["Bruno", 1, null]])
        expect(after.moves).toHaveLength(1)
        // O aviso ao jogador não diz o que ele recebeu.
        const told = publish.mock.calls.filter(([, event]) => event === "campaigns.rewards.received")
        expect(told).toHaveLength(1)
        expect(told[0]![2]).toEqual({ campaignId: world.id })
        expect(JSON.stringify(publish.mock.calls)).not.toMatch(/Gema|Espada|Favor|baú/)
        expect(JSON.stringify(audit.mock.calls)).not.toMatch(/Gema|Espada|Favor|baú/)
    })

    it("repetir o pedido não entrega de novo", async () => {
        const operation = op()
        const body = { shares: [share(ana, [[SWORD, 1]], gp(10))] }
        await send("deliver", body, 0, 200, { operation })
        const again = await send("deliver", body, 0, 200, { operation })
        expect((await sheet(ana)).items).toHaveLength(1)
        expect((await sheet(ana)).sheet.coins?.gp).toBe(10)
        expect(again.moves).toHaveLength(1)
    })

    it("dois pedidos ao mesmo tempo deixam um dono só, e o segundo lê com quem está", async () => {
        const answers = await Promise.all([ana, bruno].map((id) => api(`${CHEST}/deliver?session=${S}`, "POST", { shares: [share(id, [[SWORD, 1]])] }, { rev: 0 })))
        expect(answers.map((answer) => answer.status).sort()).toEqual([200, 409])
        const swords = (await Promise.all([ana, bruno].map(sheet))).flatMap((row) => row.items)
        expect(swords).toHaveLength(1)
        const late = await send("deliver", { shares: [share(bruno, [[SWORD, 1]])] }, 1, 409)
        expect(late.code).toBe("REWARD_TAKEN")
        expect(late.error).toMatch(/Está com (Ana|Bruno)/)
    })

    it("recusa mais do que há, mesmo repartido, e não grava nada pela metade", async () => {
        await send("deliver", { shares: [share(ana, [[GEM, 2]], gp(5)), share(bruno, [[GEM, 2]], gp(5))] }, 0, 409)
        await send("deliver", { shares: [share(ana, [[GEM, 1]], gp(11))] }, 0, 409)
        expect((await sheet(ana)).items).toHaveLength(0)
        expect(await rewards().countDocuments({})).toBe(0)
        expect(await rewardMoves().countDocuments({})).toBe(0)
    })

    it("uma falha no meio desfaz ficha, posse e lançamento", async () => {
        // O banco recusa o lançamento, que é gravado depois da ficha.
        const validator = (rule: object) => mongoose.connection.db!.command({ collMod: rewardMoves().collectionName, validator: rule })
        await validator({ title: "nunca" })
        await send("deliver", { shares: [share(ana, [[GEM, 1]], gp(1))] }, 0, 502).finally(() => validator({}))
        expect((await sheet(ana)).items).toHaveLength(0)
        expect((await sheet(ana)).sheet.coins?.gp ?? 0).toBe(0)
        expect(await rewards().countDocuments({})).toBe(0)
    })

    it("o nome que vai para a ficha pode dizer menos que o do roteiro", async () => {
        await send("deliver", { shares: [share(ana, [[SWORD, 1]])], names: { [SWORD]: "Espada antiga" } }, 0)
        expect((await sheet(ana)).items[0]!.name).toBe("<p>Espada antiga</p>")
    })

    it("personagem que saiu da mesa não recebe", async () => {
        await Characters.updateOne({ _id: bruno }, { $set: { active: false } })
        expect((await send("deliver", { shares: [share(bruno, [[GEM, 1]])] }, 0, 409)).code).toBe("CHARACTER_GONE")
    })
})

describe("quem saiu da campanha", () => {
    // Sair não desativa a ficha: ela continua ativa em todos os casos.
    const leave = () => MemberModel.updateOne({ _id: world.b }, { $set: { status: "removed" } })
    it("some da lista e não recebe por entrega nem por transferência, mesmo só no registro", async () => {
        await send("deliver", { shares: [share(ana, [[SWORD, 1]])] }, 0)
        await leave()
        expect((await list()).party.map((row) => row.name)).toEqual(["Ana"])
        expect((await send("deliver", { shares: [share(bruno, [[GEM, 1]])] }, 1, 409)).code).toBe("CHARACTER_GONE")
        const move = { lineId: SWORD, from: ana, to: bruno, count: 1, coins: null }
        for (const recordOnly of [false, true]) expect((await send("transfer", { ...move, recordOnly }, 1, 409)).code).toBe("CHARACTER_GONE")
        expect((await sheet(bruno)).items).toHaveLength(0)
        expect((await sheet(ana)).items).toHaveLength(1)
    })
    /** A saída é confirmada depois que a entrega já leu a campanha e antes de ela conferir quem recebe. */
    const leaveMidway = () => {
        const find = Characters.find.bind(Characters)
        return vi.spyOn(Characters, "find").mockImplementationOnce(((...args: Parameters<typeof find>) => {
            const query = find(...args)
            const exec = query.exec.bind(query)
            query.exec = async () => {
                const rows = await exec()
                await removeMember(world.id, U.gm, world.b)
                return rows
            }
            return query
        }) as never)
    }
    it("sair no meio da entrega ou da transferência não deixa nada na ficha, na posse nem no histórico", async () => {
        const first = leaveMidway()
        expect((await send("deliver", { shares: [share(bruno, [[SWORD, 1]])] }, 0, 409)).code).toBe("CHARACTER_GONE")
        first.mockRestore()
        expect(await MemberModel.findById(world.b).lean()).toMatchObject({ status: "removed" })
        expect((await sheet(bruno)).items).toHaveLength(0)
        expect([await rewards().countDocuments({}), await rewardMoves().countDocuments({})]).toEqual([0, 0])

        await MemberModel.updateOne({ _id: world.b }, { $set: { status: "joined" } })
        await send("deliver", { shares: [share(ana, [[SWORD, 1]])] }, 0)
        const second = leaveMidway()
        expect((await send("transfer", { lineId: SWORD, from: ana, to: bruno, count: 1, coins: null }, 1, 409)).code).toBe("CHARACTER_GONE")
        second.mockRestore()
        expect([(await sheet(ana)).items.length, (await sheet(bruno)).items.length]).toEqual([1, 0])
        const now = await list()
        expect(holders(now, SWORD)).toEqual([["Ana", 1, null]])
        expect(now.moves).toHaveLength(1)
        // Segurar o vínculo não deixa rastro nele.
        expect(await MemberModel.collection.countDocuments({ hold: { $exists: true } })).toBe(0)
    })
    it("desfazer a transferência devolve à ficha de quem saiu, e dali o prêmio ainda pode ser passado", async () => {
        await send("deliver", { shares: [share(bruno, [[SWORD, 1]], gp(4))] }, 0)
        await leave()
        await send("transfer", { lineId: SWORD, from: bruno, to: ana, count: 1, coins: null }, 1)
        const moved = await send("transfer", { lineId: "coins", from: bruno, to: ana, count: null, coins: gp(4) }, 2)
        expect(moved.moves.slice(0, 2).map((move) => move.changes[0]!.fromLeft)).toEqual([true, true])
        const [coins, sword] = ["coins", SWORD].map((id) => moved.moves.find((move) => move.kind === "transfer" && move.changes[0]!.lineId === id)!.id)
        await send(`undo/${sword}`, {}, 3)
        const back = await send(`undo/${coins}`, {}, 4)
        expect(holders(back, SWORD)).toEqual([["Bruno", 1, null]])
        expect([(await sheet(ana)).items.length, (await sheet(bruno)).items.length]).toEqual([0, 1])
        expect([(await sheet(ana)).sheet.coins?.gp, (await sheet(bruno)).sheet.coins?.gp]).toEqual([0, 4])
        await send("transfer", { lineId: SWORD, from: bruno, to: ana, count: 1, coins: null }, 5)
        expect((await sheet(ana)).items).toHaveLength(1)
    })
    it("se a ficha de antes saiu da mesa, desfazer oferece corrigir só o registro", async () => {
        await send("deliver", { shares: [share(bruno, [[SWORD, 1]])] }, 0)
        await leave()
        const moved = await send("transfer", { lineId: SWORD, from: bruno, to: ana, count: 1, coins: null }, 1)
        await Characters.updateOne({ _id: bruno }, { $set: { active: false } })
        expect((await send(`undo/${moved.moves[0]!.id}`, {}, 2, 409)).code).toBe("SHEET_SHORT")
        expect((await sheet(ana)).items).toHaveLength(1)
        expect(holders(await send(`undo/${moved.moves[0]!.id}`, { recordOnly: true }, 2), SWORD)).toEqual([["Bruno", 1, null]])
    })
    it("o que ele já tinha ainda pode ser passado a outro", async () => {
        await send("deliver", { shares: [share(bruno, [[SWORD, 1]])] }, 0)
        await leave()
        const moved = await send("transfer", { lineId: SWORD, from: bruno, to: ana, count: 1, coins: null }, 1)
        expect(holders(moved, SWORD)).toEqual([["Ana", 1, null]])
        expect((await sheet(bruno)).items).toHaveLength(0)
    })
})

describe("transferir e desfazer", () => {
    it("mudar o tipo depois de entregar abre outra linha, e desfazer ainda tira o item da ficha", async () => {
        const first = await send("deliver", { shares: [share(ana, [[SWORD, 1]])] }, 0)
        await edit({ "content.items.1.type": "narrative" })
        const promised = (await list()).rewards[0]!.lines.find((row) => row.name === "Espada do duque" && row.type === "narrative")!
        expect(promised.id).not.toBe(SWORD)
        expect(promised.holders).toEqual([])
        const second = await send("deliver", { shares: [share(bruno, [[promised.id, 1]])] }, 1)
        expect(holders(second, SWORD)).toEqual([["Ana", 1, null]])
        expect(holders(second, promised.id)).toEqual([["Bruno", 1, null]])
        expect((await sheet(bruno)).items).toHaveLength(0)
        const undone = await send(`undo/${first.moves[0]!.id}`, {}, 2)
        expect((await sheet(ana)).items).toHaveLength(0)
        expect(holders(undone, promised.id)).toEqual([["Bruno", 1, null]])
        // De volta a item, é a mesma linha de antes: há uma espada só.
        await edit({ "content.items.1.type": "special" })
        expect(line(await list(), SWORD).remaining.count).toBe(1)
        await send("deliver", { shares: [share(ana, [[SWORD, 1]])] }, 3)
        expect((await send("deliver", { shares: [share(bruno, [[SWORD, 1]])] }, 4, 409)).code).toBe("REWARD_TAKEN")
        expect((await sheet(ana)).items).toHaveLength(1)
    })

    it("leva a mesma linha da ficha, e desfazer volta uma passagem por vez", async () => {
        const first = await send("deliver", { shares: [share(ana, [[SWORD, 1]], gp(6))] }, 0)
        await Characters.updateOne({ _id: ana, "items.name": "<p>Espada do duque</p>" }, { $set: { "items.$.notes": "Gravada" } })
        const moved = await send("transfer", { lineId: SWORD, from: ana, to: bruno, count: 1, coins: null }, 1)
        expect(holders(moved, SWORD)).toEqual([["Bruno", 1, null]])
        expect((await sheet(ana)).items).toHaveLength(0)
        expect((await sheet(bruno)).items[0]).toMatchObject({ name: "<p>Espada do duque</p>", notes: "Gravada", quantity: 1 })
        // A entrega só volta depois da transferência.
        expect((await send(`undo/${first.moves[0]!.id}`, {}, 2, 409)).code).toBe("REWARD_MOVED")
        const back = await send(`undo/${moved.moves[0]!.id}`, {}, 2)
        expect(holders(back, SWORD)).toEqual([["Ana", 1, null]])
        expect((await send(`undo/${moved.moves[0]!.id}`, {}, 3, 409)).code).toBe("REWARD_UNDONE")
        const clean = await send(`undo/${first.moves[0]!.id}`, {}, 3)
        expect(line(clean, SWORD).holders).toEqual([])
        expect((await sheet(ana)).items).toHaveLength(0)
        expect((await sheet(ana)).sheet.coins?.gp).toBe(0)
        // Nada some do histórico.
        expect(clean.moves).toHaveLength(4)
    })

    it("o que o jogador gastou ou apagou não é inventado: só o registro muda, se o mestre pedir", async () => {
        await send("deliver", { shares: [share(ana, [[SWORD, 1]], gp(10))] }, 0)
        await Characters.updateOne({ _id: ana }, { $set: { "sheet.coins.gp": 4, items: [] } })
        const coins = { lineId: "coins", from: ana, to: bruno, count: null, coins: gp(10) }
        expect((await send("transfer", coins, 1, 409)).code).toBe("SHEET_SHORT")
        expect((await send("transfer", { lineId: SWORD, from: ana, to: bruno, count: 1, coins: null }, 1, 409)).code).toBe("SHEET_SHORT")
        const fixed = await send("transfer", { ...coins, recordOnly: true }, 1)
        expect(holders(fixed, "coins")).toEqual([["Bruno", 0, 10]])
        expect((await sheet(ana)).sheet.coins?.gp).toBe(4)
        expect((await sheet(bruno)).sheet.coins?.gp ?? 0).toBe(0)
    })

    it("a edição do jogador no meio da entrega não se perde", async () => {
        await Characters.updateOne({ _id: ana }, { $set: { "sheet.coins.gp": 7 }, $inc: { revision: 1 } })
        await send("deliver", { shares: [share(ana, [], gp(5))] }, 0)
        expect((await sheet(ana)).sheet.coins?.gp).toBe(12)
    })
})

describe("histórico", () => {
    it("com a partida aberta a entrega vira um fato, e desfazer o retira", async () => {
        await read(playApi("", "POST", { sessionId: S }), 201)
        const done = await send("deliver", { shares: [share(ana, [[SWORD, 1]], gp(5))] }, 0)
        expect(done.playing).toBe(true)
        const [note] = await playNotes().find({}).toArray()
        expect(note).toMatchObject({ kind: "fact", text: "Ana recebeu: 1× Espada do duque, 5 PO (O baú).", removedAt: null })
        await send(`undo/${done.moves[0]!.id}`, {}, 1)
        expect((await playNotes().findOne({ _id: note!._id }))!.removedAt).toEqual(expect.any(Number))
    })

    it("o prêmio de outra sessão não entra no Registro da partida em andamento", async () => {
        const other = P("Outra noite")
        await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { nodes: plan(add("A cripta", "chapter"), add("Descida", "session", "A cripta"), add("Altar", "scene", "Descida"), add("Outra noite", "session", "A cripta")).nodes } })
        await read(playApi("", "POST", { sessionId: other }), 201)
        await send("deliver", { shares: [share(ana, [[SWORD, 1]])] }, 0)
        const moved = await send("transfer", { lineId: SWORD, from: ana, to: bruno, count: 1, coins: null }, 1)
        expect(moved.playing).toBe(false)
        expect(moved.moves).toHaveLength(2)
        expect(await playNotes().countDocuments({})).toBe(0)
    })

    it("sem partida, vale e não cria fato", async () => {
        await send("deliver", { shares: [share(ana, [[SWORD, 1]])] }, 0)
        expect(await playNotes().countDocuments({})).toBe(0)
    })

    it("o registro do item passa a dizer com quem está, sem mudar quem o vê", async () => {
        const hero = await addEntry({ kind: "character", title: "Ana, a ladina" })
        await read(link("character", ana, { id: hero.id, revision: hero.revision }), 201)
        const item = await addEntry({ kind: "item", title: "Espada do duque" })
        await edit({ "content.items.1.ref": { type: "entry", id: item.id } })
        const done = await send("deliver", { shares: [share(ana, [[SWORD, 1]])] }, 0)
        const entry = () => JournalEntries.findById(item.id).lean<JournalEntryDoc>()
        expect((await entry())!.draft.details?.holder).toBe(hero.id)
        expect((await entry())!.visibility.mode).toBe("master")
        await send(`undo/${done.moves[0]!.id}`, {}, 1)
        expect((await entry())!.draft.details?.holder ?? null).toBeNull()
    })

    it("trocar o registro ligado não deixa o antigo dizendo que ainda está com alguém", async () => {
        const hero = await addEntry({ kind: "character", title: "Ana, a ladina" })
        await read(link("character", ana, { id: hero.id, revision: hero.revision }), 201)
        const [old, other] = [await addEntry({ kind: "item", title: "Gema vermelha" }), await addEntry({ kind: "item", title: "Gema azul" })]
        const holder = async (id: string) => (await JournalEntries.findById(id).lean<JournalEntryDoc>())!.draft.details?.holder ?? null
        await edit({ "content.items.0.ref": { type: "entry", id: old.id } })
        const first = await send("deliver", { shares: [share(ana, [[GEM, 1]])] }, 0)
        await edit({ "content.items.0.ref": { type: "entry", id: other.id } })
        const second = await send("deliver", { shares: [share(ana, [[GEM, 1]])] }, 1)
        expect([await holder(old.id), await holder(other.id)]).toEqual([hero.id, null])
        await send(`undo/${second.moves[0]!.id}`, {}, 2)
        await send(`undo/${first.moves[0]!.id}`, {}, 3)
        expect([await holder(old.id), await holder(other.id)]).toEqual([null, null])
        // Sem ninguém com ela, vale o registro novo.
        await send("deliver", { shares: [share(ana, [[GEM, 1]])] }, 4)
        expect([await holder(old.id), await holder(other.id)]).toEqual([null, hero.id])
    })

    it("o prêmio entregue continua à vista quando sai do roteiro", async () => {
        await send("deliver", { shares: [share(ana, [[SWORD, 1]])] }, 0)
        await edit({ removed: true })
        const dto = await list()
        expect(dto.rewards).toMatchObject([{ gone: true, lines: [{ id: SWORD, total: null }] }])
    })
})

describe("acesso", () => {
    it("jogador, outra campanha, campanha arquivada e usuário simulado são recusados", async () => {
        const body = { shares: [share(ana, [[SWORD, 1]])] }
        for (const as of [U.A, U.admin]) {
            expect((await api(`?session=${S}`, "GET", undefined, { as })).status).toBeGreaterThanOrEqual(403)
            expect((await api(`${CHEST}/deliver?session=${S}`, "POST", body, { as, rev: 0 })).status).toBeGreaterThanOrEqual(403)
        }
        await send("deliver", body, 0, 404, { campaign: world.other })
        state.realUserId = U.admin
        await send("deliver", body, 0, 404)
        state.realUserId = undefined
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        expect((await api(`${CHEST}/deliver?session=${S}`, "POST", body, { rev: 0 })).status).toBeGreaterThanOrEqual(400)
        expect((await list()).canEdit).toBe(false)
        expect((await sheet(ana)).items).toHaveLength(0)
    })
})
