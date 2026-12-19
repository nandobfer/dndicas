import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Characters, Npcs } from "@/features/campaigns/models/preparation"
import { ensureCampaignIndexes } from "@/lib/db/migrations/ensure-campaign-indexes"
import { CharacterSheet } from "@/features/character-sheets/models/character-sheet"
import { getSheetById, getSheetBySlug } from "@/features/character-sheets/api/character-sheets-service"
import { CharacterItem } from "@/features/character-sheets/models/character-item"
import { removeMember } from "@/features/campaigns/server/members"
import { GET as chars } from "@/app/api/campaigns/[id]/characters/[[...path]]/route"
import { GET as npcs } from "@/app/api/campaigns/[id]/npcs/[[...path]]/route"
import { UserNpcModel } from "@/features/monsters/models/user-npc"
import { MonsterModel } from "@/features/monsters/models/monster"
import { npcAccess } from "@/features/campaigns/server/npcs"
import { DomainError } from "@/lib/api/route"

const m = vi.hoisted(() => ({ audit: vi.fn(), publish: vi.fn(), upload: vi.fn(), erase: vi.fn(), copy: vi.fn() }))
const remote = vi.hoisted(() => vi.fn())
const resolveHost = vi.hoisted(() => vi.fn())
vi.mock("axios", () => ({ default: { get: remote, isAxiosError: () => false } }))
vi.mock("node:dns/promises", () => ({ lookup: resolveHost }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/core/database/db", () => ({ default: vi.fn() }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/lib/storage/s3", () => ({
    copyFile: m.copy,
    uploadFile: m.upload,
    deleteFile: m.erase,
    getFileObject: async (key: string) => ({ body: files.get(key) ?? "png", contentType: "image/png" }),
}))
vi.mock("@/features/auth/server/actor", () => ({
    requirePermissionActor: async (key: string) => {
        if (!user) throw new DomainError(401, "Entre")
        if (key !== "campaigns.play" || user === "blocked") throw new DomainError(403, "Sem acesso")
        return { id: user, permissions: ["*"] }
    },
}))
const files = new Map<string, Buffer>()
afterEach(() => {
    vi.unstubAllGlobals()
    files.clear()
})
let repl: MongoMemoryReplSet, id: string, player: string, other: string, user: string
beforeAll(async () => {
    repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(repl.getUri())
    await ensureCampaignIndexes()
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await repl?.stop()
}, 30000)
beforeEach(async () => {
    vi.clearAllMocks()
    resolveHost.mockResolvedValue({ address: "93.184.216.34", family: 4 })
    remote.mockReset()
    user = "master"
    id = String((await CampaignModel.create({ name: "Ilha", ownerId: user }))._id)
    const members = await MemberModel.create(
        ["master", "player", "other"].map((userId) => ({
            campaignId: id,
            userId,
            role: userId === "master" ? ("owner" as const) : ("player" as const),
            primaryColor: "#ffffff",
        })),
    )
    player = String(members[1]._id)
    other = String(members[2]._id)
})
async function call(route: typeof chars, path = "", method = "GET", data?: unknown, revision = 1, status = 200) {
    const response = await route(
        new NextRequest("http://localhost/api/campaigns/" + id + "/" + path, {
            method,
            headers: { "If-Match": String(revision) },
            body: data instanceof FormData ? data : JSON.stringify(data),
        }),
        { params: Promise.resolve({ id, path: path ? path.split("/") : [] }) },
    )
    if (response.headers.get("content-type") === "image/png") {
        expect(response.status).toBe(status)
        return response.text()
    }
    const result = await response.json()
    expect(response.status, JSON.stringify(result)).toBe(status)
    return result.data
}
const block = {
    name: "Goblin",
    description: "Um pequeno goblin",
    source: "Manual",
    size: "S",
    alignment: "CE",
    type: "humanoid",
    armorClass: "13",
    attributes: { constitution: 14 },
    hitPointsFormula: "2d6",
    challengeRating: "1/4",
} as const
it("aplica o wizard no agregado e não grava a subida em Minhas Fichas", async () => {
    const cls = await mongoose.connection.collection("characterclasses").insertOne({
        name: "Guerreiro",
        status: "active",
        hitDice: "d10",
        traits: [],
        subclasses: [],
        savingThrows: [],
        armorProficiencies: [],
        weaponProficiencies: [],
        spellcasting: false,
    })
    const sheet = { classRef: String(cls.insertedId), name: "Bia", level: 1, hpMax: 10, hpCurrent: 8, constitution: 10 }
    const a = await call(chars, "", "POST", { sheet, operation: crypto.randomUUID() })
    const path = a._id + "/level-up"
    expect((await call(chars, path)).options.targetLevel).toBe(2)
    await call(chars, path, "POST", { targetLevel: 2, hp: { method: "average" } })
    expect(await call(chars, a._id)).toMatchObject({ level: 2, hpMax: 15, hpCurrent: 13 })
    expect(await CharacterSheet.exists({ _id: a._id })).toBeNull()
}, 30000)
const add = (operation = crypto.randomUUID()) => call(npcs, "", "POST", { operation, sourceKind: "custom", statBlock: block, method: "roll" })
it("o cabeçalho do lobby consome temporários e cura como a mesa, com revisão", async () => {
    const sheet = { name: "Bia", hpCurrent: 15, hpMax: 25, hpTemp: 3 }
    const { _id } = await call(chars, "", "POST", { sheet, operation: crypto.randomUUID() })
    const path = `${_id}/hp`
    await call(chars, path, "PATCH", { action: "damage", amount: 7 })
    expect(await call(chars, _id)).toMatchObject({ hpCurrent: 11, hpTemp: 0 })
    await call(chars, path, "PATCH", { action: "damage", amount: 7 }, 1, 409)
    await call(chars, path, "PATCH", { action: "heal", amount: 5 }, 2)
    expect(await call(chars, _id)).toMatchObject({ hpCurrent: 16, hpTemp: 0 })
})
const control = (npc: string, memberId: string, revision = 1, edit = false, read = true) =>
    call(npcs, npc + "/control", "PUT", { memberId, permissions: { read, edit, move: true } }, revision)
it("exige Perfix e vínculo, inclusive com *", async () => {
    for (const route of [chars, npcs]) {
        user = ""
        await call(route, "", "GET", undefined, 1, 401)
        user = "blocked"
        await call(route, "", "GET", undefined, 1, 403)
        user = "admin"
        await call(route, "", "GET", undefined, 1, 404)
    }
})
it("cria só na campanha e mantém personagens distintos e revisões", async () => {
    user = "player"
    const body = { sheet: { name: "Bia" }, operation: crypto.randomUUID() }
    const [a, b] = await Promise.all([call(chars, "", "POST", body), call(chars, "", "POST", body)])
    expect(a._id).toBe(b._id)
    expect(m.audit).toHaveBeenCalledTimes(1)
    await call(chars, "", "POST", { ...body, operation: crypto.randomUUID() })
    expect(await call(chars)).toHaveLength(2)
    expect(await CharacterSheet.exists({ $or: [{ _id: a._id }, { slug: a.slug }] })).toBeNull()
    expect(await getSheetById(a._id)).toBeNull()
    expect(await getSheetBySlug(a.slug)).toBeNull()
    user = "other"
    await call(chars, a._id, "GET", undefined, 1, 404)
    user = "master"
    await call(chars, a._id, "PATCH", { experience: 100 })
    expect(m.audit).toHaveBeenLastCalledWith(expect.objectContaining({ userId: "master", entidadeId: a._id }))
    await call(chars, a._id, "PATCH", { experience: 200 }, 1, 409)
    const item = await call(chars, a._id + "/items", "POST", { name: "Escudo" }, 2)
    await call(chars, a._id + "/items/" + item._id, "PATCH", { equipped: true }, 3)
    await call(chars, a._id + "/spells", "POST", { name: "Luz" }, 4)
    expect(await call(chars, a._id)).toMatchObject({ experience: 100, items: [{ equipped: true }], spells: [{ name: "Luz" }] })
    await call(chars, a._id + "/level-up", "GET").then((result) => expect(result.unavailable).toMatch(/classe/))
})
it("reabre a cópia com a evolução, independente da origem e da segunda campanha", async () => {
    const source = await CharacterSheet.create({ slug: "original", userId: "player", name: "Original", level: 3, experience: 900 })
    const item = await CharacterItem.create({ sheetId: source._id, name: "Espada", quantity: 4 })
    const clone = (status = 200) => call(chars, "", "POST", { operation: crypto.randomUUID(), sourceSheetId: String(source._id) }, 1, status)
    await clone(404)
    user = "player"
    const a = await clone()
    expect(a.items[0]._id).not.toBe(String(item._id))
    expect((await clone())._id).toBe(a._id)
    await call(chars, a._id, "PATCH", { experience: 1200 })
    await call(chars, a._id, "DELETE", undefined, 2)
    expect((await clone()).experience).toBe(1200)
    user = "master"
    await call(chars, String(source._id), "PATCH", { name: "Alterada" }, 1, 404)
    expect((await CharacterSheet.findById(source._id))?.experience).toBe(900)
    id = String((await CampaignModel.create({ name: "Segunda", ownerId: "master" }))._id)
    user = "player"
    await MemberModel.create({ campaignId: id, userId: user, role: "player", primaryColor: "#ffffff" })
    await call(chars, a._id, "GET", undefined, 1, 404)
    const b = await clone()
    await source.deleteOne()
    expect(await call(chars, b._id)).toMatchObject({ experience: 900, items: [{ quantity: 4 }] })
    expect(await Characters.countDocuments({ sourceSheetId: String(source._id) })).toBe(2)
})
it("rolagem idempotente com Constituição, temporários e deltas simultâneos isolados", async () => {
    const op = crypto.randomUUID(),
        a = await add(op),
        b = await add()
    expect((await add(op)).roll).toEqual(a.roll)
    expect(a.roll.modifier).toBe(4)
    expect(b.instanceNumber).toBe(2)
    await Promise.all([1, 2].map((delta) => call(npcs, a.id + "/hp", "PATCH", { delta: -delta, hpTemp: 3 })))
    expect(await call(npcs, a.id)).toMatchObject({ hpCurrent: a.hpMax - 3, hpTemp: 3 })
    expect((await call(npcs, b.id)).hpTemp).toBe(0)
    expect((await call(npcs, a.id + "/hp", "PATCH", { delta: 9999 })).hpCurrent).toBe(a.hpMax)
    expect((await call(npcs, a.id + "/hp", "PATCH", { delta: -9999 })).hpCurrent).toBe(0)
})
it("remove apenas os deslocamentos enviados como null no PATCH da instância", async () => {
    const statBlock = { ...block, speed: "9m", flySpeed: "18m", swimSpeed: "6m" }
    const npc = await call(npcs, "", "POST", { operation: crypto.randomUUID(), sourceKind: "custom", method: "manual", value: 9, statBlock })
    expect(npc.source).toMatchObject(statBlock)
    await call(npcs, npc.id, "PATCH", { statBlock: { flySpeed: null, speed: null } })
    const { source } = await call(npcs, npc.id)
    expect(source.flySpeed).toBeUndefined()
    expect(source.speed).toBeUndefined()
    expect(source.swimSpeed).toBe("6m")
})

it("importa o bloco persistido sem aplicar as restrições de digitação do formulário", async () => {
    const data = { ...block, name: "Mímico", description: "Baú", actions: [{ label: "Salto", description: "Dano", hitRoll: "(2d6 + 3)" }] }
    const monster = await MonsterModel.create(data)
    const input = { operation: crypto.randomUUID(), method: "manual", value: 9 }
    const npc = await call(npcs, "", "POST", { ...input, sourceKind: "monster", sourceId: monster._id })
    expect(npc.source).toMatchObject({ description: data.description, actions: data.actions })
    expect(npc.source.actions[0]._id).toEqual(expect.any(String))
    const renamed = await call(npcs, npc.id, "PATCH", { statBlock: { ...npc.source, name: "Arca" } })
    expect(renamed.source).toEqual({ ...npc.source, name: "Arca" })
    await call(npcs, npc.id, "PATCH", { statBlock: { description: "Nova" } }, 2, 400)
    await call(npcs, npc.id, "PATCH", { statBlock: { actions: [{ ...npc.source.actions[0], hitRoll: "ruim" }] } }, 2, 400)
    const partial = await call(npcs, npc.id, "PATCH", { statBlock: { name: "Cofre" } }, 2)
    expect(partial.source).toEqual({ ...npc.source, name: "Cofre" })
    await call(npcs, "", "POST", { ...input, sourceKind: "custom", statBlock: data }, 1, 400)
})
it.each(["https://5e.tools/img/bestiary/MM/Wolf.png", "https://art.example.org/wolf.png"])("serve as duas cópias privadas após remover %s", async (image) => {
    const monster = await MonsterModel.create({ ...block, name: "Lobo", image })
    const png = Buffer.from("89504e470d0a1a0a", "hex")
    remote.mockResolvedValue({ data: png, headers: { "content-type": "image/png" } })
    const store = async (key: string, bytes: Buffer) => files.set(key, bytes)
    m.upload.mockImplementationOnce(store).mockImplementationOnce(store)
    const link = () => call(npcs, "", "POST", { operation: crypto.randomUUID(), sourceKind: "monster", sourceId: monster._id, method: "average" })
    const a = await link(), b = await link()
    expect(files.size).toBe(2)
    expect(remote).toHaveBeenCalledWith(image, expect.objectContaining({ maxRedirects: 0, proxy: false }))
    expect(await remote.mock.calls[0][1].lookup()).toEqual({ address: "93.184.216.34", family: 4 })
    await MonsterModel.deleteOne({ _id: monster._id })
    remote.mockRejectedValue(new Error("Origem removida"))
    for (const npc of [a, b]) {
        expect(npc.source.image).toBe(`/api/campaigns/${id}/npcs/${npc.id}/portrait?v=1`)
        expect(await call(npcs, npc.id + "/portrait")).toBe(png.toString())
    }
    expect(remote).toHaveBeenCalledTimes(2)
})
it("recusa conteúdo inválido no retrato externo antes de persistir a instância", async () => {
    const monster = await MonsterModel.create({ ...block, name: "Corvo", image: "https://5e.tools/img/corvo.png" })
    remote.mockResolvedValue({ data: Buffer.from("html"), headers: { "content-type": "image/png" } })
    await call(npcs, "", "POST", { operation: crypto.randomUUID(), sourceKind: "monster", sourceId: monster._id, method: "average" }, 1, 502)
    expect(m.upload).not.toHaveBeenCalled()
    expect(await Npcs.countDocuments({ campaignId: id })).toBe(0)
})
it("não acessa rede privada para importar retratos externos", async () => {
    resolveHost.mockResolvedValueOnce({ address: "127.0.0.1", family: 4 })
    const monster = await MonsterModel.create({ ...block, name: "Basilisco", image: "https://art.example.org/foto.png" })
    await call(npcs, "", "POST", { operation: crypto.randomUUID(), sourceKind: "monster", sourceId: monster._id, method: "average" }, 1, 502)
    expect(remote).not.toHaveBeenCalled()
})
it("após 404 permite repetir sem retrato e depois anexar uma imagem própria", async () => {
    remote.mockRejectedValue({ isAxiosError: true, response: { status: 404 } })
    const monster = await MonsterModel.create({ ...block, name: "Ogro", image: "https://5e.tools/img/ogro.png" })
    const input = { operation: crypto.randomUUID(), sourceKind: "monster", sourceId: monster._id, method: "manual", value: 23 }
    await call(npcs, "", "POST", input, 1, 502)
    const npc = await call(npcs, "", "POST", { ...input, skipPortrait: true })
    expect(npc.source.image).toBe("")
    expect(npc.hpCurrent).toBe(23)
    expect((await call(npcs, "", "POST", input)).id).toBe(npc.id)
    expect(remote).toHaveBeenCalledTimes(1)
    const form = new FormData()
    form.set("file", new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "a.png", { type: "image/png" }))
    await call(npcs, npc.id + "/portrait", "POST", form)
    expect((await call(npcs, npc.id)).source.image).toContain(`/${npc.id}/portrait`)
})
it("valida origens e cria duas instâncias independentes do catálogo e uma pessoal", async () => {
    const monster = await MonsterModel.create({
            ...block,
            hitPointsFormula: "7",
            image: "/api/upload?key=rules/goblin.png",
            actions: [{ label: "Ataque", description: "Dano" }],
        }),
        mine = await UserNpcModel.create({ ...block, userId: user })
    const from = (sourceKind: string, sourceId: unknown, method = "average", status = 200) =>
        call(npcs, "", "POST", { sourceKind, sourceId, operation: crypto.randomUUID(), method, value: 9 }, 1, status)
    const a = await from("monster", monster._id),
        b = await from("monster", monster._id, "manual")
    expect(a.hpMax).toBe(7)
    expect(b.hpMax).toBe(9)
    expect(a.source.actions[0].label).toBe("Ataque")
    expect(a.source.image).not.toBe(b.source.image)
    expect(m.copy).toHaveBeenCalledTimes(2)
    expect(m.copy.mock.calls[0][1]).not.toEqual(m.copy.mock.calls[1][1])
    await call(npcs, a.id, "PATCH", { statBlock: { ...block, name: "Chefe" } })
    expect((await call(npcs, b.id)).source.name).toBe("Goblin")
    const personal = await from("userNpc", mine._id)
    expect(personal.hpMax).toBe(7)
    expect(personal.source).not.toHaveProperty("userId")
    await UserNpcModel.updateOne({ _id: mine._id }, { userId: "other" })
    await from("userNpc", mine._id, "average", 404)
})
it("protege notas, separa movimento e revoga o editor anterior inclusive nos eventos", async () => {
    const a = await add()
    const secret = "SEGREDO-PRIVADO"
    await call(npcs, a.id, "PATCH", { masterNotes: secret })
    await control(a.id, player, 2)
    user = "player"
    expect(JSON.stringify([await call(npcs), await call(npcs, a.id), m.publish.mock.calls, m.audit.mock.calls])).not.toContain(secret)
    await call(npcs, a.id + "/hp", "PATCH", { delta: -1 }, 3, 403)
    await call(npcs, a.id + "/control", "PUT", {}, 3, 403)
    user = "master"
    await control(a.id, player, 3, true)
    user = "player"
    await call(npcs, a.id, "PATCH", { masterNotes: "x" }, 4, 403)
    await call(npcs, a.id + "/hp", "PATCH", { delta: -1 }, 4)
    user = "master"
    await control(a.id, other, 5, false, false)
    expect(m.publish.mock.calls.at(-1)?.[0]).toContain("private-campaigns-u-player")
    user = "player"
    await call(npcs, a.id, "PATCH", { statBlock: block }, 6, 404)
    user = "other"
    expect(await call(npcs)).toEqual([])
    const doc = await Npcs.findById(a.id)
    expect(npcAccess({ owner: false, memberId: other, editable: true }, doc!)).toEqual({ read: false, edit: false, move: true })
})
it("rola sem vincular, aceita outro método e confirma o resultado oficial sem repetir dados", async () => {
    const input = { operation: crypto.randomUUID(), sourceKind: "custom", statBlock: block, method: "roll" }
    const first = await call(npcs, "", "POST", { ...input, preview: true })
    expect(await call(npcs)).toEqual([])
    expect(m.audit).not.toHaveBeenCalled()
    expect((await call(npcs, "", "POST", { ...input, method: "manual", value: 33 })).hpMax).toBe(33)
    input.operation = crypto.randomUUID()
    await call(npcs, "", "POST", { ...input, rollId: first.rollId }, 1, 409)
    const { roll, rollId } = await call(npcs, "", "POST", { ...input, preview: true })
    const created = await call(npcs, "", "POST", { ...input, rollId, value: 999 })
    expect(created.roll).toEqual(roll)
    expect(created.hpMax).toBe(roll.total)
    expect((await call(npcs, "", "POST", { ...input, rollId })).id).toBe(created.id)
})
it.each([true, false])("saída voluntária=%s e retorno não restauram controle entre grafias do ID", async (voluntary) => {
    const canonical = id
    if (voluntary) id = id.toUpperCase()
    const a = await add()
    await control(a.id, player)
    id = voluntary ? canonical : canonical.toUpperCase()
    expect((await call(npcs))[0].id).toBe(a.id)
    await removeMember(id, voluntary ? "player" : "master", voluntary ? undefined : player)
    id = canonical
    await MemberModel.updateOne({ _id: player }, { status: "joined" })
    user = "player"
    expect(await call(npcs)).toEqual([])
})
it("descarta o upload em andamento quando o mestre troca o responsável", async () => {
    const n = await add()
    await control(n.id, player, 1, true)
    const body = new FormData()
    body.set("file", new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "a.png", { type: "image/png" }))
    user = "player"
    m.upload.mockImplementationOnce(async () => {
        user = "master"
        await control(n.id, other, 2, true)
    })
    await call(npcs, n.id + "/portrait", "POST", body, 2, 404)
    expect(m.erase).toHaveBeenCalledWith(m.upload.mock.calls[0][0])
    expect((await call(npcs, n.id)).source.image).toBe("")
    expect(m.audit).toHaveBeenCalledTimes(3)
})

it("protege retratos e bloqueia mutações após arquivamento", async () => {
    const a = await add()
    const body = new FormData()
    body.set("file", new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], "a.png", { type: "image/png" }))
    const path = a.id + "/portrait"
    await call(npcs, path, "POST", body)
    expect(m.upload.mock.calls[0][0]).toMatch(/^campaigns\//)
    user = "player"
    await call(npcs, path, "GET", undefined, 1, 404)
    user = "master"
    expect(await call(npcs, path)).toBe("png")
    await call(npcs, path, "DELETE", undefined, 2)
    expect(m.erase).toHaveBeenCalledOnce()
    await CampaignModel.updateOne({ _id: id }, { status: "archived" })
    for (const route of [chars, npcs]) for (const method of ["PATCH", "POST", "DELETE"]) await call(route, a.id, method, {}, 3, 409)
})
