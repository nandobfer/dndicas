import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import mongoose from "mongoose"
import { MongoMemoryReplSet } from "mongodb-memory-server"
import { GET as chars } from "@/app/api/campaigns/[id]/characters/[[...path]]/route"
import { GET as bank } from "@/app/api/campaigns/[id]/pregens/[[...path]]/route"
import { CampaignModel, MemberModel } from "@/features/campaigns/models"
import { Assets } from "@/features/campaigns/models/media"
import { Characters } from "@/features/campaigns/models/preparation"
import { Pregens } from "@/features/campaigns/models/pregens"
import { Maps, MapAssets, MapVersions } from "@/features/campaigns/models/maps"
import { Scenes } from "@/features/campaigns/models/scenes"
import { Tokens } from "@/features/campaigns/models/tokens"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { archiveCampaign, updateCampaign } from "@/features/campaigns/server/campaigns"
import { commitCombat } from "@/features/campaigns/server/combat"
import { getCampaignDetail } from "@/features/campaigns/server/dto"
import { removeMember } from "@/features/campaigns/server/members"
import { tableTokens } from "@/features/campaigns/server/tokens"
import { CharacterAttack } from "@/features/character-sheets/models/character-attack"
import { CharacterItem } from "@/features/character-sheets/models/character-item"
import { CharacterSheet } from "@/features/character-sheets/models/character-sheet"
import { CharacterSpell } from "@/features/character-sheets/models/character-spell"
import { DomainError } from "@/lib/api/route"
import { ensureCampaignIndexes } from "@/lib/db/migrations/ensure-campaign-indexes"
import { collect, outcomes } from "../telemetry/signals"

const m = vi.hoisted(() => ({ audit: vi.fn(), publish: vi.fn(), copy: vi.fn(), upload: vi.fn(), erase: vi.fn(), permission: vi.fn(), fetch: vi.fn() }))
vi.mock("@/lib/db", () => ({ dbConnect: vi.fn(), recordAudit: m.audit }))
vi.mock("@/core/database/db", () => ({ default: vi.fn() }))
vi.mock("@/lib/net/safe-fetch", async (original) => ({ ...(await original<object>()), safeFetch: m.fetch }))
vi.mock("@/lib/pusher/channels", () => ({ publishToChannels: m.publish }))
vi.mock("@/lib/storage/s3", () => ({
    copyFile: m.copy,
    uploadFile: m.upload,
    deleteFile: m.erase,
    getFileObject: async (key: string) => ({ body: key, contentType: "image/png" }),
}))
vi.mock("@/features/auth/server/actor", () => ({ requirePermissionActor: m.permission }))

/** Contas do teste: o detalhe da campanha lê os usuários pelo id. */
const uid = Object.fromEntries(["master", "ana", "bia", "estranho"].map((name) => [name, String(new mongoose.Types.ObjectId())])) as Record<"master" | "ana" | "bia" | "estranho", string>
type Who = keyof typeof uid
let repl: MongoMemoryReplSet, id: string, user: Who
let members: Record<"master" | "ana" | "bia", string>
beforeAll(async () => {
    repl = await MongoMemoryReplSet.create({ replSet: { count: 1 } })
    await mongoose.connect(repl.getUri())
    await ensureCampaignIndexes()
    collect()
}, 180000)
afterAll(async () => {
    await mongoose.disconnect()
    await repl?.stop()
})
beforeEach(async () => {
    vi.clearAllMocks()
    m.copy.mockReset()
    m.fetch.mockReset().mockResolvedValue({ bytes: Buffer.from("89504e470d0a1a0a00000000", "hex"), contentType: "image/png" })
    m.permission.mockReset().mockImplementation(async (key: string) => {
        if (key !== "campaigns.play") throw new DomainError(403, "Sem acesso")
        return { id: uid[user] }
    })
    user = "master"
    // Sem `characterOptions`: é assim que estão as campanhas de antes.
    id = String((await CampaignModel.create({ name: "Ilha", ownerId: uid.master }))._id)
    const [master, ana, bia] = await MemberModel.create(
        (["master", "ana", "bia"] as const).map((name) => ({ campaignId: id, userId: uid[name], role: name === "master" ? ("owner" as const) : ("player" as const), primaryColor: "#ffffff" })),
    )
    members = { master: String(master._id), ana: String(ana._id), bia: String(bia._id) }
})

interface Options {
    as?: Who
    body?: unknown
    revision?: number
    confirm?: boolean
}
async function request(route: typeof chars, method: string, path: string, { as = user, body, revision = 1, confirm }: Options = {}) {
    user = as
    const response = await route(
        new NextRequest(`http://localhost/api/campaigns/${id}/${path}`, {
            method,
            headers: { "If-Match": String(revision), "Content-Type": "application/json", ...(confirm ? { "X-Confirm-Exposure": "true" } : {}) },
            body: body === undefined ? undefined : JSON.stringify(body),
        }),
        { params: Promise.resolve({ id, path: path ? path.split("/") : [] }) },
    )
    const image = response.headers.get("content-type") === "image/png"
    const payload = image ? { data: await response.text() } : await response.json()
    return { status: response.status, data: payload.data, error: payload.error as string | undefined, code: payload.code as string | undefined }
}
async function ok(...args: Parameters<typeof request>) {
    const result = await request(...args)
    expect(result.status, JSON.stringify(result)).toBe(200)
    return result.data
}
const uuid = () => crypto.randomUUID()
const prepare = (name: string, sheet: object = {}) => ok(bank, "POST", "", { as: "master", body: { operation: uuid(), sheet: { name, ...sheet } } })
const release = async (row: { _id: string; revision: number }, available = true) =>
    ok(bank, "PATCH", `${row._id}/available`, { as: "master", revision: row.revision, body: { available } })
const offered = async (name: string, sheet?: object) => release(await prepare(name, sheet))
const claim = (as: Who, pregenId: string, extra: object = {}) => request(chars, "POST", "", { as, body: { operation: uuid(), pregenId, ...extra } })
const listed = (as: Who) => ok(bank, "GET", "", { as })
const notified = (event: string) => m.publish.mock.calls.filter(([, name]) => name === event)

/** Ficha pessoal do mestre com tudo o que a cópia precisa levar. */
async function personal() {
    const sheet = await CharacterSheet.create({ slug: `kael-${uuid()}`, userId: uid.master, name: "Kael", level: 3, hpMax: 20, hpCurrent: 20, history: "Segredo de família", photo: "https://cdn.example/kael.png" })
    const item = await CharacterItem.create({ sheetId: sheet._id, name: "Espada", quantity: 1 })
    await CharacterSpell.create({ sheetId: sheet._id, name: "Luz", circle: 0 })
    await CharacterAttack.create({ sheetId: sheet._id, name: "Golpe" })
    await CharacterSheet.updateOne({ _id: sheet._id }, { resourceCharges: [{ id: "r", name: "Fúria", itemId: String(item._id) }] }, { strict: false })
    return sheet
}

/** Cena na mesa, para usar a ficha escolhida em jogo. */
async function stage() {
    const oid = () => String(new mongoose.Types.ObjectId())
    const sceneId = oid(),
        entry = { campaignId: id, operation: "map", createdBy: uid.master },
        scene = { name: "Praça", mapId: oid(), mapVersionId: oid(), grid: initialGrid }
    const asset = await MapAssets.create({ ...entry, width: 640, height: 480, state: "ready", storageKey: "mapa", mimeType: "image/png" })
    await Maps.create({ ...entry, _id: scene.mapId, currentVersionId: scene.mapVersionId, status: "active", name: "Mapa" })
    await MapVersions.create({ ...entry, _id: scene.mapVersionId, mapId: scene.mapId, version: 1, assetId: String(asset._id), grid: initialGrid, calibrated: true })
    await CampaignModel.updateOne({ _id: id }, { table: { version: 1, activeScene: { sceneId, sceneRevision: 1, imageRevision: 1, ...scene } } })
    await Scenes.create({ _id: sceneId, campaignId: id, createdBy: uid.master, revision: 1, ...scene })
    return sceneId
}

describe("o banco do mestre", () => {
    it("nasce como rascunho, invisível para os jogadores na lista, na ficha, no retrato e nos avisos", async () => {
        const row = await prepare("Kael")
        expect(row).toMatchObject({ name: "Kael", available: false, claimedBy: null, canEdit: true })
        expect(await listed("ana")).toEqual([])
        for (const path of [row._id, `${row._id}/portrait`, `${row._id}/items`]) expect((await request(bank, "GET", path, { as: "ana" })).status).toBe(404)
        expect((await claim("ana", row._id)).code).toBe("PREGEN_UNAVAILABLE")
        expect(notified("campaigns.pregens.changed")).toEqual([[[`private-campaigns-u-${uid.master}`], "campaigns.pregens.changed", { campaignId: id }]])
        await release(row)
        const [channels, , payload] = notified("campaigns.pregens.changed").at(-1)!
        expect(channels).toHaveLength(3)
        expect(payload).toEqual({ campaignId: id })
        expect(await listed("ana")).toMatchObject([{ _id: row._id, available: true, claimedBy: null }])
    })
    it("só o mestre altera o banco, e quem é de fora não o alcança", async () => {
        const row = await offered("Kael")
        for (const [method, path, body] of [["POST", "", { operation: uuid(), sheet: { name: "Meu" } }], ["PATCH", row._id, { name: "Meu" }], ["PATCH", `${row._id}/available`, { available: false }], ["DELETE", row._id, undefined]] as const)
            expect((await request(bank, method, path, { as: "ana", revision: row.revision, body })).status).toBe(403)
        expect((await request(bank, "GET", "", { as: "estranho" })).status).toBe(404)
        expect((await request(bank, "GET", row._id, { as: "estranho" })).status).toBe(404)
        expect((await claim("estranho", row._id)).status).toBe(404)
    })
    it("mostra ao jogador a ficha inteira, só para leitura", async () => {
        const sheet = await personal()
        const row = await release(await ok(bank, "POST", "", { body: { operation: uuid(), sourceSheetId: String(sheet._id) } }))
        expect(await ok(bank, "GET", row._id, { as: "ana" })).toMatchObject({ name: "Kael", history: "Segredo de família", canEdit: false, items: [{ name: "Espada" }] })
    })
    it("repetir o pedido não duplica, e a edição concorrente é recusada", async () => {
        const body = { operation: uuid(), sheet: { name: "Kael" } }
        const [a, b] = await Promise.all([ok(bank, "POST", "", { body }), ok(bank, "POST", "", { body })])
        expect(a._id).toBe(b._id)
        expect(m.audit).toHaveBeenCalledTimes(1)
        await ok(bank, "PATCH", a._id, { body: { level: 2 } })
        expect((await request(bank, "PATCH", a._id, { body: { level: 5 } })).status).toBe(409)
        expect(await ok(bank, "GET", a._id)).toMatchObject({ level: 2 })
    })
    it("não remove um personagem já escolhido até a vaga ser liberada", async () => {
        const row = await offered("Kael")
        const { data } = await claim("ana", row._id)
        const refused = await request(bank, "DELETE", row._id, { as: "master", revision: row.revision })
        expect(refused).toMatchObject({ status: 409, code: "PREGEN_CLAIMED" })
        await ok(chars, "DELETE", data._id, { revision: data.revision })
        await ok(bank, "DELETE", row._id, { revision: row.revision })
        expect(await listed("master")).toEqual([])
    })
    it("pede confirmação antes de mostrar um retrato “Só mestre”", async () => {
        const row = await prepare("Kael")
        const asset = await Assets.create({ campaignId: id, createdBy: uid.master, memberId: members.master, name: "Vilão", mime: "image/png", size: 1, key: "k", origin: "upload", status: "ready", exposure: "master" })
        await Pregens.updateOne({ _id: row._id }, { portraitAsset: String(asset._id) })
        const body = { available: true }
        expect(await request(bank, "PATCH", `${row._id}/available`, { body })).toMatchObject({ status: 409, code: "MASTER_ONLY" })
        expect(await listed("ana")).toEqual([])
        await ok(bank, "PATCH", `${row._id}/available`, { as: "master", body, confirm: true })
        expect(await listed("ana")).toHaveLength(1)
    })
    it("sem conseguir copiar o retrato da ficha, não cria o personagem e diz o que fazer", async () => {
        const sheet = await personal(),
            body = { operation: uuid(), sourceSheetId: String(sheet._id) }
        m.fetch.mockRejectedValueOnce(new Error("fora do ar"))
        expect(await request(bank, "POST", "", { body })).toMatchObject({ status: 502, code: "PORTRAIT_UNAVAILABLE", error: expect.stringContaining("Minhas Fichas") })
        // Endereço que o app não sabe copiar: nem tenta.
        await CharacterSheet.updateOne({ _id: sheet._id }, { photo: "/api/outra/imagem.png" })
        expect(await request(bank, "POST", "", { body })).toMatchObject({ status: 502, code: "PORTRAIT_UNAVAILABLE" })
        expect(m.fetch).toHaveBeenCalledTimes(1)
        expect(await listed("master")).toEqual([])
        await CharacterSheet.updateOne({ _id: sheet._id }, { photo: "/api/upload?key=fichas/kael.png" })
        const row = await ok(bank, "POST", "", { body })
        expect(m.copy).toHaveBeenCalledWith("fichas/kael.png", expect.stringContaining(`campaigns/${id}/`))
        expect(row.photo).toContain(`/pregens/${row._id}/portrait`)
    })
    it("o personagem preparado não entra no grupo da campanha", async () => {
        await offered("Kael")
        expect(await ok(chars, "GET", "", { as: "master" })).toEqual([])
    })
})

describe("a escolha", () => {
    it("disponibiliza seis e cria uma ficha jogável independente do modelo e da ficha original", async () => {
        const sheet = await personal()
        const kael = await release(await ok(bank, "POST", "", { body: { operation: uuid(), sourceSheetId: String(sheet._id) } }))
        // O retrato externo vira um arquivo da campanha no banco, e a cópia do jogador ganha outro.
        expect(m.fetch).toHaveBeenCalledWith("https://cdn.example/kael.png", expect.anything())
        const modelKey = m.upload.mock.calls[0]![0] as string
        expect(kael.photo).toContain(`/pregens/${kael._id}/portrait`)
        expect(await ok(bank, "GET", `${kael._id}/portrait`)).toBe(modelKey)
        for (const name of ["Bia", "Caio", "Davi", "Eva", "Fred"]) await offered(name)
        expect(await listed("ana")).toHaveLength(6)
        const model = await Pregens.findById(kael._id).lean()

        const { data: copy, status } = await claim("ana", kael._id)
        expect(status).toBe(200)
        expect(copy).toMatchObject({ name: "Kael", level: 3, memberId: members.ana, pregenId: kael._id, canEdit: true, items: [{ name: "Espada" }], spells: [{ name: "Luz" }], attacks: [{ name: "Golpe" }] })
        expect(copy.photo).toContain(`/characters/${copy._id}/portrait`)
        const ownKey = await ok(chars, "GET", `${copy._id}/portrait`)
        expect(m.copy.mock.calls).toEqual([[modelKey, ownKey]])
        expect(ownKey).not.toBe(modelKey)
        expect(JSON.stringify([kael, copy])).not.toContain("cdn.example")
        expect(copy.items[0]._id).not.toBe(String(model!.items[0]._id))
        expect(copy.resourceCharges).toEqual(JSON.parse(JSON.stringify(copy.resourceCharges).replaceAll(String(model!.items[0]._id), copy.items[0]._id)))
        expect((await listed("bia")).find((row: { _id: string }) => row._id === kael._id)).toMatchObject({ claimedBy: members.ana })
        expect((await listed("bia"))[0]).not.toHaveProperty("characterId")

        // Na mesa: token da ficha escolhida e dano em jogo.
        const sceneId = await stage()
        user = "master"
        const placed = await tableTokens(
            new NextRequest("http://localhost/?v=1", {
                method: "POST",
                headers: { "X-Operation": uuid(), "If-Match": "1" },
                body: JSON.stringify({ action: "create", origin: { kind: "character", characterId: copy._id, name: "Kael" }, position: { x: 35, y: 35 }, free: true }),
            }),
            { params: Promise.resolve({ id, sceneId, path: ["commands"] }) },
        )
        expect(placed.status, await placed.clone().text()).toBe(200)
        await commitCombat({ id, sceneId, version: 1, accessVersion: 1 }, { id: uid.ana, realUserId: uid.ana }, {
            operation: uuid(),
            revision: copy.revision,
            cmd: { action: "state", key: `character:${copy._id}`, change: { action: "damage", amount: 5 } },
        })
        const { revision } = (await Characters.findById(copy._id).lean())!
        await ok(chars, "POST", `${copy._id}/items`, { as: "ana", revision, body: { name: "Poção" } })
        expect(await ok(chars, "GET", copy._id)).toMatchObject({ hpCurrent: 15, items: [{ name: "Espada" }, { name: "Poção" }] })

        const after = await Pregens.findById(kael._id).lean()
        expect(after).toMatchObject({ sheet: model!.sheet, items: model!.items, spells: model!.spells, attacks: model!.attacks, revision: model!.revision })
        expect(await CharacterSheet.findById(sheet._id).lean()).toMatchObject({ hpCurrent: 20, name: "Kael" })
        expect(await CharacterItem.countDocuments({ sheetId: sheet._id })).toBe(1)
    })
    it("em escolhas simultâneas só uma vale, e a outra pessoa consegue escolher outro", async () => {
        const kael = await offered("Kael"),
            lia = await offered("Lia")
        // Cada pedido leva a própria identidade: os dois correm ao mesmo tempo.
        const race = (["ana", "bia"] as const).map((as) => {
            m.permission.mockImplementationOnce(async () => ({ id: uid[as] }))
            return claim(as, kael._id)
        })
        const results = await Promise.all(race)
        expect(results.map((r) => r.status).sort()).toEqual([200, 409])
        const lost = results[0].status === 409 ? 0 : 1
        expect(results[lost]).toMatchObject({ code: "PREGEN_TAKEN", error: expect.stringContaining("Escolha outro personagem") })
        expect(await Characters.countDocuments({ campaignId: id, active: true, pregenId: kael._id })).toBe(1)
        expect((await claim((["ana", "bia"] as const)[lost], lia._id)).status).toBe(200)
    })
    it("repetir o mesmo pedido devolve a mesma ficha", async () => {
        const kael = await offered("Kael"),
            body = { operation: uuid(), pregenId: kael._id }
        const first = await ok(chars, "POST", "", { as: "ana", body })
        expect((await ok(chars, "POST", "", { body }))._id).toBe(first._id)
        expect(await Characters.countDocuments({ campaignId: id })).toBe(1)
    })
    it("não ocupa a vaga se o retrato não puder ser copiado", async () => {
        const kael = await offered("Kael")
        await Pregens.updateOne({ _id: kael._id }, { portraitKey: `campaigns/${id}/modelo` })
        m.copy.mockRejectedValue(new Error("fora do ar"))
        expect((await claim("ana", kael._id)).status).toBeGreaterThanOrEqual(400)
        expect(await Characters.countDocuments({ campaignId: id })).toBe(0)
        expect((await listed("ana"))[0]).toMatchObject({ claimedBy: null })
        m.copy.mockReset()
        expect((await claim("ana", kael._id)).status).toBe(200)
    })
    it("recusa pedidos diretos em cada modalidade desligada, mas não o mestre", async () => {
        const kael = await offered("Kael"),
            own = await CharacterSheet.create({ slug: uuid(), userId: uid.ana, name: "Minha" }),
            mine = await CharacterSheet.create({ slug: uuid(), userId: uid.master, name: "Do mestre" })
        expect((await getCampaignDetail(id, uid.ana)).characterOptions).toEqual({ create: true, link: true, pregens: true, swap: true })
        await updateCampaign(id, uid.master, { characterOptions: { create: false, link: false, pregens: false } })
        expect((await getCampaignDetail(id, uid.ana)).characterOptions).toEqual({ create: false, link: false, pregens: false, swap: true })
        for (const body of [{ sheet: { name: "Nova" } }, { sourceSheetId: String(own._id) }, { pregenId: kael._id }])
            expect(await request(chars, "POST", "", { as: "ana", body: { operation: uuid(), ...body } })).toMatchObject({ status: 403, code: "OPTION_DISABLED" })
        expect(await listed("ana")).toEqual([])
        expect((await request(bank, "GET", kael._id)).status).toBe(404)
        expect(await Characters.countDocuments({ campaignId: id })).toBe(0)
        for (const body of [{ sheet: { name: "Nova" } }, { sourceSheetId: String(mine._id) }]) await ok(chars, "POST", "", { as: "master", body: { operation: uuid(), ...body } })
        await expect(updateCampaign(id, uid.ana, { characterOptions: { create: true } })).rejects.toMatchObject({ status: 403 })
    })
    it("com a modalidade desligada, só a repetição exata do pedido atendido devolve a ficha", async () => {
        const kael = await offered("Kael"),
            own = await CharacterSheet.create({ slug: uuid(), userId: uid.ana, name: "Minha" }),
            bodies = [{ operation: uuid(), pregenId: kael._id }, { operation: uuid(), sourceSheetId: String(own._id) }]
        const made = []
        for (const body of bodies) made.push(await ok(chars, "POST", "", { as: "ana", body }))
        await updateCampaign(id, uid.master, { characterOptions: { link: false, pregens: false } })
        for (const [i, body] of bodies.entries()) {
            expect((await ok(chars, "POST", "", { as: "ana", body }))._id).toBe(made[i]._id)
            expect(await request(chars, "POST", "", { as: "ana", body: { ...body, operation: uuid() } })).toMatchObject({ status: 403, code: "OPTION_DISABLED" })
        }
    })
    it("não aceita escolhas numa campanha encerrada", async () => {
        const kael = await offered("Kael")
        await archiveCampaign(id, uid.master)
        expect((await claim("ana", kael._id)).status).toBe(409)
    })
})

describe("trocar, devolver e sair", () => {
    it("a troca solta o atual só quando o novo é confirmado", async () => {
        const kael = await offered("Kael"),
            lia = await offered("Lia"),
            caio = await offered("Caio")
        const { data: current } = await claim("ana", kael._id)
        await claim("bia", lia._id)
        expect(await claim("ana", caio._id)).toMatchObject({ status: 409, code: "PREGEN_HELD" })
        expect(await claim("ana", lia._id, { replaces: current._id })).toMatchObject({ status: 409, code: "PREGEN_TAKEN" })
        expect(await ok(chars, "GET", current._id, { as: "ana" })).toMatchObject({ name: "Kael" })
        const { data: next, status } = await claim("ana", caio._id, { replaces: current._id })
        expect(status).toBe(200)
        expect((await ok(chars, "GET", "", { as: "ana" })).map((row: { _id: string }) => row._id)).toEqual([next._id])
        expect((await listed("bia")).map((row: { claimedBy: string | null }) => row.claimedBy)).toEqual([null, members.bia, members.ana])
        expect(m.audit).toHaveBeenCalledWith(expect.objectContaining({ entidadeId: current._id, depois: expect.objectContaining({ operation: "troca", replacedBy: next._id }) }))
    })
    it("guarda a evolução para quem devolveu, e o próximo jogador recebe o modelo limpo", async () => {
        const kael = await offered("Kael", { level: 1 })
        const { data: first } = await claim("ana", kael._id)
        await ok(chars, "PATCH", first._id, { as: "ana", body: { level: 4, history: "Diário de Ana" } })
        await ok(chars, "DELETE", first._id, { revision: 2 })
        expect((await listed("ana"))[0]).toMatchObject({ claimedBy: null, resumes: true })
        expect((await listed("bia"))[0]).not.toHaveProperty("resumes")

        const { data: second } = await claim("bia", kael._id)
        expect(second).toMatchObject({ level: 1, memberId: members.bia })
        expect(JSON.stringify(second)).not.toContain("Diário de Ana")
        expect((await request(chars, "GET", first._id, { as: "bia" })).status).toBe(404)
        await ok(chars, "DELETE", second._id, { revision: second.revision })

        expect((await claim("ana", kael._id)).data).toMatchObject({ _id: first._id, level: 4, history: "Diário de Ana" })
    })
    it("repetir uma escolha ou retomada já atendida não reocupa a vaga liberada depois", async () => {
        const kael = await offered("Kael")
        const free = async () => {
            const row = (await listed("master"))[0],
                { revision } = (await Characters.findById(row.characterId).lean())!
            await ok(chars, "DELETE", row.characterId, { as: "master", revision })
        }
        const first = { operation: uuid(), pregenId: kael._id },
            resume = { operation: uuid(), pregenId: kael._id }
        const { _id } = await ok(chars, "POST", "", { as: "ana", body: first })
        await free()
        expect((await ok(chars, "POST", "", { as: "ana", body: resume }))._id).toBe(_id)
        // Com a vaga ainda dela, a repetição só devolve a resposta perdida.
        const { revision } = (await Characters.findById(_id).lean())!
        expect((await ok(chars, "POST", "", { as: "ana", body: resume })).revision).toBe(revision)
        await free()
        const counted = outcomes("sheet.link")
        for (const body of [first, resume]) expect(await request(chars, "POST", "", { as: "ana", body })).toMatchObject({ status: 409, code: "PREGEN_CHANGED" })
        // As duas já contaram quando valeram; a disputa de verdade continua contando.
        expect(outcomes("sheet.link")).toEqual(counted)
        await claim("bia", kael._id)
        expect((await claim("ana", kael._id)).code).toBe("PREGEN_TAKEN")
        expect(outcomes("sheet.link")).toEqual({ ...counted, ok: counted.ok! + 1, conflict: (counted.conflict ?? 0) + 1 })
        await free()
        expect((await listed("bia"))[0]).toMatchObject({ claimedBy: null })
        expect((await claim("ana", kael._id)).data).toMatchObject({ _id })
    })
    it("a troca que perdeu a validade não vira escolha simples", async () => {
        const kael = await offered("Kael"),
            lia = await offered("Lia")
        const { data } = await claim("ana", kael._id)
        await ok(chars, "DELETE", data._id, { as: "master", revision: data.revision })
        for (const swap of [true, false]) {
            await updateCampaign(id, uid.master, { characterOptions: { swap } })
            expect(await claim("ana", lia._id, { replaces: data._id })).toMatchObject({ status: 409, code: "PREGEN_CHANGED" })
        }
        expect((await listed("ana")).map((row: { claimedBy: string | null }) => row.claimedBy)).toEqual([null, null])
        // Revista a lista, a escolha simples continua valendo.
        await ok(chars, "POST", "", { as: "ana", body: { operation: uuid(), pregenId: lia._id } })
        expect(await claim("ana", lia._id, { replaces: data._id })).toMatchObject({ status: 409, code: "PREGEN_CHANGED" })
    })
    it("com a troca desligada, só o mestre libera a vaga", async () => {
        const kael = await offered("Kael"),
            lia = await offered("Lia")
        const { data } = await claim("ana", kael._id)
        await updateCampaign(id, uid.master, { characterOptions: { swap: false } })
        const before = outcomes("pregen.release")
        expect(await request(chars, "DELETE", data._id, { as: "ana", revision: data.revision })).toMatchObject({ status: 403, code: "OPTION_DISABLED" })
        expect((await claim("ana", lia._id, { replaces: data._id })).status).toBe(403)
        expect((await listed("ana"))[0]).toMatchObject({ claimedBy: members.ana, characterId: data._id })
        await ok(chars, "DELETE", data._id, { as: "master", revision: data.revision })
        expect((await listed("ana"))[0]).toMatchObject({ claimedBy: null })
        expect(outcomes("pregen.release").ok).toBe((before.ok ?? 0) + 1)
    })
    it("sair e ser removido soltam a vaga e guardam a cópia", async () => {
        const kael = await offered("Kael"),
            lia = await offered("Lia")
        const { data: a } = await claim("ana", kael._id)
        const { data: b } = await claim("bia", lia._id)
        await removeMember(id, uid.ana)
        await removeMember(id, uid.master, members.bia)
        expect((await listed("master")).map((row: { claimedBy: string | null }) => row.claimedBy)).toEqual([null, null])
        expect(await Characters.find({ _id: { $in: [a._id, b._id] } }).distinct("active")).toEqual([false])
        expect(await Tokens.countDocuments({ campaignId: id })).toBe(0)
    })
    it("um personagem próprio não ocupa vaga e convive com o preparado", async () => {
        const kael = await offered("Kael")
        await ok(chars, "POST", "", { as: "ana", body: { operation: uuid(), sheet: { name: "Próprio" } } })
        await claim("ana", kael._id)
        const rows = await ok(chars, "GET", "", { as: "ana" })
        expect(rows.map((row: { pregenId: string | null }) => row.pregenId)).toEqual(expect.arrayContaining([null, kael._id]))
    })
})
