import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { DiceRolls } from "@/features/campaigns/models/dice-rolls"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { commitRoll, historyRoute, lookupRoute, rollPosition } from "@/features/campaigns/server/dice-rolls"
import { canReadRoll, publicRolls, readableRolls } from "@/features/campaigns/server/dice-access"
import { commitCombat } from "@/features/campaigns/server/combat"
import { snapshot } from "@/features/campaigns/server/combat-dto"
import type { Entry, Visibility } from "@/features/campaigns/dice/schema"
import { oid, tableFixture, uuid, who } from "./table-fixture"

const m = vi.hoisted(() => ({ audit: vi.fn(), actor: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: vi.fn(async () => {}) }))
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: m.actor }))
vi.mock("@/features/campaigns/server/dto", () => ({ userLabels: async () => new Map() }))
let db: MongoMemoryReplSet
let t: Awaited<ReturnType<typeof tableFixture>>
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
    vi.clearAllMocks()
    t = await tableFixture()
})
const roll = (extra: object = {}) => ({ operation: uuid(), terms: [{ dice: "d20", quantity: 1 }], mode: "normal", modifierParts: [], ...extra })
const secret = { to: { visibility: "secret" } }
async function history(user: string, search = "", extra: object = {}): Promise<{ items: Entry[]; more: boolean }> {
    m.actor.mockResolvedValue({ ...who(user), ...extra })
    const res = await historyRoute(new NextRequest("http://localhost/rolls" + search), { params: Promise.resolve({ id: t.scope.id }) })
    return (await res.json()).data
}
async function lookup(user: string, operationId: string) {
    m.actor.mockResolvedValue(who(user))
    const res = await lookupRoute(new NextRequest("http://localhost/rolls"), { params: Promise.resolve({ id: t.scope.id, operationId }) })
    return (await res.json()).data
}
const ids = (page: { items: Entry[] }) => page.items.map((i) => i.result.rollId)

describe("quem lê cada rolagem", () => {
    it("mestre lê tudo; o jogador, as públicas e as privadas em que participa; o perfil administrativo não muda isso", async () => {
        const send = async (user: string, to?: object) =>
            (await commitRoll(t.scope, who(user), roll(to ? { to } : {}))).entry.result.rollId
        const open = await send("ana"),
            ana = await send("ana", { visibility: "private" }),
            bia = await send("gm", { visibility: "private", member: t.members.bia }),
            hidden = await send("gm", { visibility: "secret" })
        expect(ids(await history("gm"))).toEqual([hidden, bia, ana, open])
        expect(ids(await history("ana"))).toEqual([ana, open])
        expect(ids(await history("bia"))).toEqual([bia, open])
        expect(ids(await history("bia", "", { permissions: ["*"] }))).toEqual([bia, open])
        const [fromMaster] = (await history("bia")).items
        expect(fromMaster).toMatchObject({ visibility: "private", with: t.members.bia })
        expect((await history("gm")).items.at(-1)).not.toHaveProperty("visibility")
        expect(JSON.stringify(await history("gm"))).not.toMatch(/readers|"check"/)
    })
    it("o filtro entra antes da paginação e `more` não denuncia itens ocultos", async () => {
        await commitRoll(t.scope, who("ana"), roll())
        for (let i = 0; i < 31; i++) await commitRoll(t.scope, who("gm"), roll(secret))
        for (const search of ["", "?after=0"]) {
            const page = await history("ana", search)
            expect(page.items).toHaveLength(1)
            expect(page.more).toBe(false)
        }
        expect((await history("gm")).more).toBe(true)
    })
    it.each([
        ["avança", [0, 500, 1000]],
        ["não anda", [0, 0, 0]],
        ["recua", [0, -5000, -4000]],
    ])("com o relógio que %s, rolagens restritas não mudam nenhum número que o jogador recebe", async (_, [first, middle, last]) => {
        const now = vi.spyOn(Date, "now")
        const start = 1_900_000_000_000
        /** Públicas antes e depois, com ou sem restritas no meio, numa campanha nova. */
        async function numbers(restricted: boolean) {
            t = await tableFixture()
            const bia = { memberId: t.members.bia, owner: false }
            const read = async () => ({
                revision: (await CampaignModel.findById(t.scope.id).lean())!.revision,
                cut: await rollPosition(t.scope.id, bia),
                history: (await history("bia")).items.map((i) => i.sequence),
                next: (await history("bia", "?after=2")).items.map((i) => i.sequence),
                previous: (await history("bia", "?before=2")).items.map((i) => i.sequence),
            })
            now.mockReturnValue(start + first)
            for (let i = 0; i < 2; i++) await commitRoll(t.scope, who("ana"), roll())
            const before = await read()
            now.mockReturnValue(start + middle)
            if (restricted)
                for (const to of [secret.to, secret.to, { visibility: "private", member: t.members.ana }]) await commitRoll(t.scope, who("gm"), roll({ to }))
            expect(await read()).toEqual(before)
            now.mockReturnValue(start + last)
            const input = roll()
            const saved = await commitRoll(t.scope, who("bia"), input)
            const after = await read()
            // Ao vivo, na consulta da operação e no histórico, a mesma posição.
            const live = await rollPosition(t.scope.id, bia, saved.order)
            expect((await lookup("bia", input.operation)).entry).toEqual({ sequence: live, ...saved.entry })
            expect((await history("bia")).items[0]).toEqual({ sequence: live, ...saved.entry })
            return { before, after, live }
        }
        try {
            const quiet = await numbers(false)
            expect(quiet).toMatchObject({ live: 3, after: { cut: 3, history: [3, 2, 1], next: [3], previous: [1] } })
            expect(await numbers(true)).toEqual(quiet)
            expect((await history("gm")).items.map((i) => i.sequence)).toEqual([6, 5, 4, 3, 2, 1])
        } finally {
            now.mockRestore()
        }
    })
    it("pagina por posição nas duas direções sem pular nem repetir, com restritas intercaladas", async () => {
        const mine: string[] = []
        for (let i = 0; i < 35; i++) {
            await commitRoll(t.scope, who("gm"), roll(secret))
            mine.push((await commitRoll(t.scope, who("ana"), roll())).entry.result.rollId)
        }
        const newest = await history("bia"),
            older = await history("bia", `?before=${newest.items.at(-1)!.sequence}`)
        expect([newest.more, older.more]).toEqual([true, false])
        expect([...ids(newest), ...ids(older)]).toEqual([...mine].reverse())
        const oldest = await history("bia", "?after=0"),
            newer = await history("bia", `?after=${oldest.items.at(-1)!.sequence}`)
        expect([oldest.more, newer.more]).toEqual([true, false])
        expect([...ids(oldest), ...ids(newer)]).toEqual(mine)
        for (const search of ["?after=35", "?after=99", "?before=1", "?before=0"]) expect(await history("bia", search)).toEqual({ items: [], more: false })
    })
    it("a ordem continua crescente no mesmo instante e depois das sequências antigas", async () => {
        const now = vi.spyOn(Date, "now").mockReturnValue(1_900_000_000_000)
        try {
            const old = await commitRoll(t.scope, who("ana"), roll())
            await DiceRolls.collection.updateOne({ rollId: old.entry.result.rollId }, { $set: { sequence: 7 } })
            const saved = await Promise.all([1, 2, 3].map(() => commitRoll(t.scope, who("ana"), roll())))
            const order = saved.map((s) => s.order)
            expect(new Set(order).size).toBe(3)
            expect(ids(await history("gm")).at(-1)).toBe(old.entry.result.rollId)
        } finally {
            now.mockRestore()
        }
    })
    it("registro antigo é público e valor desconhecido é negado, na consulta e ao vivo", async () => {
        const { entry } = await commitRoll(t.scope, who("ana"), roll())
        const reader = { memberId: t.members.bia, owner: false }
        const query = () => DiceRolls.countDocuments({ campaignId: t.scope.id, ...readableRolls(reader) })
        await DiceRolls.collection.updateOne({ rollId: entry.result.rollId }, { $unset: { visibility: 1 } })
        expect(await query()).toBe(1)
        expect(await DiceRolls.countDocuments({ campaignId: t.scope.id, ...publicRolls })).toBe(1)
        expect(canReadRoll({}, reader)).toBe(true)
        await DiceRolls.collection.updateOne({ rollId: entry.result.rollId }, { $set: { visibility: "outro", readers: [t.members.bia] } })
        expect(await query()).toBe(0)
        const row = { visibility: "outro" as Visibility, readers: [t.members.bia] }
        expect(canReadRoll(row, reader)).toBe(false)
        expect(canReadRoll(row, { memberId: t.members.gm, owner: true })).toBe(true)
    })
    it("quem saiu da campanha perde a rolagem privada", async () => {
        await commitRoll(t.scope, who("gm"), roll({ to: { visibility: "private", member: t.members.bia } }))
        await MemberModel.updateOne({ _id: t.members.bia }, { status: "removed" })
        expect(await history("bia")).toBeUndefined()
    })
})
describe("destino escolhido", () => {
    it("recusa o que o papel não permite, sem gravar nada", async () => {
        const denied: [string, object][] = [
            ["ana", { visibility: "secret" }],
            ["ana", { visibility: "private", member: t.members.bia }],
            ["gm", { visibility: "private" }],
            ["gm", { visibility: "private", member: t.members.gm }],
            ["gm", { visibility: "private", member: oid() }],
        ]
        for (const [user, to] of denied) await expect(commitRoll(t.scope, who(user), roll({ to }))).rejects.toMatchObject({ status: 400 })
        for (const to of [{ visibility: "todos" }, { visibility: "secret", readers: [t.members.bia] }])
            await expect(commitRoll(t.scope, who("gm"), roll({ to }))).rejects.toThrow()
        expect(await DiceRolls.countDocuments({ campaignId: t.scope.id })).toBe(0)
        expect(m.audit).not.toHaveBeenCalled()
    })
    it("faz parte da operação: a repetição mantém o destino e não aceita outro", async () => {
        const input = roll(secret)
        const saved = await commitRoll(t.scope, who("gm"), input)
        expect(await commitRoll(t.scope, who("gm"), input)).toMatchObject({ repeated: true, visibility: "secret", entry: saved.entry })
        await expect(commitRoll(t.scope, who("gm"), { ...input, to: undefined })).rejects.toMatchObject({ status: 409 })
        expect((await lookup("gm", input.operation)).entry).toEqual({ sequence: 1, ...saved.entry })
        expect((await lookup("ana", input.operation)).entry).toBeNull()
    })
    it("audita a rolagem secreta sem total, autor nem token", async () => {
        await commitRoll(t.scope, who("gm"), roll({ ...secret, as: oid() }))
        const { depois } = m.audit.mock.calls[0][0]
        expect(depois).toMatchObject({ visibility: "secret", as: undefined, author: undefined })
        expect(JSON.stringify(depois)).not.toMatch(/total|mestre/)
    })
    it("a criatura sem token público só rola em segredo e só pelo mestre", async () => {
        const input = (to?: object) => ({ operation: uuid(), key: t.goblin, revision: 1, mode: "normal", roll: "ability", choice: "dexterity", ...(to ? { to } : {}) })
        await expect(commitRoll(t.scope, who("gm"), input())).rejects.toMatchObject({ status: 400 })
        await expect(commitRoll(t.scope, who("gm"), input({ visibility: "private", member: t.members.ana }))).rejects.toMatchObject({ status: 400 })
        await expect(commitRoll(t.scope, who("ana"), input({ visibility: "secret" }))).rejects.toMatchObject({ status: 400 })
        const { entry } = await commitRoll(t.scope, who("gm"), input({ visibility: "secret" }))
        expect(entry).toMatchObject({ visibility: "secret", author: { name: "Goblin" }, result: { modifier: 2 } })
        expect(JSON.stringify(m.audit.mock.calls)).not.toContain("Goblin")
        expect(await history("ana")).toEqual({ items: [], more: false })
    })
    it("a iniciativa que entra na ordem é sempre pública", async () => {
        const key = `character:${t.heroes.ana}`
        await commitCombat(t.scope, who("gm"), { operation: uuid(), revision: 0, cmd: { action: "create" } })
        await commitCombat(t.scope, who("gm"), { operation: uuid(), revision: 1, cmd: { action: "add", key } })
        const { encounter } = await snapshot(t.scope.id, "gm")
        const input = { operation: uuid(), key, revision: 1, mode: "normal", roll: "initiative", encounter }
        await expect(commitRoll(t.scope, who("gm"), { ...input, ...secret })).rejects.toMatchObject({ status: 400 })
        const slot = async () => (await snapshot(t.scope.id, "gm")).actors.find((a) => a.key === key)!.initiative
        expect(await slot()).toBeNull()
        const { entry, visibility } = await commitRoll(t.scope, who("gm"), input)
        expect(visibility).toBe("public")
        expect(await slot()).toBe(entry.result.total)
    })
})
