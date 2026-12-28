import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { NextRequest } from "next/server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { ensureCampaignIndexes } from "@/lib/db/migrations/ensure-campaign-indexes"
import { journalRoute } from "@/features/campaigns/server/journal/route"
import { seedPlayers } from "../accounts"
import { CAMPAIGN_EVENTS } from "@/features/campaigns/constants"
import { campaignsUserChannel } from "@/lib/pusher/channel-names"

const U = vi.hoisted(() => ({ gm: "a00000000000000000000001", A: "a00000000000000000000002", B: "a00000000000000000000003", admin: "a00000000000000000000009" }))
const m = vi.hoisted(() => ({
    user: U.gm,
    permissions: ["campaigns.play"] as string[],
    realUserId: undefined as string | undefined,
    publish: vi.fn(),
    audit: vi.fn(),
    read: vi.fn(),
    copy: vi.fn(async (_from: string, _to: string) => undefined),
    remove: vi.fn(async (_key: string) => undefined),
}))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/features/auth/server/actor", () => ({
    requirePermissionActor: async (key: string) => {
        expect(key).toBe("campaigns.play")
        return { id: m.user, name: m.user, role: "user", permissions: m.permissions, realUserId: m.realUserId }
    },
}))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/lib/storage/s3", () => ({ getFileObject: m.read, uploadFile: vi.fn(), deleteFile: m.remove, copyFile: m.copy }))

let db: MongoMemoryReplSet
let id: string, other: string, a: string

beforeAll(async () => {
    db = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(db.getUri())
    await ensureCampaignIndexes()
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await db.stop()
})

beforeEach(async () => {
    vi.clearAllMocks()
    m.user = U.gm
    m.permissions = ["campaigns.play"]
    m.realUserId = undefined
    m.read.mockImplementation(async () => ({ contentType: "image/png", body: new Response(new Uint8Array([1, 2, 3])).body }))
    await seedPlayers([U.gm, U.A, U.B])
    id = String((await CampaignModel.create({ name: "Mesa", ownerId: U.gm }))._id)
    other = String((await CampaignModel.create({ name: "Outra", ownerId: U.gm }))._id)
    const members = await MemberModel.create(
        [U.gm, U.A, U.B].map((userId) => ({ userId, campaignId: id, role: userId === U.gm ? ("owner" as const) : ("player" as const), primaryColor: "#eeeeee" })),
    )
    await MemberModel.create({ userId: U.gm, campaignId: other, role: "owner", primaryColor: "#eeeeee" })
    a = String(members[1]._id)
})

interface Options {
    as?: string
    rev?: number
    operation?: string
    campaign?: string
}

async function call(path: string, method = "GET", body?: unknown, options: Options = {}) {
    m.user = options.as ?? U.gm
    const campaign = options.campaign ?? id
    const req = new NextRequest(`http://localhost/api/campaigns/${campaign}/journal/${path}`, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
        headers: { "Content-Type": "application/json", "If-Match": String(options.rev ?? 1), "X-Operation": options.operation ?? crypto.randomUUID() },
    })
    const params = { id: campaign, path: path.split("?")[0].split("/").filter(Boolean) }
    return journalRoute(req, { params: Promise.resolve(params) })
}

async function data(response: Promise<Response>, status = 200) {
    const res = await response
    const json = await res.json()
    expect(res.status, JSON.stringify(json)).toBe(status)
    return json.data
}

const entry = (over: Record<string, unknown> = {}) => ({ kind: "npc", title: "Dragão Vermelho", body: "Guardião da montanha.", visibility: { mode: "party", memberIds: [] }, ...over })

async function create(over: Record<string, unknown> = {}, options: Options = {}) {
    return data(call("entries", "POST", entry(over), options), 201) as Promise<{ id: string; revision: number }>
}

const search = (q: string, as: string, extra = "") => data(call(`search?q=${q}${extra}`, "GET", undefined, { as }))

describe("Busca e leitura pelo FAB", () => {
    it("conta só resultados autorizados e amplia o limite por grupo", async () => {
        for (let i = 0; i < 9; i++) await create({ title: `Pista ${i}`, body: "Dragão azul", visibility: { mode: "members", memberIds: [a] } })
        for (const as of [U.A, U.gm]) {
            const { entries } = await search("DRAGAO", as)
            expect(entries.hasMore).toBe(true)
            expect(entries.items).toHaveLength(8)
            expect(entries.items[0]).toMatchObject({ title: expect.stringMatching(/^Pista/), excerpt: "Dragão azul" })
            const all = await search("dragao", as, "&limit=16")
            expect(all.entries.items).toHaveLength(9)
            expect(all.entries.hasMore).toBe(false)
        }
        expect((await search("dragao", U.B)).entries).toEqual({ items: [], hasMore: false })
        for (const limit of ["", "0", "101", "1.5", "abc"]) expect((await call(`search?q=azul&limit=${limit}`)).status).toBe(400)
        for (const offset of ["-1", "1.5", "abc"]) expect((await call(`search?q=azul&offset=${offset}`)).status).toBe(400)
    })

    it("continua após 100 entradas visíveis sem repetir a primeira página", async () => {
        const first = await create()
        const source = await JournalEntries.findById(first.id).lean()
        await JournalEntries.collection.insertMany(Array.from({ length: 100 }, () => ({
            ...source, _id: new mongoose.Types.ObjectId(), operation: crypto.randomUUID(),
        })))
        const page = (await search("dragao", U.A, "&limit=100")).entries
        expect(page.items).toHaveLength(100)
        expect(page.hasMore).toBe(true)
        const last = (await search("dragao", U.A, "&offset=100")).entries
        expect(last.hasMore).toBe(false)
        expect(last.items).toHaveLength(1)
        expect(page.items).not.toContainEqual(last.items[0])
    })

    it("separa a publicação do rascunho e do apelido secreto", async () => {
        const created = await create({ aliases: [{ name: "Malvino", secret: true }] })
        await JournalEntries.updateOne({ _id: created.id }, { $set: { dirty: true, "draft.title": "Disfarce", "draft.search": "disfarce malvino" } })
        expect((await search("disfarce", U.gm)).entries.items[0].title).toBe("Disfarce")
        for (const q of ["disfarce", "malvino"]) expect((await search(q, U.A)).entries.items).toEqual([])
        expect((await search("dragao", U.A)).entries.items[0].title).toBe("Dragão Vermelho")
    })

    it("busca pelo corpo e revalida o compartilhamento no GET por id", async () => {
        const input = { title: "Diário pessoal", body: "Visão de um dragão", entryId: null, sharedWithMaster: false }
        const note = await data(call("notes", "POST", input, { as: U.A }), 201)
        const path = `notes/${note.id}`
        const read = (as: string) => call(path, "GET", undefined, { as })
        expect(await data(read(U.A))).toMatchObject({ title: input.title, body: input.body, entry: null, shared: false })
        expect((await search("dragao", U.A)).notes.items[0].excerpt).toContain("dragão")
        expect((await read(U.gm)).status).toBe(404)
        expect((await search("dragao", U.gm)).notes.items).toEqual([])
        await data(call(path, "PATCH", { ...input, sharedWithMaster: true }, { as: U.A }))
        expect((await search("dragao", U.gm)).notes.items[0].id).toBe(note.id)
        expect((await data(read(U.gm))).shared).toBe(true)
        expect((await read(U.B)).status).toBe(404)
        expect((await search("dragao", U.B)).notes).toEqual({ items: [], hasMore: false })
        m.publish.mockClear()
        await data(call(path, "PATCH", input, { as: U.A, rev: 2 }))
        expect(m.publish).toHaveBeenCalledWith([campaignsUserChannel(U.gm)], CAMPAIGN_EVENTS.journal, { campaignId: id, noteRevoked: true })
        expect(m.publish).toHaveBeenCalledWith([campaignsUserChannel(U.A)], CAMPAIGN_EVENTS.journal, { campaignId: id })
        expect((await read(U.gm)).status).toBe(404)
        expect((await call("notes/invalido")).status).toBe(404)
    })
})
