import { createHash, randomUUID } from "node:crypto"
import sharp from "sharp"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { Graph } from "@/features/campaigns/barriers/schema"
import { initialGrid } from "@/features/campaigns/maps/schema"
import { CampaignModel } from "@/features/campaigns/models"
import { Barriers } from "@/features/campaigns/models/barriers"
import { Places } from "@/features/campaigns/models/floors"
import { Maps, MapAssets, MapVersions } from "@/features/campaigns/models/maps"
import { materials, parts, versions, type MaterialDoc, type PartDoc, type VersionDoc } from "@/features/campaigns/models/materials"
import { Assets } from "@/features/campaigns/models/media"
import { CampaignPlans, type CampaignPlanDoc } from "@/features/campaigns/models/plan"
import { readyMarks } from "@/features/campaigns/models/ready"
import { placeAnswers, scenePreps } from "@/features/campaigns/models/scene-prep"
import { Scenes } from "@/features/campaigns/models/scenes"
import { sessionBlocks, sessionPreps, sessionVersions } from "@/features/campaigns/models/session-prep"
import type { PlaceDto, PlacesDto, ScenePreviewDto } from "@/features/campaigns/scene-prep/dto"
import { NO_EDIT, type ImageEdit, type PlaceSource } from "@/features/campaigns/scene-prep/schema"
import { publicationStamp } from "@/features/campaigns/scenes/publish"
import { cleanFiles } from "@/features/campaigns/server/media/files"
import { mediaRoute } from "@/features/campaigns/server/media/route"
import { instance } from "@/features/campaigns/server/materials/uploads"
import { editPlan } from "@/features/campaigns/server/plan/plan"
import { groundOf } from "@/features/campaigns/server/scene-prep/ground"
import { recoverPlaces } from "@/features/campaigns/server/scene-prep/recovery"
import { scenePrepRoute } from "@/features/campaigns/server/scene-prep/route"
import { holdPlaceWorker } from "@/features/campaigns/server/scene-prep/wake"
import { sweepPlaces } from "@/features/campaigns/server/scene-prep/worker"
import { scenePreviewRoute } from "@/features/campaigns/server/scene-preview"
import { sceneRoute } from "@/features/campaigns/server/scenes"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { AiConsumption } from "@/lib/db/models/AiConsumption"
import { NextRequest } from "next/server"
import { fresh, preparation, results } from "../../telemetry/signals"
import { corridor } from "../barrier-fixture"
import { pdf } from "../materials/files"
import { files, store } from "../materials/mocks"
import { add, P, plan } from "../plan/build"
import { addEntry, caller, editEntry, happen, journal, op, party, read, setupWorld, world, type Handler } from "../world/fixture"
import { state, U } from "../world/mocks"
import { CAMPAIGN_SCENE_PREP_JOB_ID } from "@/lib/integrations/catalog"

const routines = vi.hoisted(() => ({}) as Record<string, () => Promise<unknown>>)
vi.mock("@nandobfer/integracoes/crons/server", async (original) => {
    const mod = await original<typeof import("@nandobfer/integracoes/crons/server")>()
    return { ...mod, cronsServer: (options: Parameters<typeof mod.cronsServer>[0]) => (Object.assign(routines, options?.jobs), mod.cronsServer(options)) }
})
const ai = vi.hoisted(() => ({ available: true, price: 0.01 as number | null, generate: vi.fn() }))
vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => ({ ...(await import("../materials/mocks")).store, storageErrorInfo: (error: unknown) => ({ kind: (error as Error)?.constructor?.name === "NotFound" ? "not_found" : "unknown" }) }))
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", () => ({ generateAiText: ai.generate }))
vi.mock("@/features/ai/server/battlemaps", () => ({ loadBattlemap: async () => ({ settings: { vision: { enabled: true, provider: "openai", model: "olho", instructions: "Confira.", maxOutputTokens: 2000 } } }) }))
vi.mock("@/features/ai/server/settings", async (original) => ({ ...(await original<object>()), availability: async () => ({ available: ai.available, reason: null }) }))
vi.mock("@/features/campaigns/server/structure/costs", async (original) => ({ ...(await original<object>()), priceOf: async (_settings: unknown, groups: unknown[]) => groups.map(() => ai.price) }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => Object.values((await import("../world/mocks")).U) }))

setupWorld()
beforeAll(() => {
    process.env.MATERIAL_READER_INLINE = "1"
})
const [NIGHT, CRYPT, TOWER] = ["Noite 1", "A cripta do duque", "A torre submersa"].map(P) as [string, string, string]
beforeEach(async () => {
    files.clear()
    holdPlaceWorker(true)
    // Depois de um `vi.resetModules()`, a rota carrega outra cópia do agendador: solta, ela rodaria a fila no meio de um caso.
    const wake = await import("@/features/campaigns/server/scene-prep/wake")
    wake.holdPlaceWorker(true)
    Object.assign(ai, { available: true, price: 0.01 })
    ai.generate.mockReset()
    ai.generate.mockImplementation(async ({ dispatch }: { dispatch: () => Promise<void> }) => {
        await dispatch()
        return { text: JSON.stringify({ map: [100, 100, 900, 900], grid: { size: 100, x: 0, y: 0 }, findings: [{ kind: "secret-door", text: "Porta secreta", area: [500, 500, 600, 600] }] }) }
    })
    await Promise.all([sessionPreps().deleteMany({}), sessionBlocks().deleteMany({}), sessionVersions().deleteMany({}), scenePreps().deleteMany({}), placeAnswers().deleteMany({}), materials().deleteMany({}), versions().deleteMany({}), parts().deleteMany({}), CampaignPlans.deleteMany({}), AiConsumption.deleteMany({})])
    const content = plan(add("Capítulo", "chapter"), add("Noite 1", "session", "Capítulo"), add("A cripta do duque", "scene", "Noite 1", { summary: "O túmulo antigo guarda o duque." }), add("A torre submersa", "scene", "Noite 1", { summary: "Uma torre no fundo do lago." }))
    await CampaignPlans.create({ campaignId: world.id, ...content, revision: 1, editedAt: new Date(), updatedBy: U.gm })
})

const api = caller("scene-prep", scenePrepRoute as unknown as Handler)
const media = caller("media", mediaRoute as unknown as Handler)
const load = () => read(api(`sessions/${NIGHT}`)) as Promise<PlacesDto>
const place = async (id = CRYPT) => (await load()).places.find((row) => row.id === id)!
const work = async () => {
    for (let i = 0; i < 12 && (await scenePreps().countDocuments({ "tasks.0": { $exists: true } })); i++) {
        await scenePreps().updateMany({}, { $set: { next: 0 } })
        await sweepPlaces({ schedule: false })
    }
}
const start = (scenes = [CRYPT], limitUsd: number | null = null, status = 202) => read(api("start", "POST", { sessionId: NIGHT, scenes, limitUsd }), status)
const post = async (action: string, data: object = {}, status = 202, id = CRYPT) => {
    const { planRevision, places } = await load()
    const { run, sceneId } = places.find((row) => row.id === id)!
    return read(api(`${id}/${action}`, "POST", action === "link" ? { seen: { sceneId, planRevision }, ...data } : data, { rev: run?.revision ?? 1 }), status)
}
const choose = async (kind: string, source: PlaceSource, edit: ImageEdit = NO_EDIT, id = CRYPT) => {
    await post("choose", { kind, source, edit, name: "Cripta" }, 202, id)
    await work()
    return place(id)
}

/** Metade esquerda vermelha e direita azul, com um quadrado preto no meio da esquerda. */
const drawing = (width = 400, height = 200) =>
    sharp({ create: { width, height, channels: 3, background: "#ff0000" } })
        .composite([
            { input: { create: { width: width / 2, height, channels: 3, background: "#0000ff" } }, left: width / 2, top: 0 },
            { input: { create: { width: 40, height: 40, channels: 3, background: "#000000" } }, left: 80, top: 80 },
        ])
        .png()
        .toBuffer()
async function addMap(name: string, over: { calibrated?: boolean; exposure?: "master" | "players"; campaignId?: string } = {}) {
    const entry = { campaignId: over.campaignId ?? world.id, operation: op(), createdBy: U.gm }
    const key = `maps/${op()}`
    files.set(key, await drawing())
    const asset = await MapAssets.create({ ...entry, width: 400, height: 200, size: 1, state: "ready", storageKey: key, thumbnailKey: key, mimeType: "image/png", ...(over.exposure ? { exposure: over.exposure } : {}) })
    const map = new Maps({ ...entry, status: "active", name, revision: 1 })
    const version = await MapVersions.create({ ...entry, command: "upload", mapId: String(map._id), version: 1, assetId: String(asset._id), grid: { ...initialGrid, size: 40 }, calibrated: over.calibrated ?? true })
    map.currentVersionId = String(version._id)
    await map.save()
    return { source: "map" as const, id: String(map._id), versionId: String(version._id) }
}
async function addImage(name: string, over: Record<string, unknown> = {}) {
    const key = `media/${op()}`
    files.set(key, await drawing())
    return { source: "media" as const, id: String((await Assets.create({ campaignId: world.id, memberId: "m", createdBy: U.gm, name, mime: "image/png", size: 1, key, origin: "upload", status: "ready", ...over }))._id) }
}
async function addBook(title: string, description: string) {
    const [id, version, now, body] = [randomUUID() as string, randomUUID() as string, Date.now(), pdf([{ lines: [[20, "Planta da cripta"]] } as never, { lines: [[12, "Outra"]] } as never])]
    files.set(`books/${version}`, body)
    await materials().insertOne({ _id: id, campaignId: world.id, createdBy: U.gm, title, folder: "", category: "adventure", categoryBy: "master", priority: "normal", priorityBy: "master", current: 1, latest: 1, revision: 1, createdAt: now, updatedAt: now } as MaterialDoc)
    await versions().insertOne({ _id: version, instance: instance(), campaignId: world.id, material: id, version: 1, kind: "pdf", mime: "application/pdf", key: `books/${version}`, size: body.length, hash: createHash("sha256").update(body).digest("hex"), state: "ready", total: 2, counts: { total: 2, done: 2 }, createdAt: now, updatedAt: now } as unknown as VersionDoc)
    await parts().insertOne({ _id: `${version}:1`, campaignId: world.id, version, n: 1, kind: "page", label: "Página 1", text: "", fold: "", names: [], headings: [], tables: [], visual: { description, map: true }, state: "done", attempts: 0, next: 0, updatedAt: now } as unknown as PartDoc)
    return { source: "material" as const, id, version: 1, page: 1 }
}
const bytesOf = async (mapId: string) => {
    const map = await Maps.findById(mapId).lean()
    const version = await MapVersions.findById(map!.currentVersionId).lean()
    const asset = (await MapAssets.findById(version!.assetId).lean())!
    return { asset, version: version!, file: files.get(asset.storageKey)! }
}
const pixel = async (file: Buffer, x: number, y: number) => [...(await sharp(file).extract({ left: x, top: y, width: 1, height: 1 }).removeAlpha().raw().toBuffer())]
const addScene = async (name: string, map: { id: string; versionId: string }) =>
    String((await Scenes.create({ campaignId: world.id, createdBy: U.gm, name, mapId: map.id, mapVersionId: map.versionId, grid: { ...initialGrid, size: 40 }, revision: 1 }))._id)
const calibrate = (mapId: string) => MapVersions.updateMany({ mapId }, { $set: { calibrated: true } })
const review = (exposure = "players") => post("review", { exposure, findings: [] })
/** `seen`: o que a tela mostrou ao pedir a confirmação. */
const sceneApi = async (path: string, method: string, version: number, revision: number, confirm = false, seen?: string) =>
    sceneRoute(new NextRequest("http://localhost/", { method, headers: { "X-Operation": op(), "If-Match": String(revision), "X-Table-Version": String(version), ...(seen ? { "X-Publication": seen } : {}), ...(confirm ? { "X-Confirm-Exposure": "true" } : {}) } }), { params: Promise.resolve({ id: world.id, path: path.split("/") }) as Promise<{ id: string }> })

describe("origem", () => {
    it("acha mapa, página do material e imagem pelo que a cena conta, sem chamar a IA", async () => {
        await addMap("Cripta do duque")
        await addMap("Mercado")
        await addBook("A maldição", "Planta da cripta com o túmulo antigo do duque")
        await addImage("Cripta do duque")
        await start()
        await work()
        const { run } = await place()
        expect(run!.origin.state).toBe("waiting")
        expect(run!.origin.candidates.map((row) => [row.source.source, row.name])).toEqual([["map", "Cripta do duque"], ["material", "A maldição"], ["media", "Cripta do duque"]])
        expect(ai.generate).not.toHaveBeenCalled()
    })
    it("recusa a origem de outra campanha", async () => {
        const foreign = await addMap("Cripta", { campaignId: world.other })
        await start()
        await work()
        await post("choose", { kind: "map", source: foreign, edit: NO_EDIT, name: "x" }, 404)
        expect((await place()).run!.source).toBeNull()
    })
    it("“Não precisa” encerra sem criar nada", async () => {
        await start()
        await work()
        await post("choose", { kind: "none" })
        expect((await place()).run).toMatchObject({ kind: "none", running: false })
        expect(await Scenes.countDocuments({ campaignId: world.id })).toBe(0)
    })
})

describe("imagem", () => {
    it("recorta e gira a partir do original, e o mapa novo pede calibração", async () => {
        const source = await addImage("Planta")
        await start()
        await work()
        const { run } = await choose("map", source, { rotation: 90, area: { x: 0, y: 0, w: 1, h: 0.5 }, covers: [] })
        expect(run!.image).toMatchObject({ state: "done", map: { width: 200, height: 200, calibrated: false } })
        const { file } = await bytesOf(run!.image.map!.id)
        // No sentido horário, a metade de cima é a esquerda de antes: vermelha.
        const [r, , b] = await pixel(file, 10, 10)
        expect(r!).toBeGreaterThan(200)
        expect(b!).toBeLessThan(60)
    })
    it("usa a página do PDF pedida", async () => {
        const source = await addBook("Livro", "Mapa da cripta")
        await start()
        await work()
        const { run } = await choose("both", source)
        expect(run!.image.state).toBe("done")
        expect(run!.image.map!.width).toBeGreaterThan(500)
        expect(run!.image.asset).toMatchObject({ exposure: null })
    })
    it("cobrir um mapa mantém a grade e apaga o que estava embaixo", async () => {
        const source = await addMap("Cripta")
        await start()
        await work()
        const { run } = await choose("map", source, { ...NO_EDIT, covers: [{ mode: "fill", area: { x: 0.19, y: 0.38, w: 0.12, h: 0.24 } }] })
        expect(run!.image.map).toMatchObject({ id: source.id, calibrated: true, version: 2 })
        const { file, version } = await bytesOf(source.id)
        expect(version.grid.size).toBe(40)
        const [r, , b] = await pixel(file, 100, 100)
        expect(r!).toBeGreaterThan(200)
        expect(b!).toBeLessThan(60)
    })
    it.each(["ambience", "both", "map"])("parar uma troca devolve o que estava aceito: %s", async (kind) => {
        const [tavern, other] = [await addImage("Taverna"), await addImage("Outra")]
        await start()
        await work()
        const area = { x: 0, y: 0, w: 0.5, h: 1 }
        await choose(kind, tavern, { ...NO_EDIT, area })
        await post("review", { exposure: "players", findings: [{ kind: "label", text: "Balcão", area: null }] })
        // A ambientação também já está no roteiro, que continua apontando para ela.
        if (kind === "ambience") await post("link", { name: "Taverna" })
        const { run: linkedRun, imageId } = await place()
        const accepted = linkedRun!
        expect(imageId).toBe(kind === "ambience" ? accepted.image.asset!.id : null)
        await post("choose", { kind: kind === "map" ? "ambience" : "map", source: other, edit: NO_EDIT, name: "Troca" })
        expect((await place()).run).toMatchObject({ running: true, name: "Troca" })
        await post("cancel")
        const { revision, ...back } = (await place()).run!
        expect(revision).toBeGreaterThan(accepted.revision)
        expect({ ...back, revision: accepted.revision }).toEqual(accepted)
        // E a imagem de antes continua valendo se a próxima troca também parar.
        await post("choose", { kind: "ambience", source: other, edit: NO_EDIT, name: "Troca" })
        await post("cancel")
        expect((await place()).run!.image).toEqual(accepted.image)
        expect((await place()).imageId).toBe(imageId)
    })
    describe("troca que não termina", () => {
        const area = { x: 0, y: 0, w: 0.5, h: 1 }
        /** Um mapa conferido e calibrado, ainda fora do roteiro. */
        const accepted = async (source: PlaceSource) => {
            await start()
            await work()
            const { run } = await choose("map", source, { ...NO_EDIT, area })
            await review()
            await calibrate(run!.image.map!.id)
            return (await place()).run!.image.map!
        }
        const linksTo = async (map: { id: string; versionId: string }) => {
            expect((await place()).run).toMatchObject({ kind: "map", running: false, image: { state: "done", map: { versionId: map.versionId, exposure: "players", calibrated: true, replacedBy: null } } })
            expect((await Maps.findById(map.id).lean())!.currentVersionId).toBe(map.versionId)
            await post("link", { name: "Cripta" })
            expect((await place()).linked).toMatchObject({ mapId: map.id, mapVersionId: map.versionId })
        }
        /** O armazenamento recusa os arquivos cuja chave casa. */
        const refuse = async (match: (key: string) => boolean) => {
            const save = store.uploadFile.getMockImplementation()!
            store.uploadFile.mockImplementation(async (key, body) => {
                if (match(key)) throw new Error("armazenamento fora do ar")
                return save(key, body)
            })
            return () => void store.uploadFile.mockImplementation(save)
        }
        it("a ambientação falha, o mestre para, e o mapa aceito ainda pode ser ligado", async () => {
            const source = await addImage("Masmorra")
            const map = await accepted(source)
            const restore = await refuse((key) => key.includes("media"))
            try {
                await post("choose", { kind: "both", source, edit: { ...NO_EDIT, area: { ...area, w: 0.25 } }, name: "Troca" })
                await sweepPlaces({ schedule: false })
                expect((await scenePreps().findOne({ _id: CRYPT }))!).toMatchObject({ tasks: ["image"], attempts: 1 })
                await post("cancel")
            } finally {
                restore()
            }
            await linksTo(map)
        })
        it("parar enquanto o mapa é salvo não promove a imagem nova", async () => {
            const source = await addImage("Masmorra")
            const map = await accepted(source)
            await post("choose", { kind: "map", source, edit: { ...NO_EDIT, area: { ...area, w: 0.25 } }, name: "Troca" })
            const save = store.uploadFile.getMockImplementation()!
            store.uploadFile.mockImplementationOnce(async (key, body) => {
                await post("cancel")
                return save(key, body)
            })
            await sweepPlaces({ schedule: false })
            expect(await MapVersions.countDocuments({ mapId: map.id })).toBe(1)
            await linksTo(map)
        })
        const library = async () => ((await read(media(""))) as { items: { id: string }[] }).items.map((row) => row.id)
        /** Nada da troca ficou no banco nem no armazenamento. */
        const cleaned = async (ids: string[], keys: string[]) => {
            await vi.waitFor(async () => {
                expect((await Assets.find({ campaignId: world.id }).lean()).map((row) => String(row._id))).toEqual(ids)
                expect([...files.keys()].filter((key) => key.includes("media")).sort()).toEqual(keys)
            })
        }
        it("a ambientação é salva, o mapa falha e o mestre para: nada fica na biblioteca, mesmo repetindo", async () => {
            const source = await addImage("Masmorra")
            const map = await accepted(source)
            const keys = [...files.keys()].filter((key) => key.includes("media")).sort()
            const restore = await refuse((key) => key.includes("maps"))
            try {
                for (const w of [0.25, 0.3]) {
                    await post("choose", { kind: "both", source, edit: { ...NO_EDIT, area: { ...area, w } }, name: "Troca" })
                    await sweepPlaces({ schedule: false })
                    expect((await scenePreps().findOne({ _id: CRYPT }))!).toMatchObject({ tasks: ["image"], attempts: 1 })
                    expect(await library()).toEqual([source.id])
                    await post("cancel")
                    await cleaned([source.id], keys)
                }
            } finally {
                restore()
            }
            await linksTo(map)
        })
        it("a imagem da biblioteca usada inteira continua nela depois de parar", async () => {
            const source = await addImage("Masmorra")
            await accepted(source)
            const keys = [...files.keys()].filter((key) => key.includes("media")).sort()
            const restore = await refuse((key) => key.includes("maps"))
            try {
                await post("choose", { kind: "both", source, edit: NO_EDIT, name: "Troca" })
                await sweepPlaces({ schedule: false })
                await post("cancel")
            } finally {
                restore()
            }
            expect(await library()).toEqual([source.id])
            await cleaned([source.id], keys)
        })
        it.each(["original", "thumbnail"])("parar enquanto a ambientação é enviada não deixa arquivo: %s", async (part) => {
            const source = await addImage("Masmorra")
            await accepted(source)
            const keys = [...files.keys()].filter((key) => key.includes("media")).sort()
            await post("choose", { kind: "ambience", source, edit: { ...NO_EDIT, area }, name: "Troca" })
            const save = store.uploadFile.getMockImplementation()!
            store.uploadFile.mockImplementation(async (key, body) => {
                if (key.endsWith(part)) {
                    await post("cancel")
                    // A limpeza passa antes de o envio chegar.
                    await cleanFiles(world.id)
                }
                return save(key, body)
            })
            try {
                await sweepPlaces({ schedule: false })
            } finally {
                store.uploadFile.mockImplementation(save)
            }
            await cleaned([source.id], keys)
            expect((await place()).run).toMatchObject({ kind: "map", running: false, image: { state: "done" } })
        })
        it("parar durante o envio do original, com falha na miniatura, não deixa arquivo", async () => {
            const source = await addImage("Masmorra")
            await accepted(source)
            const keys = [...files.keys()].filter((key) => key.includes("media")).sort()
            await post("choose", { kind: "ambience", source, edit: { ...NO_EDIT, area }, name: "Troca" })
            const save = store.uploadFile.getMockImplementation()!
            const sent: string[] = []
            store.uploadFile.mockImplementation(async (key, body) => {
                if (key.endsWith("thumbnail")) throw new Error("armazenamento fora do ar")
                await post("cancel")
                await cleanFiles(world.id)
                await save(key, body)
                sent.push(key)
            })
            try {
                await sweepPlaces({ schedule: false })
            } finally {
                store.uploadFile.mockImplementation(save)
            }
            expect(sent).toHaveLength(1)
            await cleaned([source.id], keys)
        })
        it.each(["termina", "falha"])("quem perdeu a posse não apaga a ambientação que outro worker concluiu: o envio atrasado %s", async (end) => {
            const source = await addImage("Masmorra")
            await start()
            await work()
            await post("choose", { kind: "both", source, edit: { ...NO_EDIT, area }, name: "Cripta" })
            // Outro processo: a fila do primeiro continua ocupada.
            vi.resetModules()
            const other = await import("@/features/campaigns/server/scene-prep/worker")
            expect(other.sweepPlaces).not.toBe(sweepPlaces)
            const upload = (await import("@/lib/storage/s3")).uploadFile as unknown as (typeof import("../materials/mocks"))["store"]["uploadFile"]
            const save = upload.getMockImplementation()!
            let late = 0
            upload.mockImplementation(async (key, body) => {
                if (key.includes("media") && !late++) {
                    await scenePreps().updateOne({ _id: CRYPT }, { $set: { until: 0, next: 0 } })
                    await other.sweepPlaces({ schedule: false })
                    expect((await place()).run).toMatchObject({ running: false, image: { state: "done" } })
                    if (end === "falha") throw new Error("armazenamento fora do ar")
                }
                return save(key, body)
            })
            try {
                await sweepPlaces({ schedule: false })
            } finally {
                upload.mockImplementation(save)
            }
            expect(late).toBeGreaterThan(1)
            const { run } = await place()
            const id = run!.image.asset!.id
            await vi.waitFor(async () => expect((await Assets.find({ campaignId: world.id }).lean()).map((row) => String(row._id)).sort()).toEqual([source.id, id].sort()))
            for (const part of ["file", "thumbnail"]) {
                const response = await media(`${id}/${part}`)
                expect(response.status).toBe(200)
                expect((await sharp(Buffer.from(await response.arrayBuffer())).metadata()).width).toBeGreaterThan(0)
            }
            expect([...files.keys()].filter((key) => key.includes("/media/"))).toHaveLength(2)
            // O mapa também: só o arquivo da versão que ficou.
            expect([...files.keys()].filter((key) => key.includes("/maps/"))).toHaveLength(2)
            expect(await MapAssets.countDocuments({ campaignId: world.id })).toBe(1)
            expect(await MapVersions.countDocuments({ campaignId: world.id })).toBe(1)
        })
        it("a ambientação de uma origem “Só mestre” entra na biblioteca já marcada", async () => {
            const source = await addImage("Segredo", { exposure: "master" })
            await start()
            await work()
            const { run } = await choose("ambience", source, { ...NO_EDIT, area })
            expect(run!.image).toMatchObject({ state: "done", asset: { exposure: "master" } })
            expect((await library()).sort()).toEqual([source.id, run!.image.asset!.id].sort())
        })
        it("tentar de novo depois da falha termina a troca uma vez só", async () => {
            const source = await addImage("Masmorra")
            const map = await accepted(source)
            const restore = await refuse((key) => key.includes("media"))
            await post("choose", { kind: "both", source, edit: { ...NO_EDIT, area: { ...area, w: 0.25 } }, name: "Troca" })
            await sweepPlaces({ schedule: false })
            restore()
            await work()
            const { run } = await place()
            expect(run!.image).toMatchObject({ state: "done", map: { id: map.id, version: 2, replacedBy: null, exposure: null }, asset: { exposure: null } })
            expect(await MapVersions.countDocuments({ mapId: map.id })).toBe(2)
            expect(await Assets.countDocuments({ campaignId: world.id })).toBe(2)
        })
    })
    describe("envios abandonados", () => {
        const area = { x: 0, y: 0, w: 0.5, h: 1 }
        const stored = () => [...files.keys()].filter((key) => /campaigns\/.*\/(media|maps)\//.test(key)).sort()
        const routine = async () => {
            await import("@/features/integrations/registry/server")
            return routines[CAMPAIGN_SCENE_PREP_JOB_ID]!()
        }
        const age = async (hours: number) => {
            const at = new Date(Date.now() - hours * 3600000)
            await Assets.collection.updateMany({ campaignId: world.id, status: "pending" }, { $set: { createdAt: at } })
            await MapAssets.collection.updateMany({ campaignId: world.id, state: "pending" }, { $set: { updatedAt: at, createdAt: at } })
        }
        /** O processo morre depois de enviar a ambientação e o mapa, antes da miniatura dele: nada dele roda mais, nem a limpeza da própria tentativa. */
        const crash = async () => {
            const save = store.uploadFile.getMockImplementation()!
            vi.resetModules()
            const dead = await import("@/features/campaigns/server/scene-prep/worker")
            const died = new Promise<void>((done) => {
                store.uploadFile.mockImplementation(async (key, body) => {
                    if (!key.includes("/maps/") || !key.endsWith("thumbnail")) return save(key, body)
                    done()
                    return new Promise<undefined>(() => undefined)
                })
            })
            void dead.sweepPlaces({ schedule: false })
            await died
            store.uploadFile.mockImplementation(save)
            vi.resetModules()
            await scenePreps().updateOne({ _id: CRYPT }, { $set: { until: 0, next: 0 } })
        }
        it("a retomada conclui antes de um dia, e a rotina apaga depois só o que a queda deixou", async () => {
            const source = await addImage("Masmorra")
            await start()
            await work()
            await post("choose", { kind: "both", source, edit: { ...NO_EDIT, area }, name: "Cripta" })
            await crash()
            await work()
            const { run } = await place()
            expect(run).toMatchObject({ running: false, image: { state: "done" } })
            const kept = [source.id, run!.image.asset!.id].sort()
            const [lost] = await Assets.find({ campaignId: world.id, status: "pending" }).lean()
            const [map] = await MapAssets.find({ campaignId: world.id, state: "pending" }).lean()
            const all = stored()
            const left = [lost!.key, lost!.thumbnail!, map!.storageKey]
            expect(all).toEqual(expect.arrayContaining(left))
            // Ainda pode ser um envio em andamento.
            await age(23)
            expect(await routine()).toContain("0 envio(s) abandonado(s) removido(s)")
            expect(stored()).toEqual(all)
            // Nenhuma outra operação de mídia: só a rotina.
            await age(25)
            expect(await routine()).toBe("0 preparação(ões) de lugar retomada(s) · 2 envio(s) abandonado(s) removido(s)")
            expect((await Assets.find({ campaignId: world.id }).lean()).map((row) => String(row._id)).sort()).toEqual(kept)
            expect(stored()).toEqual(all.filter((key) => !left.includes(key)))
            expect((await MapAssets.find({ campaignId: world.id }).lean()).map((row) => row.state)).toEqual(["ready"])
            expect((await media(`${run!.image.asset!.id}/file`)).status).toBe(200)
        })
        it("o armazenamento recusa: a rotina avisa e termina na próxima vez", async () => {
            const source = await addImage("Masmorra")
            await start()
            await work()
            await post("choose", { kind: "both", source, edit: { ...NO_EDIT, area }, name: "Cripta" })
            await crash()
            await work()
            await age(25)
            store.deleteFile.mockRejectedValueOnce(new Error("armazenamento fora do ar"))
            expect(await routine()).toContain("1 envio(s) abandonado(s) removido(s) · 1 exclusão(ões) não concluída(s)")
            expect(await routine()).toContain("1 envio(s) abandonado(s) removido(s)")
            expect(await Assets.countDocuments({ campaignId: world.id })).toBe(2)
        })
        const abandoned = async (name: string) => (await Assets.findById((await addImage(name, { status: "pending", derived: { operation: op() } })).id).lean())!
        // Dez é o tamanho do lote: nem ele inteiro recusado pode segurar o seguinte.
        it.each([1, 10])("o armazenamento sempre recusa os %i primeiros: o seguinte sai mesmo assim", async (count) => {
            const refused: string[] = []
            for (let i = 0; i < count; i++) refused.push((await abandoned(`Presa ${i}`)).key)
            const free = await abandoned("Livre")
            await age(25)
            const remove = store.deleteFile.getMockImplementation()!
            store.deleteFile.mockImplementation(async (key) => {
                if (refused.includes(key)) throw new Error("recusado")
                return remove(key)
            })
            try {
                const results = [await routine(), await routine()]
                expect(results.filter((text) => String(text).includes("1 envio(s) abandonado(s) removido(s)"))).toHaveLength(1)
                // Com o lote cheio, um recusado aguarda a vez; os outros foram tentados.
                const waiting = count === 10 ? 1 : 0
                expect(results[1]).toContain(`${count - waiting} exclusão(ões) não concluída(s)`)
                expect(String(results[1]).includes("1 aguardando a próxima passada")).toBe(!!waiting)
                expect(files.has(free.key)).toBe(false)
                expect((await Assets.find({ campaignId: world.id }).lean()).map((row) => row.key).sort()).toEqual(refused.sort())
            } finally {
                store.deleteFile.mockImplementation(remove)
            }
            // O registro foi mantido: quando o armazenamento volta, a limpeza termina.
            expect(await routine()).toContain(`${count} envio(s) abandonado(s) removido(s)`)
            expect(await Assets.countDocuments({ campaignId: world.id })).toBe(0)
        })
        const uncounted = "não foi possível contar o que ainda aguarda; a rotina confere de novo na próxima passada"
        const stopped = "parte da limpeza não começou por falha no banco; a rotina tentará de novo"
        it("o envio que continua pendente não conta como removido", async () => {
            const { key } = await abandoned("Presa")
            await age(25)
            const update = vi.spyOn(Assets, "updateMany").mockRejectedValueOnce(new Error("banco fora do ar"))
            try {
                expect(await routine()).toBe(`0 preparação(ões) de lugar retomada(s) · 0 envio(s) abandonado(s) removido(s) · 1 aguardando a próxima passada · ${stopped}`)
            } finally {
                update.mockRestore()
            }
            expect(files.has(key)).toBe(true)
            expect(await Assets.findOne({ campaignId: world.id }).lean()).toMatchObject({ key, status: "pending" })
            expect(await routine()).toContain("1 envio(s) abandonado(s) removido(s)")
            expect(files.has(key)).toBe(false)
        })
        const abandonedMap = async (): Promise<void> => {
            const storageKey = `maps/${op()}`
            files.set(storageKey, Buffer.from("mapa"))
            await MapAssets.create({ campaignId: world.id, operation: op(), createdBy: U.gm, width: 1, height: 1, size: 1, mimeType: "image/png", state: "pending", storageKey, thumbnailKey: storageKey, origin: { source: { source: "media", id: "x" }, edit: NO_EDIT } })
        }
        it.each([
            ["mapas", 41, 20, abandonedMap],
            ["ambientações", 21, 10, async () => void (await abandoned("Solta"))],
        ])("mais %s que o lote, com o armazenamento funcionando: aguardam a vez, sem aviso de falha", async (_, total, batch, add) => {
            for (let i = 0; i < total; i++) await add()
            await age(25)
            const text = (removed: number, waiting: number) => `0 preparação(ões) de lugar retomada(s) · ${removed} envio(s) abandonado(s) removido(s)${waiting ? ` · ${waiting} aguardando a próxima passada` : ""}`
            expect(await routine()).toBe(text(batch, total - batch))
            expect(await routine()).toBe(text(batch, 1))
            expect(await routine()).toBe(text(1, 0))
            expect(await routine()).toBe(text(0, 0))
            expect(files.size).toBe(0)
        })
        it.each([
            ["ambientações", 11, 10, async () => void (await abandoned("Solta")), () => vi.spyOn(Assets, "countDocuments")],
            ["mapas", 21, 20, abandonedMap, () => vi.spyOn(MapAssets, "countDocuments")],
        ])("só a contagem de %s falha: as exclusões valem e nada conta como falha", async (_, total, batch, add, spy) => {
            for (let i = 0; i < total; i++) await add()
            await age(25)
            const counting = spy().mockRejectedValueOnce(new Error("banco fora do ar"))
            try {
                expect(await routine()).toBe(`0 preparação(ões) de lugar retomada(s) · ${batch} envio(s) abandonado(s) removido(s) · ${uncounted}`)
            } finally {
                counting.mockRestore()
            }
            expect(await routine()).toBe("0 preparação(ões) de lugar retomada(s) · 1 envio(s) abandonado(s) removido(s)")
            expect(files.size).toBe(0)
        })
        it.each([
            ["ambientação", Assets, async (): Promise<void> => void (await abandoned("Solta"))],
            ["mapa", MapAssets, abandonedMap],
        ] as const)("a exclusão de %s vale, mas a confirmação se perde: conta como removida ou, sem consulta, como não confirmada", async (_, model, add) => {
            const Model = model as typeof Assets
            // O banco aplica a remoção e a resposta não chega.
            const drop = vi.spyOn(Model.prototype, "deleteOne").mockImplementation(async function (this: { _id: never }) {
                await Model.collection.deleteOne({ _id: this._id })
                throw new Error("conexão perdida")
            } as never)
            const find = Model.find.bind(Model)
            const spies = [drop]
            try {
                await add()
                await age(25)
                expect(await routine()).toBe("0 preparação(ões) de lugar retomada(s) · 1 envio(s) abandonado(s) removido(s)")
                await add()
                await age(25)
                spies.push(
                    vi.spyOn(Model, "find").mockImplementation(((filter: { _id?: unknown }) => {
                        if (filter._id) throw new Error("banco fora do ar")
                        return find(filter as never)
                    }) as never) as never,
                )
                expect(await routine()).toBe("0 preparação(ões) de lugar retomada(s) · 0 envio(s) abandonado(s) removido(s) · 1 exclusão(ões) sem confirmação: a rotina tentará de novo o que ainda existir")
            } finally {
                for (const spy of spies) spy.mockRestore()
            }
            expect(await routine()).toBe("0 preparação(ões) de lugar retomada(s) · 0 envio(s) abandonado(s) removido(s)")
            expect(files.size).toBe(0)
        })
        it("a limpeza falha antes do lote e a contagem também: nenhuma exclusão é relatada", async () => {
            for (let i = 0; i < 21; i++) await abandoned("Presa")
            await age(25)
            const spies = [vi.spyOn(Assets, "updateMany").mockRejectedValueOnce(new Error("banco fora do ar")), vi.spyOn(Assets, "countDocuments").mockRejectedValueOnce(new Error("banco fora do ar"))]
            try {
                expect(await routine()).toBe(`0 preparação(ões) de lugar retomada(s) · 0 envio(s) abandonado(s) removido(s) · ${uncounted} · ${stopped}`)
            } finally {
                for (const spy of spies) spy.mockRestore()
            }
            expect(files.size).toBe(21)
            for (const [removed, waiting] of [[10, 11], [10, 1], [1, 0]]) expect(await routine()).toBe(`0 preparação(ões) de lugar retomada(s) · ${removed} envio(s) abandonado(s) removido(s)${waiting ? ` · ${waiting} aguardando a próxima passada` : ""}`)
            expect(files.size).toBe(0)
        })
        it.each([
            ["a escolha do lote", "find"],
            ["a marcação antes de apagar", "findOneAndUpdate"],
        ] as const)("%s de mapas falha: o mapa aguarda e a ambientação apagada continua contada", async (_, method) => {
            await abandoned("Solta")
            await abandonedMap()
            await age(25)
            const spy = vi.spyOn(MapAssets, method).mockImplementationOnce((() => {
                throw new Error("banco fora do ar")
            }) as never)
            try {
                expect(await routine()).toBe(`0 preparação(ões) de lugar retomada(s) · 1 envio(s) abandonado(s) removido(s) · 1 aguardando a próxima passada · ${stopped}`)
            } finally {
                spy.mockRestore()
            }
            expect(files.size).toBe(1)
            expect(await routine()).toBe("0 preparação(ões) de lugar retomada(s) · 1 envio(s) abandonado(s) removido(s)")
            expect(files.size).toBe(0)
        })
        it.each([
            ["a rotina segue", false],
            ["a rotina falha em seguida", true],
        ])("outra limpeza da campanha apaga antes do lote e %s: nada aguarda nem conta como falha", async (_, fails) => {
            const { key } = await abandoned("Solta")
            await age(25)
            const { cleanFiles } = await import("@/features/campaigns/server/media/files")
            // A primeira escrita da rotina vem depois de ela ler a fila e antes de escolher o lote.
            const update = vi.spyOn(Assets, "updateMany").mockImplementationOnce((async () => {
                expect(await cleanFiles(world.id)).toMatchObject([{ removed: true }])
                if (fails) throw new Error("banco fora do ar")
            }) as never)
            try {
                expect(await routine()).toBe(`0 preparação(ões) de lugar retomada(s) · 0 envio(s) abandonado(s) removido(s)${fails ? ` · ${stopped}` : ""}`)
                expect(update).toHaveBeenCalledTimes(2)
            } finally {
                update.mockRestore()
            }
            expect(files.has(key)).toBe(false)
            expect(await Assets.countDocuments({ campaignId: world.id })).toBe(0)
        })
        it("o mapa que o armazenamento recusou continua no aviso até sair", async () => {
            await abandonedMap()
            await age(25)
            store.deleteFile.mockRejectedValueOnce(new Error("recusado"))
            expect(await routine()).toContain("0 envio(s) abandonado(s) removido(s) · 1 exclusão(ões) não concluída(s)")
            // A nova tentativa espera dez minutos: até lá não há falha nova.
            expect(await routine()).toBe("0 preparação(ões) de lugar retomada(s) · 0 envio(s) abandonado(s) removido(s) · 1 aguardando a próxima passada")
            await MapAssets.collection.updateMany({ campaignId: world.id }, { $set: { updatedAt: new Date(Date.now() - 660000) } })
            expect(await routine()).toContain("1 envio(s) abandonado(s) removido(s)")
            expect(await MapAssets.countDocuments({ campaignId: world.id })).toBe(0)
        })
    })
    it("a retomada não cria outro mapa nem outra imagem", async () => {
        const source = await addImage("Planta")
        await start()
        await work()
        const edit = { ...NO_EDIT, area: { x: 0, y: 0, w: 0.5, h: 1 } }
        await choose("both", source, edit)
        const before = [await Maps.countDocuments({ campaignId: world.id }), await Assets.countDocuments({ campaignId: world.id }), await MapVersions.countDocuments({ campaignId: world.id })]
        // O servidor caiu depois de gravar e antes de anotar: a posse venceu e a parte continua na fila.
        await scenePreps().updateOne({ _id: CRYPT }, { $set: { tasks: ["image"], "image.state": "queued", claim: "morto", until: Date.now() - 1, next: 0 } })
        expect(await recoverPlaces()).toBe(1)
        await vi.waitFor(async () => expect((await place()).run).toMatchObject({ running: false, image: { state: "done" } }))
        expect([await Maps.countDocuments({ campaignId: world.id }), await Assets.countDocuments({ campaignId: world.id }), await MapVersions.countDocuments({ campaignId: world.id })]).toEqual(before)
    })
    it("a falha de uma cena não segura a outra, e só ela é refeita", async () => {
        const [lost, good] = [await addImage("Perdida"), await addImage("Boa")]
        const { key } = (await Assets.findById(lost.id).lean())!
        const kept = files.get(key)!
        files.delete(key)
        await start([CRYPT, TOWER])
        await work()
        const edit = { ...NO_EDIT, rotation: 180 as const }
        await choose("map", lost, edit)
        await choose("map", good, edit, TOWER)
        expect((await place()).run!.image).toMatchObject({ state: "failed", failure: expect.stringContaining("não está mais disponível") })
        const other = (await place(TOWER)).run!
        expect(other.image.state).toBe("done")
        files.set(key, kept)
        await post("retry")
        await work()
        expect((await place()).run!.image.state).toBe("done")
        expect((await place(TOWER)).run!.revision).toBe(other.revision)
    })
    it("recusa a escolha feita sobre uma versão antiga", async () => {
        const source = await addImage("Planta")
        await start()
        await work()
        await read(api(`${CRYPT}/choose`, "POST", { kind: "map", source, edit: NO_EDIT, name: "x" }, { rev: 99 }), 409)
    })
})

describe("conferência por IA", () => {
    it("só chama com custo autorizado, uma vez por imagem, e nada é aplicado sozinho", async () => {
        const source = await addMap("Cripta do duque")
        await start([CRYPT], 1)
        await work()
        const { run } = await place()
        expect(ai.generate).toHaveBeenCalledTimes(1)
        expect(run!.inspection).toMatchObject({ state: "done", grid: true, findings: [{ kind: "secret-door", text: "Porta secreta" }] })
        expect(run).toMatchObject({ kind: null, source: null, review: { findings: [] } })
        expect((await bytesOf(source.id)).asset.exposure).toBeUndefined()
        await start([CRYPT], 1)
        await work()
        expect(ai.generate).toHaveBeenCalledTimes(1)
    })
    it("o lote para no teto", async () => {
        await addMap("Cripta do duque")
        await addMap("Torre submersa")
        await start([CRYPT, TOWER], 0.015)
        await work()
        const states = (await load()).places.map((row) => row.run!.inspection!.state).sort()
        expect(states).toEqual(["done", "failed"])
    })
    it("uma chamada enviada e interrompida não se repete sozinha", async () => {
        await addMap("Cripta do duque")
        ai.generate.mockImplementation(async ({ dispatch }: { dispatch: () => Promise<void> }) => {
            await dispatch()
            throw new Error("segredo do provedor")
        })
        await start([CRYPT], 1)
        await work()
        await work()
        const { run } = await place()
        expect(ai.generate).toHaveBeenCalledTimes(1)
        expect(run!.inspection).toMatchObject({ state: "failed", failure: expect.stringContaining("pode ter sido cobrada") })
        expect(JSON.stringify(run)).not.toContain("segredo do provedor")
    })
    it("sem imagem não há chamada, e desligada recusa o pedido", async () => {
        await start([CRYPT], 1)
        await work()
        expect(ai.generate).not.toHaveBeenCalled()
        ai.available = false
        expect((await start([CRYPT], 1, 409)).code).toBe("AI_UNAVAILABLE")
    })
})

describe("jogadores", () => {
    it("o mapa “Só mestre” só é publicado com confirmação", async () => {
        const source = await addMap("Cripta", { exposure: "master" })
        const scene = await addScene("Cripta", source)
        state.user = U.gm
        const refused = await sceneApi(`${scene}/activate`, "POST", 0, 1)
        expect(refused.status).toBe(409)
        expect((await refused.json()).code).toBe("MASTER_ONLY")
        expect((await CampaignModel.findById(world.id).lean())!.table?.activeScene ?? null).toBeNull()
        // A confirmação sem dizer o que foi mostrado não vale.
        expect((await sceneApi(`${scene}/activate`, "POST", 0, 1, true)).status).toBe(409)
        const seen = publicationStamp([{ id: scene, mapVersionId: source.versionId, exposure: "master" }])
        expect((await sceneApi(`${scene}/activate`, "POST", 0, 1, true, seen)).status).toBe(200)
    })
    it("a confirmação vale só para os andares, as versões e as marcas que a janela mostrou", async () => {
        const [low, high, other] = [await addMap("Térreo", { exposure: "master" }), await addMap("Sótão"), await addMap("Sótão secreto", { exposure: "master" })]
        const [ground, attic] = [await addScene("Térreo", low), await addScene("Sótão", high)]
        await Places.create({ campaignId: world.id, name: "Casa", unit: "m", revision: 1, operation: op(), floors: [{ sceneId: ground, name: "Térreo", elevation: 0 }, { sceneId: attic, name: "Sótão", elevation: 3 }] })
        const seen = (map: typeof high, exposure?: "master") => publicationStamp([{ id: ground, mapVersionId: low.versionId, exposure: "master" }, { id: attic, mapVersionId: map.versionId, exposure }])
        const first = seen(high)
        state.user = U.gm
        // Outra aba troca o mapa do sótão com a janela aberta: a cena principal e a mesa continuam na mesma revisão.
        await Scenes.updateOne({ _id: attic }, { mapId: other.id, mapVersionId: other.versionId, revision: 2 })
        const refused = await sceneApi(`${ground}/activate`, "POST", 0, 1, true, first)
        expect([refused.status, (await refused.json()).code]).toEqual([409, "PUBLICATION_CHANGED"])
        expect((await CampaignModel.findById(world.id).lean())!.table?.activeScene ?? null).toBeNull()
        // Só a marca mudou: também pede outra confirmação.
        const second = seen(other)
        expect((await (await sceneApi(`${ground}/activate`, "POST", 0, 1, true, second)).json()).code).toBe("PUBLICATION_CHANGED")
        expect((await sceneApi(`${ground}/activate`, "POST", 0, 1, true, seen(other, "master"))).status).toBe(200)
        expect((await CampaignModel.findById(world.id).lean())!.table!.floors!.map((floor) => floor.mapVersionId)).toEqual([low.versionId, other.versionId])
    })
    it("conferir libera só a imagem mostrada, mesmo que o mapa ganhe outra no meio", async () => {
        const source = await addMap("Cripta")
        await start([CRYPT, TOWER])
        await work()
        await choose("map", source)
        const shown = (await place()).run!
        // Outro lugar usa o mesmo mapa e troca a imagem dele com a conferência deste aberta.
        await choose("map", source, { ...NO_EDIT, covers: [{ mode: "fill", area: { x: 0.2, y: 0.4, w: 0.1, h: 0.2 } }] }, TOWER)
        const fresh = await bytesOf(source.id)
        await read(api(`${CRYPT}/review`, "POST", { exposure: "players", findings: [] }, { rev: shown.revision }), 202)
        expect((await bytesOf(source.id)).asset.exposure).toBeUndefined()
        const after = await place()
        expect(after.run!.image.map).toMatchObject({ versionId: source.versionId, image: shown.image.map!.image, exposure: "players", replacedBy: String(fresh.version._id) })
        expect((await post("link", { name: "Cripta" }, 409)).code).toBe("IMAGE_CHANGED")
        expect(await Scenes.countDocuments({ campaignId: world.id })).toBe(0)
        // O outro lugar segue com a imagem dele, ainda por conferir.
        expect((await place(TOWER)).run!.image.map).toMatchObject({ exposure: null, replacedBy: null })
    })
    it("a conferência sobre uma revisão antiga não marca nenhuma imagem", async () => {
        const source = await addMap("Cripta")
        await start()
        await work()
        const { run } = await choose("map", source)
        await read(api(`${CRYPT}/review`, "POST", { exposure: "players", findings: [] }, { rev: run!.revision - 1 }), 409)
        expect((await bytesOf(source.id)).asset.exposure).toBeUndefined()
    })
    it("recalibrar o mesmo arquivo continua valendo para a conferência feita", async () => {
        const source = await addMap("Cripta", { calibrated: false })
        await start()
        await work()
        await choose("map", source)
        await review()
        const { version } = await bytesOf(source.id)
        const next = await MapVersions.create({ campaignId: world.id, operation: op(), createdBy: U.gm, command: "calibrate", mapId: source.id, version: 2, assetId: version.assetId, grid: { ...initialGrid, size: 50 }, calibrated: true })
        await Maps.updateOne({ _id: source.id }, { currentVersionId: String(next._id), revision: 2 })
        expect((await place()).run!.image.map).toMatchObject({ versionId: String(next._id), calibrated: true, exposure: "players", replacedBy: null })
        await post("link", { name: "Cripta" })
        expect((await place()).linked!.mapVersionId).toBe(String(next._id))
    })
    it("a imagem da origem não fica guardada no navegador", async () => {
        const { id } = await addImage("Segredo")
        state.user = U.gm
        const res = await scenePrepRoute(new NextRequest(`http://localhost/?source=media&id=${id}`), { params: Promise.resolve({ id: world.id, path: ["source"] }) as Promise<{ id: string }> })
        expect([res.status, res.headers.get("Content-Type"), res.headers.get("Cache-Control")]).toEqual([200, "image/jpeg", "private, no-store"])
    })
    it("a imagem “Só mestre” não é compartilhada sem confirmação", async () => {
        const { id } = await addImage("Segredo", { exposure: "master", revision: 1 })
        expect((await read(media(`${id}/shares`, "POST", { recipients: "all" }), 409)).code).toBe("MASTER_ONLY")
    })
    it("a imagem “Só mestre” não chega aos jogadores pelo diário, e liberá-la destrava", async () => {
        const { id } = await addImage("Segredo", { exposure: "master", revision: 1 })
        const body = { title: "Porta", body: "Um corredor.", attachments: [id] }
        // Só para o mestre, a imagem pode ficar na entrada.
        const entry = await addEntry({ ...body, visibility: { mode: "master", memberIds: [] } })
        expect((await editEntry(entry.id, entry.revision, { ...body, visibility: party }, 400)).code).toBe("MASTER_ONLY")
        await read(journal(`entries/${entry.id}`, "GET", undefined, { as: U.A }), 404)
        await read(api("exposure", "POST", { target: "image", id, exposure: "players" }))
        const shown = await editEntry(entry.id, entry.revision, { ...body, visibility: party })
        // Marcar depois avisa que já está à vista e não impede salvar o resto da entrada.
        expect(await read(api("exposure", "POST", { target: "image", id, exposure: "master" }))).toEqual({ exposure: "master", shown: true })
        await editEntry(entry.id, shown.revision, { ...body, body: "Um corredor longo.", visibility: party })
    })
    it("a cena que já aconteceu não é mais preparada", async () => {
        const entry = await addEntry({ kind: "event", title: "O duque caiu" })
        await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": CRYPT }, { $set: { "nodes.$.entryId": entry.id } })
        expect((await place()).played).toBe(false)
        await happen(entry.id, entry.revision)
        expect((await place()).played).toBe(true)
        await start([CRYPT], null, 409)
    })
    it("a decisão vale para o mapa e para a imagem do lugar, e o recorte de um segredo nasce “Só mestre”", async () => {
        const secret = await addMap("Cripta", { exposure: "master" })
        await start()
        await work()
        const { run } = await choose("both", secret, { ...NO_EDIT, area: { x: 0, y: 0, w: 0.5, h: 1 } })
        expect([run!.image.map!.exposure, run!.image.asset!.exposure]).toEqual(["master", "master"])
        await review("players")
        const after = (await place()).run!
        expect([after.image.map!.exposure, after.image.asset!.exposure]).toEqual(["players", "players"])
        // A imagem de onde o recorte saiu continua como estava.
        const original = await MapVersions.findById(secret.versionId).lean()
        expect((await MapAssets.findById(original!.assetId).lean())!.exposure).toBe("master")
    })
    it("quem joga não lê nem muda a preparação", async () => {
        await start()
        await read(api(`sessions/${NIGHT}`, "GET", undefined, { as: U.A }), 403)
        await read(api("start", "POST", { sessionId: NIGHT, scenes: [CRYPT], limitUsd: null }, { as: U.A }), 403)
    })
})

describe("vínculo", () => {
    const ready = async (kind = "map") => {
        const source = await addMap("Cripta")
        await start()
        await work()
        await choose(kind, source)
        return source
    }
    it("exige conferência e calibração, cria a cena privada e não muda a mesa", async () => {
        const source = await addMap("Cripta", { calibrated: false })
        await start()
        await work()
        await choose("both", source)
        expect((await post("link", { name: "Cripta" }, 409)).code).toBe("UNCHECKED")
        await review()
        expect((await post("link", { name: "Cripta" }, 409)).code).toBe("UNCALIBRATED")
        await calibrate(source.id)
        await post("link", { name: "Cripta" })
        const row = await place()
        expect(row.linked).toMatchObject({ name: "Cripta", mapVersionId: source.versionId, live: false })
        expect(row.imageId).toBe(row.run!.image.asset!.id)
        expect((await CampaignModel.findById(world.id).lean())!.table?.activeScene ?? null).toBeNull()
    })
    it("a conferência compara com o texto de quando o mapa foi escolhido, e não de quando foi ligado", async () => {
        const mark = async () => (await readyMarks().find({ key: `place:${CRYPT}` }).toArray()).map(({ stamp, of }) => ({ stamp, of }))
        const rewrite = (summary: string) => CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": CRYPT }, { $set: { "nodes.$.summary": summary } })
        await readyMarks().deleteMany({})
        await ready()
        const chosen = await groundOf(world.id, CRYPT)
        await rewrite("Um corredor estreito.")
        await review()
        await post("link", { name: "Cripta" })
        const { sceneId } = await place()
        expect(await mark()).toEqual([{ stamp: chosen, of: sceneId }])
        const later = await groundOf(world.id, CRYPT)
        expect(later).not.toBe(chosen)

        // Outro mapa na mesma cena, escolhido já com o texto novo.
        await choose("map", await addMap("Corredor"))
        await review()
        await post("link", { name: "Corredor", replace: true })
        expect(await mark()).toContainEqual({ stamp: later, of: (await place()).sceneId })
    })
    it("ligar só a ilustração não toca na marca do mapa, nem ao religar a mesma cena depois", async () => {
        const marks = async () => Object.fromEntries((await readyMarks().find({ key: `place:${CRYPT}` }).toArray()).map(({ stamp, of }) => [of, stamp]))
        const relink = async (id: string) => {
            for (const sceneId of [null, id]) await editPlan(world.id, U.gm, (await load()).planRevision, op(), [{ type: "update", id: CRYPT, changes: { sceneId } }])
        }
        await readyMarks().deleteMany({})
        await ready()
        await review()
        await post("link", { name: "Cripta" })
        const old = await groundOf(world.id, CRYPT)
        const sceneId = (await place()).sceneId!
        await CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": CRYPT }, { $set: { "nodes.$.summary": "Um corredor estreito." } })
        const now = await groundOf(world.id, CRYPT)
        expect(now).not.toBe(old)

        await choose("ambience", await addImage("Corredor"))
        await review()
        await post("link", { name: "Corredor" })
        const { imageId } = await place()
        expect(await marks()).toEqual({ [sceneId]: old, [imageId!]: now })
        // Religar a mesma ilustração não muda o plano.
        await post("link", { name: "Corredor" })
        expect(await marks()).toEqual({ [sceneId]: old, [imageId!]: now })
        await relink(sceneId)
        expect((await marks())[sceneId]).toBe(old)
        // Outro mapa escolhido e ainda não ligado: a cena de antes continua sendo do texto de antes.
        await choose("map", await addMap("Outro"))
        await relink(sceneId)
        expect((await marks())[sceneId]).toBe(old)
    })
    it("ligar duas vezes não cria duas cenas", async () => {
        await ready()
        await review()
        await post("link", { name: "Cripta" })
        await post("link", { name: "Cripta" })
        expect(await Scenes.countDocuments({ campaignId: world.id })).toBe(1)
        const doc = await CampaignPlans.findOne({ campaignId: world.id }).lean<CampaignPlanDoc>()
        expect(doc!.revision).toBe(2)
    })
    it("só ambientação liga a imagem e nenhuma cena", async () => {
        await ready("ambience")
        await review()
        await post("link", { name: "Cripta" })
        expect(await place()).toMatchObject({ linked: null, imageId: expect.any(String) })
        expect(await Scenes.countDocuments({ campaignId: world.id })).toBe(0)
    })
    it("cobrir depois leva as paredes da mesma cena, sem mexer na publicada", async () => {
        const source = await ready()
        await review()
        await post("link", { name: "Cripta" })
        const { linked } = (await place()) as PlaceDto & { linked: { id: string } }
        const graph: Graph = corridor()
        await Barriers.updateOne({ campaignId: world.id, sceneId: linked.id }, { $set: { live: graph, stamp: "a" } }, { upsert: true })
        const covers = [{ mode: "blur" as const, area: { x: 0.2, y: 0.4, w: 0.1, h: 0.2 } }]
        await choose("map", source, { ...NO_EDIT, covers })
        await review()
        await post("link", { name: "Cripta" })
        const after = await place()
        expect(after.linked).toMatchObject({ id: linked.id, walls: 1, doors: 1, mapVersionId: after.run!.image.map!.versionId })
        expect(await Scenes.countDocuments({ campaignId: world.id })).toBe(1)
        expect((await Barriers.findOne({ campaignId: world.id, sceneId: linked.id }).lean())!.live.walls).toHaveLength(1)
    })
    it("um giro de 180° tem as mesmas medidas e não reaproveita as paredes", async () => {
        const source = await addImage("Masmorra")
        await start()
        await work()
        const area = { x: 0, y: 0, w: 0.5, h: 1 }
        const settle = async (edit: ImageEdit) => {
            const { run } = await choose("map", source, edit)
            await review()
            await calibrate(run!.image.map!.id)
            return run!.image.map!
        }
        const upright = await settle({ ...NO_EDIT, area })
        await post("link", { name: "Masmorra" })
        const first = (await place()).linked!.id
        await Barriers.updateOne({ campaignId: world.id, sceneId: first }, { $set: { live: corridor(), stamp: "a" } }, { upsert: true })
        // Só cobrir continua nas mesmas coordenadas: a cena e as paredes ficam.
        await settle({ ...NO_EDIT, area, covers: [{ mode: "fill", area: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 } }] })
        await post("link", { name: "Masmorra" })
        expect((await place()).linked).toMatchObject({ id: first, walls: 1 })
        const flipped = await settle({ ...NO_EDIT, rotation: 180, area: { ...area, x: 0.5 } })
        expect(flipped).toMatchObject({ id: upright.id, width: upright.width, height: upright.height })
        expect((await post("link", { name: "Masmorra" }, 409)).code).toBe("SCENE_LINKED")
        await post("link", { name: "Masmorra", replace: true })
        const after = (await place()).linked!
        expect(after.id).not.toBe(first)
        expect(after).toMatchObject({ mapVersionId: flipped.versionId, walls: 0, doors: 0 })
        expect((await Barriers.findOne({ campaignId: world.id, sceneId: first }).lean())!.live.walls).toHaveLength(1)
    })
    it("a confirmação de troca vale só para a cena que ela mostrou", async () => {
        await ready()
        await review()
        const [a, b] = [await addScene("Cena A", await addMap("A")), await addScene("Cena B", await addMap("B"))]
        const relink = (sceneId: string) => CampaignPlans.updateOne({ campaignId: world.id, "nodes.id": CRYPT }, { $set: { "nodes.$.sceneId": sceneId }, $inc: { revision: 1 } })
        await relink(a)
        const { planRevision } = await load()
        const seen = { sceneId: a, planRevision }
        expect((await post("link", { name: "Nova", seen }, 409)).code).toBe("SCENE_LINKED")
        await relink(b)
        const total = await Scenes.countDocuments({ campaignId: world.id })
        expect((await post("link", { name: "Nova", replace: true, seen }, 409)).code).toBe("REVISION_CONFLICT")
        expect((await place()).linked).toMatchObject({ id: b })
        expect(await Scenes.countDocuments({ campaignId: world.id })).toBe(total)
    })
    it("outra cena já ligada só é trocada com confirmação, e continua existindo", async () => {
        const source = await ready()
        await review()
        await post("link", { name: "Cripta" })
        const first = (await place()).linked!.id
        const other = await addMap("Outra planta", { exposure: "players" })
        expect(other.id).not.toBe(source.id)
        await choose("map", other)
        expect((await post("link", { name: "Nova" }, 409)).code).toBe("SCENE_LINKED")
        await post("link", { name: "Nova", replace: true })
        expect((await place()).linked!.id).not.toBe(first)
        expect(await Scenes.exists({ _id: first })).toBeTruthy()
    })
})

describe("prévia como jogador", () => {
    const preview = async (sceneId: string, query: string, as = U.gm) => {
        state.user = as
        return scenePreviewRoute(new NextRequest(`http://localhost/?${query}`), { params: Promise.resolve({ id: world.id, sceneId }) })
    }
    const prepare = async (graph: Graph) => {
        const source = await addMap("Cripta")
        const scene = await Scenes.create({ campaignId: world.id, createdBy: U.gm, name: "Cripta", mapId: source.id, mapVersionId: source.versionId, grid: { ...initialGrid, size: 70 }, revision: 1 })
        await Barriers.create({ campaignId: world.id, sceneId: String(scene._id), live: { enabled: true, vertices: [], walls: [], doors: [] }, draft: graph, stamp: "a", draftStamp: "b" })
        return String(scene._id)
    }
    it("usa as paredes do rascunho, esconde a porta secreta e não grava nada", async () => {
        const id = await prepare(corridor(false, true))
        const before = JSON.stringify([await Barriers.find({ sceneId: id }).lean(), await Scenes.findById(id).lean()])
        const res = await preview(id, "x=35&y=35")
        const body = await res.json()
        expect(res.status, JSON.stringify(body)).toBe(200)
        const data = body.data as ScenePreviewDto
        expect(data.vision.empty).toBe(false)
        expect(data.vision.walls!.length).toBeGreaterThan(0)
        expect(data.doors).toEqual([])
        expect(JSON.stringify(data)).not.toMatch(/secret|"draft"/)
        expect(data.members.map((row) => row.id).sort()).toEqual([world.a, world.b].sort())
        expect(JSON.stringify([await Barriers.find({ sceneId: id }).lean(), await Scenes.findById(id).lean()])).toBe(before)
    })
    it("mostra a porta comum e é só do mestre", async () => {
        const id = await prepare(corridor())
        expect((await (await preview(id, "x=35&y=35")).json()).data.doors).toHaveLength(1)
        expect((await preview(id, "x=35&y=35", U.A)).status).toBe(403)
        expect((await preview(id, "x=35")).status).toBe(400)
    })
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(() => fresh())
    /** Escolhe uma imagem cujo arquivo sumiu: a preparação falha. */
    async function lost() {
        const source = await addImage("Perdida")
        const { key } = (await Assets.findById(source.id).lean())!
        const kept = files.get(key)!
        files.delete(key)
        await start()
        await work()
        await choose("map", source, { ...NO_EDIT, rotation: 180 })
        return () => files.set(key, kept)
    }

    it("cada tarefa da cena é uma medição, com a espera separada", async () => {
        const source = await addMap("Cripta do duque")
        await start([CRYPT, TOWER])
        // Sem `work`, que zera a hora em que a tarefa entrou na fila.
        await sweepPlaces({ schedule: false })
        expect(results("scene.prepare")).toEqual({ ok: 2 })
        expect(preparation("wait_seconds_count")).toEqual({ "scene.prepare": 2 })
        expect(preparation("requests_total")).toEqual({ "scene.prepare/batch": 2 })
        await choose("map", source)
        expect(results("scene.prepare")).toEqual({ ok: 3 })
        expect(preparation("requests_total")).toEqual({ "scene.prepare/batch": 2, "scene.prepare/one": 1 })
        expect(preparation("operation_duration_seconds_count", "scene.prepare")).toEqual({ "": 3 })
        expect(preparation("resumes_total")).toEqual({})
        expect((await scenePreps().findOne({ _id: CRYPT }))!.metered).toBeUndefined()
    })

    it("a conferência com a IA só vira pedido quando há imagem: cada pedido tem um desfecho", async () => {
        await start([CRYPT], 1)
        await work()
        expect((await place()).run!.inspection).toBeNull()
        expect([preparation("requests_total"), results("scene.prepare")]).toEqual([{ "scene.prepare/one": 1 }, { ok: 1 }])
        fresh()
        // Num lote, só a cena que tem imagem.
        await addMap("Cripta do duque")
        await start([CRYPT, TOWER], 1)
        await work()
        expect(ai.generate).toHaveBeenCalledTimes(1)
        expect([preparation("requests_total"), results("scene.prepare")]).toEqual([{ "scene.prepare/batch": 3 }, { ok: 3 }])
    })

    it("parar ou falhar antes de achar a imagem encerra só a procura; depois, só a conferência", async () => {
        await addMap("Cripta do duque")
        await start([CRYPT], 1)
        await post("cancel")
        expect([preparation("requests_total"), results("scene.prepare")]).toEqual([{ "scene.prepare/one": 1 }, { cancelled: 1 }])
        fresh()
        await start([CRYPT], 1)
        ai.generate.mockImplementationOnce(async () => {
            throw new Error("fora")
        })
        await scenePreps().updateMany({}, { $set: { tasks: ["origin", "inspect"], sessionId: NIGHT } })
        await editPlan(world.id, U.gm, (await load()).planRevision, op(), [{ type: "remove", id: CRYPT }])
        await work()
        const { ok, ...failed } = results("scene.prepare")
        expect([preparation("requests_total"), ok, Object.values(failed)]).toEqual([{ "scene.prepare/one": 1 }, undefined, [1]])
        fresh()
        await start([TOWER], 1)
        await scenePreps().updateOne({ _id: TOWER }, { $set: { tasks: ["inspect"] } })
        await post("cancel", {}, 202, TOWER)
        expect(results("scene.prepare")).toEqual({ cancelled: 1 })
    })

    it("a que falhou conta uma vez, e tentar de novo é outra medição, com o tempo dela", async () => {
        const restore = await lost()
        expect((await place()).run!.image.state).toBe("failed")
        const { ok, ...failed } = results("scene.prepare")
        expect(ok).toBe(1)
        expect(Object.values(failed)).toEqual([1])
        expect(Object.values(preparation("failures_total"))).toEqual([1])
        expect((await scenePreps().findOne({ _id: CRYPT }))!.metered).toBeUndefined()
        restore()
        await post("retry")
        await work()
        expect(results("scene.prepare")).toEqual({ ...failed, ok: 2 })
        expect(preparation("resumes_total")).toEqual({ "scene.prepare/master": 1 })
    })

    it("a que caiu no meio é retomada e ainda tem um só desfecho, contado desde o início", async () => {
        await start()
        await scenePreps().updateOne({ _id: CRYPT }, { $set: { claim: "morto", until: Date.now() - 1, next: 0, metered: { round: "origin", at: Date.now() - 600_000 } } })
        await work()
        expect(results("scene.prepare")).toEqual({ ok: 1 })
        expect(preparation("resumes_total")).toEqual({ "scene.prepare/interrupted": 1 })
        expect(preparation("operation_duration_seconds_sum")["scene.prepare"]).toBeGreaterThanOrEqual(600)
    })

    it("parar conta o que estava na fila, e nada mais termina por ela", async () => {
        await start()
        await post("cancel")
        await work()
        expect(results("scene.prepare")).toEqual({ cancelled: 1 })
    })

    it("a cena criada conta uma vez, ligar de novo não conta, e a corrigida é aproveitada", async () => {
        const source = await addMap("Cripta")
        await start()
        await work()
        await choose("map", source)
        await review()
        for (let i = 0; i < 2; i++) await post("link", { name: "Cripta" })
        expect(preparation("items_total")).toEqual({ "scenes/created": 1 })
        await choose("map", source, { ...NO_EDIT, covers: [{ mode: "blur", area: { x: 0.2, y: 0.4, w: 0.1, h: 0.2 } }] })
        await review()
        for (let i = 0; i < 2; i++) await post("link", { name: "Cripta" })
        expect(preparation("items_total")).toEqual({ "scenes/created": 1, "scenes/reused": 1 })
    })

    it("desligada, a preparação segue igual e nada é gravado para ela", async () => {
        telemetry.configure({ enabled: false })
        await start()
        await work()
        expect((await place()).run!.origin.state).toBe("waiting")
        expect((await scenePreps().findOne({ _id: CRYPT }))!.metered).toBeUndefined()
        expect(telemetry.render()).not.toContain("dndicas_preparation")
    })

    it("nenhum nome ou identificador sai na coleta", async () => {
        const source = await addMap("Cripta do duque")
        await start()
        await work()
        await choose("map", source)
        await review()
        await post("link", { name: "Cripta" })
        expect(telemetry.render()).not.toMatch(new RegExp(`Cripta|duque|${CRYPT}|${source.id}|${world.id}|${U.gm}`))
    })
})
