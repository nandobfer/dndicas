import { randomUUID } from "node:crypto"
import mongoose from "mongoose"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { GET as pregenRoute } from "@/app/api/campaigns/[id]/pregens/[[...path]]/route"
import { idsOf } from "@/features/campaigns/adventures/refs"
import type { CopyRequest } from "@/features/campaigns/adventures/schema"
import type { CopyContentDto, CopyFilesDto, CopyPreviewDto, CopyTextDto } from "@/features/campaigns/adventures/types"
import type { TextUse } from "@/features/campaigns/adventures/constants"
import { CampaignModel } from "@/features/campaigns/models"
import { copies, copyPieces } from "@/features/campaigns/models/adventures"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { MapAssets, Maps } from "@/features/campaigns/models/maps"
import { Pregens } from "@/features/campaigns/models/pregens"
import { Scenes } from "@/features/campaigns/models/scenes"
import { sessionBlocks } from "@/features/campaigns/models/session-prep"
import { sessionRoutes } from "@/features/campaigns/models/session-routes"
import { holdCopyWorker } from "@/features/campaigns/server/adventures/wake"
import { listMyCampaigns } from "@/features/campaigns/server/dto"
import { scenePrint } from "@/features/campaigns/session-routes/effective"
import { fresh, preparation, results } from "../../telemetry/signals"
import { P } from "../plan/build"
import { caller, op, read, setupWorld, world, type Handler } from "../world/fixture"
import { audit, publish, storage, U } from "../world/mocks"
import { adventure, api, ask, campaign, clear, copy, dump, into, LIVED, planOf, request, seed, settle, status, titled, type Seeded } from "./fixture"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/livekit/server/events", () => ({ scheduleReview: vi.fn() }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values((await import("../world/mocks")).U), notifyScenes: vi.fn() }))

const pregens = caller("pregens", pregenRoute as unknown as Handler)
const gone = () => Object.assign(new Error("sumiu"), { name: "NoSuchKey" })
const text = (value: unknown) => JSON.stringify(value)
const replay = (over: Partial<CopyRequest> = {}, name = "Mesa de sábado") => request(campaign(name), { replay: true, ...over })
const preview = (body: object) => read(api("preview", "POST", body)) as Promise<CopyPreviewDto>
const content = (id: string, version = "prepared") => read(api(`sources/${id}?version=${version}`)) as Promise<CopyContentDto>
/** A decisão do mestre para cada texto que a prévia mostrou. */
const decide = (texts: readonly CopyTextDto[], use: (row: CopyTextDto) => TextUse = () => "keep") => texts.map((row) => ({ key: row.key, print: row.print, use: use(row) }))

let s: Seeded
let hero: { template: string; portrait: string; extra: string }
setupWorld()

/** Dois caminhos de duração na Noite 1 e o banco de preparados, já usados pelo primeiro grupo. */
async function prepareMore() {
    const extra = randomUUID()
    const blocks = await sessionBlocks().find({ campaignId: world.id }).toArray()
    const script = blocks.map((row) => ({ id: row._id, sceneId: row.sceneId, order: row.order, content: row.content, locked: row.locked, removed: row.removed }))
    const print = scenePrint({ id: P("Salão"), title: "Salão", summary: "O salão do duque.", involved: [] }, script)
    const essential = { target: 120, scenes: [{ id: P("Salão"), mode: "condense" as const, minutes: 20, how: "Vá direto ao duque.", transition: "A porta se abre.", locked: true, print }], clues: [], extras: [] }
    const extended = { target: 300, scenes: [], clues: [], extras: [{ id: extra, title: "Jardim", summary: "Um passeio.", text: "Rosas negras.", minutes: 15, after: P("Salão"), involved: [s.duke], sceneId: s.scene, imageId: null, locked: true }] }
    await sessionRoutes().insertOne({ _id: P("Noite 1"), campaignId: world.id, routes: { essential, extended }, added: [], applied: { key: "essential", plan: essential }, revision: 3, updatedAt: 1 })

    const add = async (name: string) => ((await read(pregens("", "POST", { operation: op(), sheet: { name } }))) as { _id: string })._id
    const [template, draft] = [await add("Mira"), await add("RASCUNHO-DA-IA")]
    const portrait = `campaigns/${world.id}/characters/mira`
    await Pregens.updateOne({ _id: template }, {
        $set: {
            available: true, claimedBy: world.a, characterId: s.hero, claimedAt: new Date(), portraitKey: portrait, conditions: ["Caído"], sourceSheetId: "c00000000000000000000001",
            brief: { public: { concept: "Batedora", role: null, hook: "Procura o irmão.", relations: [{ name: "Tam", text: "Irmão." }] }, holder: { motivation: "Vingança", knowledge: "", secrets: "É filha do duque.", roleplay: "", combat: "" }, master: { ties: `Ligada a [Varn](#diario:${s.duke}).`, notes: "" } },
        },
    }, { strict: false })
    await Pregens.updateOne({ _id: draft }, { $set: { review: true } })
    return { template, portrait, extra }
}

beforeEach(async () => {
    holdCopyWorker(true)
    storage.copyFile.mockReset().mockResolvedValue(undefined)
    storage.deleteFile.mockReset().mockResolvedValue(undefined)
    storage.headFile.mockReset().mockResolvedValue({})
    await clear()
    s = await seed()
    hero = await prepareMore()
    vi.clearAllMocks()
})

describe("a campanha nova não conta a história do primeiro grupo", () => {
    it.each(["original", "prepared"] as const)("versão %s: nada vivido e nenhum id da origem", async (version) => {
        const id = await copy(replay({ version }))
        const everything = await dump(id)
        const origin = new Set([...idsOf(Object.values(await dump(world.id)).flat().map((row) => row._id)), world.id])
        origin.delete(U.gm)
        for (const mark of [...LIVED, "RASCUNHO-DA-IA"]) expect(text(everything), mark).not.toContain(mark)
        expect([...idsOf(everything)].filter((found) => origin.has(found))).toEqual([])
        for (const name of ["campaign_characters", "campaign_plays", "campaign_journal_notes", "campaign_session_route_runs", "campaign_pregen_drafts"]) expect(everything[name], name).toBeUndefined()
        const saved = (await CampaignModel.findById(id).lean())!
        expect(saved).toMatchObject({ copiedFrom: world.id, copiedVersion: { version } })
    })

    it("guarda a versão e a revisão, e depois disso as campanhas não se acompanham", async () => {
        const id = await copy(replay())
        const saved = (await CampaignModel.findById(id).lean())!
        expect(saved.copiedVersion).toMatchObject({ version: "prepared", revision: 4 })
        await JournalEntries.updateOne({ _id: s.duke }, { $set: { "draft.body": "Mudou na origem." } })
        expect((await titled(id, "Duque Varn")).draft.body).toContain("Senhor da ponte")
        await JournalEntries.updateOne({ campaignId: id, "draft.title": "Duque Varn" }, { $set: { "draft.body": "Mudou no destino." } })
        expect((await JournalEntries.findById(s.duke).lean())!.draft.body).toBe("Mudou na origem.")
    })

    it("começar de uma aventura antiga, sem origem nem formato, continua funcionando", async () => {
        const base = await copy(request(adventure()))
        await CampaignModel.collection.updateOne({ _id: new mongoose.Types.ObjectId(base) }, { $unset: { copiedVersion: 1, format: 1, defaults: 1 } })
        expect(await content(base)).toMatchObject({ format: null, origin: { id: world.id, version: null } })
        const id = await copy(replay({ sourceId: base }))
        expect((await planOf(id)).nodes.map((node) => node.title)).toContain("Salão")
    })

    it("a aventura guarda o formato e o previsto da campanha", async () => {
        await CampaignModel.updateOne({ _id: world.id }, { $set: { format: "one_shot", defaults: { sessions: 1, minutes: 240, players: 5, level: 3, experience: null } } })
        const base = await copy(request(adventure()))
        expect(await content(base)).toMatchObject({ format: "one_shot", defaults: { players: 5, level: 3 }, origin: { id: world.id, name: "Ravenloft", version: "prepared" } })
        expect((await listMyCampaigns(U.gm)).find((row) => row.id === base)!.adventure!.played).toBe(true)
    })
})

describe("caminhos de duração", () => {
    it("vão com as cenas e as travas, sem a escolha do primeiro grupo e sem parecer que o roteiro mudou", async () => {
        const id = await copy(replay())
        const saved = (await sessionRoutes().findOne({ campaignId: id }))!
        const { nodes } = await planOf(id)
        const hall = nodes.find((node) => node.title === "Salão")!
        const duke = await titled(id, "Duque Varn")
        expect(saved).toMatchObject({ _id: nodes.find((node) => node.title === "Noite 1")!.id, applied: null, routes: { essential: { target: 120, scenes: [{ id: hall.id, mode: "condense", minutes: 20, how: "Vá direto ao duque.", transition: "A porta se abre.", locked: true }] } } })
        const [extra] = saved.routes.extended.extras
        const scene = (await Scenes.findOne({ campaignId: id }).lean())!
        expect(extra).toMatchObject({ title: "Jardim", text: "Rosas negras.", minutes: 15, after: hall.id, involved: [String(duke._id)], sceneId: String(scene._id), locked: true })
        expect(extra!.id).not.toBe(hero.extra)
        const script = (await sessionBlocks().find({ campaignId: id }).toArray()).map((row) => ({ id: row._id, sceneId: row.sceneId, order: row.order, content: row.content, locked: row.locked, removed: row.removed }))
        expect(saved.routes.essential.scenes[0]!.print).toBe(scenePrint({ id: hall.id, title: hall.title, summary: hall.summary, involved: [] }, script))
    })

    it("a cena que o Estendido já pôs no plano continua sendo só dele", async () => {
        await sessionRoutes().updateOne({ _id: P("Noite 1") }, { $set: { added: [P("Salão")] } })
        const id = await copy(replay())
        const saved = (await sessionRoutes().findOne({ campaignId: id }))!
        expect(saved.added).toEqual([(await planOf(id)).nodes.find((node) => node.title === "Salão")!.id])
    })
})

describe("personagens preparados", () => {
    it("chegam inteiros, com a vaga livre e ocultos até o mestre mostrar", async () => {
        const id = await copy(replay())
        const rows = await Pregens.find({ campaignId: id }).lean()
        expect(rows).toHaveLength(1)
        const [mira] = rows
        expect(mira!.sheet.name).toBe("Mira")
        expect(mira).toMatchObject({ available: false, conditions: [], brief: { public: { hook: "Procura o irmão." }, holder: { secrets: "É filha do duque." } } })
        for (const field of ["claimedBy", "characterId", "claimedAt", "sourceSheetId"] as const) expect(mira![field], field).toBeUndefined()
        expect(mira!.brief!.master!.ties).toBe(`Ligada a [Varn](#diario:${(await titled(id, "Duque Varn"))._id}).`)
        expect(mira!.portraitKey).toMatch(new RegExp(`^campaigns/${id}/`))
        expect(storage.copyFile.mock.calls).toContainEqual([hero.portrait, mira!.portraitKey])
        // A ficha da origem continua com quem a escolheu.
        expect(await Pregens.findById(hero.template).lean()).toMatchObject({ claimedBy: world.a, available: true })
    })

    it("o mestre deixa de fora o que não quer", async () => {
        const id = await copy(replay({ selection: { ...request(adventure()).selection, without: [hero.template] } }))
        expect(await Pregens.countDocuments({ campaignId: id })).toBe(0)
    })

    it("o que foi criado depois da primeira partida vem desmarcado", async () => {
        const late = ((await read(pregens("", "POST", { operation: op(), sheet: { name: "Tardia" } }))) as { _id: string })._id
        await Pregens.collection.updateOne({ _id: new mongoose.Types.ObjectId(late) }, { $set: { createdAt: new Date(Date.now() + 60_000) } })
        const { items } = await content(world.id)
        const born = new Map(items.map((item) => [item.id, item.born]))
        expect([born.get(late), born.get(hero.template)]).toEqual([true, false])
    })

    it("na aventura dá para abrir e editar, mas não oferecer a jogadores", async () => {
        const base = await copy(request(adventure()))
        const [mira] = (await read(pregens("", "GET", undefined, { campaign: base }))) as { _id: string; revision: number }[]
        expect(mira).toBeTruthy()
        await read(pregens("", "POST", { operation: op(), sheet: { name: "Outra" } }, { campaign: base }))
        expect((await pregens(`${mira!._id}/available`, "PATCH", { available: true }, { campaign: base, rev: mira!.revision })).status).toBe(409)
        expect([403, 404]).toContain((await pregens("", "GET", undefined, { campaign: base, as: U.A })).status)
    })
})

describe("textos do primeiro grupo", () => {
    const mention = () => JournalEntries.updateOne({ _id: s.duke }, { $set: { "draft.body": "Deve um favor a HEROI-DO-GRUPO." } })

    it("aparecem com o trecho e só mudam como o mestre decidiu", async () => {
        await mention()
        const { texts } = await preview(replay())
        const row = texts.find((item) => item.reason === "name")!
        expect(row).toMatchObject({ area: "entry", title: "Duque Varn", name: "HEROI-DO-GRUPO" })
        expect(row.excerpt).toContain("Deve um favor")
        const kept = await copy(replay({ review: decide(texts) }, "Mantém"))
        expect((await titled(kept, "Duque Varn")).draft.body).toContain("HEROI-DO-GRUPO")
        const bare = await copy(replay({ review: decide(texts, (item) => (item.key === row.key ? "omit" : "keep")) }, "Sem o texto"))
        expect(text(await dump(bare))).not.toContain("HEROI-DO-GRUPO")
        // A origem não muda.
        expect((await JournalEntries.findById(s.duke).lean())!.draft.body).toContain("HEROI-DO-GRUPO")
    })

    it("o que mudou na origem depois da revisão é avisado", async () => {
        await mention()
        const { texts } = await preview(replay())
        await JournalEntries.updateOne({ _id: s.duke }, { $set: { "draft.body": "Traiu HEROI-DO-GRUPO ontem." } })
        const { id } = await ask(replay({ review: decide(texts) }))
        await settle()
        expect(await status(id)).toMatchObject({ state: "ready", unreviewed: 1 })
    })

    it("guardar uma aventura não pede revisão", async () => {
        await mention()
        expect((await preview(request(adventure()))).texts).toEqual([])
        const { id } = await ask(request(adventure()))
        await settle()
        expect(await status(id)).toMatchObject({ state: "ready", unreviewed: 0 })
    })
})

describe("arquivos que não existem mais", () => {
    const thumb = () => `campaigns/${world.id}/maps/t`
    const image = () => `campaigns/${world.id}/maps/a`
    const lose = (...keys: string[]) => {
        storage.copyFile.mockImplementation(async (from: string) => {
            if (keys.includes(from)) throw gone()
        })
        storage.headFile.mockImplementation(async (key: string) => {
            if (keys.includes(key)) throw gone()
            return {}
        })
    }
    const files = (body: object) => read(api("files", "POST", body)) as Promise<CopyFilesDto>

    it("a conferência diz quais são, sem mostrar a chave, e o armazenamento fora não prende ninguém", async () => {
        lose(thumb(), hero.portrait)
        const found = await files(replay())
        expect(found.unknown).toBe(false)
        expect(found.missing.map((row) => row.kind).sort()).toEqual(["map-thumbnail", "pregen-portrait"])
        expect(text(found)).not.toContain("campaigns/")
        storage.headFile.mockRejectedValue(new Error("fora"))
        expect(await files(replay())).toMatchObject({ missing: [], unknown: true })
    })

    it("para, diz o que falta e segue sem eles no mesmo destino, sem recopiar nem deixar vínculo quebrado", async () => {
        lose(image())
        const { id, target } = await ask(replay())
        await settle()
        const stopped = await status(id)
        expect(stopped).toMatchObject({ state: "failed", failure: { code: "missing" }, missing: [{ kind: "map", title: "Cripta" }] })
        expect(storage.deleteFile).not.toHaveBeenCalled()
        expect(await CampaignModel.exists({ _id: target.id })).toBeNull()
        const arrived = storage.copyFile.mock.calls.flatMap(([from]) => (from === image() ? [] : [from as string]))
        storage.copyFile.mockClear()
        await read(api(`copies/${id}/retry`, "POST", { skipMissing: true }))
        await settle()
        const done = await status(id)
        expect(done).toMatchObject({ state: "ready", target: { id: target.id }, without: [{ kind: "map" }], missing: [] })
        expect(done.unplaced).toBeGreaterThan(0)
        expect(storage.copyFile.mock.calls.filter(([from]) => arrived.includes(from as string))).toEqual([])
        expect(await Maps.countDocuments({ campaignId: target.id })).toBe(0)
        expect((await planOf(target.id)).nodes.find((node) => node.title === "Salão")!.sceneId).toBeNull()
        expect((await sessionRoutes().findOne({ campaignId: target.id }))!.routes.extended.extras[0]!.sceneId).toBeNull()
        expect(await CampaignModel.countDocuments({ copiedFrom: world.id })).toBe(1)
        expect(await copyPieces().countDocuments({ copyId: id })).toBe(0)
    })

    it("tentar de novo com o arquivo de volta leva tudo", async () => {
        lose(image())
        const { id, target } = await ask(replay())
        await settle()
        lose()
        await read(api(`copies/${id}/retry`, "POST"))
        await settle()
        expect(await status(id)).toMatchObject({ state: "ready", without: [], missing: [] })
        expect(await Maps.countDocuments({ campaignId: target.id })).toBe(1)
    })

    it("sem a miniatura ou o retrato, só o acessório fica de fora", async () => {
        lose(thumb(), hero.portrait)
        const { id, target } = await ask(replay({ skipMissing: true }))
        for (let i = 0; i < 3; i++) await settle()
        expect(await status(id)).toMatchObject({ state: "ready" })
        const asset = (await MapAssets.findOne({ campaignId: target.id }).lean())!
        expect(asset.thumbnailKey).toBe(asset.storageKey)
        const [mira] = await Pregens.find({ campaignId: target.id }).lean()
        expect(mira!.portraitKey).toBeUndefined()
        expect(mira!.sheet.name).toBe("Mira")
    })

    it("sem a capa, a campanha nasce sem ela", async () => {
        const cover = `campaigns/${world.id}/capa`
        await CampaignModel.updateOne({ _id: world.id }, { $set: { coverKey: cover } })
        lose(cover)
        const { id, target } = await ask(replay())
        await settle()
        expect(await status(id)).toMatchObject({ state: "failed", missing: [{ kind: "cover" }] })
        await read(api(`copies/${id}/retry`, "POST", { skipMissing: true }))
        await settle()
        expect((await CampaignModel.findById(target.id).lean())!.coverKey).toBeFalsy()
    })

    it("descartar apaga o que já tinha sido copiado", async () => {
        lose(image())
        const { id, target } = await ask(replay())
        await settle()
        await read(api(`copies/${id}/cancel`, "POST"))
        await settle()
        expect(storage.deleteFile).toHaveBeenCalled()
        expect(await copyPieces().countDocuments({ copyId: id })).toBe(0)
        expect(await dump(target.id)).toEqual({})
    })

    it("aviso e auditoria não levam nome de item", async () => {
        lose(image())
        await ask(replay())
        await settle()
        expect(text([publish.mock.calls, audit.mock.calls])).not.toMatch(/Cripta|Varn|Mesa de sábado|maps\/a/)
    })
})

describe("o servidor cai no meio", () => {
    const die = async (id: string) => {
        await copies().updateOne({ _id: id }, { $set: { claim: "processo que caiu", until: Date.now() + 60_000 } })
        throw new Error("o processo caiu")
    }
    const dieAt = (name: string, id: string) => vi.spyOn(mongoose.connection.collection(name), "bulkWrite").mockImplementationOnce(() => die(id) as never)
    const CRASHES: Record<"read" | "files" | "finish", (id: string) => unknown> = {
        read: (id) => dieAt("campaign_copy_docs", id),
        files: (id) => storage.copyFile.mockResolvedValueOnce(undefined).mockImplementationOnce(() => die(id)),
        finish: (id) => dieAt("campaign_copy_origins", id),
    }
    it.each(["read", "files", "finish"] as const)("na etapa %s: caminhos e personagens chegam uma vez só", async (stage) => {
        const { id, target } = await ask(replay())
        CRASHES[stage](id)
        await settle()
        expect((await copies().findOne({ _id: id }))!).toMatchObject({ state: "running", stage })
        expect(await CampaignModel.exists({ _id: target.id })).toBeNull()
        await copies().updateOne({ _id: id }, { $set: { until: 0 } })
        await settle()
        expect((await status(id)).state).toBe("ready")
        expect([await Pregens.countDocuments({ campaignId: target.id }), await sessionRoutes().countDocuments({ campaignId: target.id })]).toEqual([1, 1])
        const keys = storage.copyFile.mock.calls.map(([, to]) => to as string)
        expect(new Set(keys).size).toBe(4)
    })
})

describe("quem pode", () => {
    it("só o dono, e só para uma campanha nova", async () => {
        for (const path of ["preview", "files", "copies"]) expect([403, 404]).toContain((await api(path, "POST", replay(), { as: U.A })).status)
        expect((await api("copies", "POST", request(into(world.other), { replay: true }))).status).toBe(400)
        expect(await copies().countDocuments({})).toBe(0)
    })
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(fresh)

    it("conta uma vez por operação, com o tempo e o que foi reaproveitado", async () => {
        const operation = op()
        for (let i = 0; i < 2; i++) await ask(replay(), operation)
        await copies().updateOne({ operation }, { $set: { createdAt: Date.now() - 90_000 } })
        await settle()
        await ask(replay(), operation)
        expect(results("adventure.replay")).toEqual({ ok: 1 })
        const [spent] = Object.values(preparation("operation_duration_seconds_sum", "adventure.replay"))
        expect(spent).toBeGreaterThanOrEqual(90)
        const items = preparation("items_total")
        expect(items["replay/taken"]).toBeGreaterThan(0)
        expect(results("adventure.start")).toEqual({ ok: 1 })
    })

    it("falhar e depois retomar sem um arquivo é um desfecho só, parcial", async () => {
        storage.copyFile.mockImplementation(async (from: string) => {
            if (from.endsWith("/maps/a")) throw gone()
        })
        const { id } = await ask(replay())
        await settle()
        expect(results("adventure.replay")).toEqual({})
        await read(api(`copies/${id}/retry`, "POST", { skipMissing: true }))
        await settle()
        expect(results("adventure.replay")).toEqual({ partial: 1 })
    })

    it("descartar conta uma vez, e as outras cópias não entram aqui", async () => {
        const { id } = await ask(replay())
        for (let i = 0; i < 2; i++) await read(api(`copies/${id}/cancel`, "POST"))
        await settle()
        expect(results("adventure.replay")).toEqual({ cancelled: 1 })
        await copy(request(campaign("Comum")))
        expect(results("adventure.replay")).toEqual({ cancelled: 1 })
    })
})
