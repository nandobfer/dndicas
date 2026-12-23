import { createHash, randomUUID } from "node:crypto"
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { CampaignModel } from "@/features/campaigns/models"
import type { AssemblyDto, AssemblyEstimateDto, AssemblyReviewDto, AtlasPlaceDto } from "@/features/campaigns/atlas/types"
import { Atlases, AtlasJourneys, AtlasMarks, AtlasNodes } from "@/features/campaigns/models/atlas"
import { assemblies, atlasPages, placements } from "@/features/campaigns/models/atlas-assembly"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { Maps, MapAssets } from "@/features/campaigns/models/maps"
import { materials, parts, versions, type MaterialDoc, type PartDoc, type VersionDoc } from "@/features/campaigns/models/materials"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { structures, structureStages, type StructureDoc } from "@/features/campaigns/models/structure"
import { requestAssembly } from "@/features/campaigns/server/atlas/assembly/request"
import { recoverAssemblies } from "@/features/campaigns/server/atlas/assembly/recovery"
import { sweepAssemblies } from "@/features/campaigns/server/atlas/assembly/worker"
import { instance } from "@/features/campaigns/server/materials/uploads"
import { logger } from "@/lib/logger"
import { pdf } from "../materials/files"
import { files } from "../materials/mocks"
import { add, plan } from "../plan/build"
import { ai, resetStructurer } from "../structure/mocks"
import { editEntry, read, setupWorld, world } from "../world/fixture"
import { U } from "../world/mocks"
import { addJourney, addLocation, addMap, addMark, addPlace, atlas, buildRegion, imageOf, mapOf, overview, party, patchPlace, stop } from "./fixture"

const vision = vi.hoisted(() => ({ available: true }))
vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => ({ ...(await import("../world/mocks")).storage, ...(await import("../materials/mocks")).store }))
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("../structure/mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../structure/mocks")).structurer)
vi.mock("@/features/ai/server/battlemaps", () => ({ loadBattlemap: async () => ({ settings: { vision: { enabled: true, provider: "openai", model: "olho", instructions: "Confira.", maxOutputTokens: 2000 } } }) }))
vi.mock("@/features/ai/server/settings", async (original) => ({ ...(await original<object>()), availability: async () => ({ available: vision.available, reason: null }) }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => [U.gm, U.A, U.B] }))

setupWorld()
beforeAll(() => {
    process.env.MATERIAL_READER_INLINE = "1"
})

/** O que a IA simulada sabe: o vínculo de cada lugar, de que lugar é cada página e o que está escrito nos mapas, na ordem lida. */
type Link = [to: string, type: string, quote: string]
const known = { links: {} as Record<string, Link[]>, numbers: {} as Record<string, string>, scenes: {} as Record<string, [string, string]>, pages: {} as Record<string, { place?: string; name?: string; sure?: boolean }>, readings: [] as (unknown[] | Error)[] }
type Call = { instructions: string; prompt: string; messages?: unknown; dispatch: () => Promise<void> }
const block = (prompt: string, tag: string) => new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(prompt)?.[1] ?? ""
const kind = (call: Call) => (call.messages ? "reading" : call.instructions.includes("Organize os lugares") ? "places" : "maps")
const calls = (only?: string) => (ai.generate.mock.calls as unknown as [Call][]).map(([call]) => kind(call)).filter((row) => !only || row === only)
const label = (text: string, x: number, y: number, sure = true) => ({ text, area: [x - 20, y - 10, x + 20, y + 10], point: [x, y], sure })

beforeEach(async () => {
    files.clear()
    resetStructurer()
    vision.available = true
    Object.assign(known, { links: {}, numbers: {}, scenes: {}, pages: {}, readings: [] })
    ai.generate.mockImplementation((async (call: Call) => {
        await ai.before?.(kind(call) as never)
        await call.dispatch()
        if (kind(call) === "reading") {
            const labels = known.readings.shift() ?? []
            if (labels instanceof Error) throw labels
            return { text: JSON.stringify({ map: null, labels }) }
        }
        const codes = new Map(block(call.prompt, "lista").split("\n").map((row) => row.split(" | ")).map(([code, title]) => [title!, code!]))
        const items = (tag: string) => [...block(call.prompt, tag).matchAll(/^\[(\w+)\] (.*)$/gm)].map(([, code, title]) => ({ code: code!, title: title! }))
        if (kind(call) === "maps") {
            const text = block(call.prompt, "paginas")
            return { text: JSON.stringify({ pages: items("paginas").map(({ code }) => {
                const own = Object.entries(known.pages).find(([description]) => text.split(`[${code}]`)[1]!.split("\n[P")[0]!.includes(description))?.[1] ?? {}
                return { code, place: own.place ? codes.get(own.place) : null, name: own.name ?? "", level: null, sure: own.sure ?? true }
            }) }) }
        }
        return { text: JSON.stringify({
            places: items("lugares").map(({ code, title }) => ({ code, level: null, number: known.numbers[title] ?? "", links: (known.links[title] ?? []).map(([to, type, quote]) => ({ to: codes.get(to) ?? "L999", type, quote })) })),
            scenes: items("cenas").map(({ code, title }) => ({ code, place: codes.get(known.scenes[title]?.[0] ?? "") ?? null, quote: known.scenes[title]?.[1] ?? "" })),
        }) }
    }) as never)
    await Promise.all([assemblies().deleteMany({}), placements().deleteMany({}), atlasPages().deleteMany({}), structureStages().deleteMany({}), structures().deleteMany({}), materials().deleteMany({}), versions().deleteMany({}), parts().deleteMany({}), CampaignPlans.deleteMany({}), Atlases.deleteMany({}), AtlasNodes.deleteMany({}), AtlasMarks.deleteMany({}), AtlasJourneys.deleteMany({}), Maps.deleteMany({}), MapAssets.deleteMany({})])
})

const status = () => read(atlas("assembly")) as Promise<AssemblyDto>
const estimate = () => read(atlas("assembly/estimate")) as Promise<AssemblyEstimateDto>
const work = async () => {
    await assemblies().updateMany({}, { $set: { next: 0 } })
    await sweepAssemblies({ schedule: false })
}
const begin = async () => read(atlas("assembly", "POST", undefined, { rev: (await status()).revision }))
const assemble = async () => {
    await begin()
    await work()
    return status()
}
const decide = (review: AssemblyReviewDto, body: object, code = 200) => read(atlas("assembly/review", "POST", { id: review.id, ...body }), code)
const tree = async (as = U.gm) => {
    const { places } = await overview(as)
    const title = new Map(places.map((place) => [place.id, place.title]))
    return Object.fromEntries(places.map((place) => [place.title, place.parentId ? title.get(place.parentId)! : null]))
}
const placeNamed = async (title: string): Promise<AtlasPlaceDto> => (await overview()).places.find((place) => place.title === title)!
const at = (title: string, x: number, y: number) => expect.objectContaining({ title, points: [{ x: expect.closeTo(x, -1), y: expect.closeTo(y, -1) }] })

/** O livro já lido, com uma página de mapa por descrição. */
async function addBook(...descriptions: string[]) {
    const [id, version, now] = [randomUUID() as string, randomUUID() as string, Date.now()]
    const body = pdf(descriptions.map((_, i) => ({ image: [40 * i, 90, 90] })))
    files.set(`books/${version}`, body)
    await materials().insertOne({ _id: id, campaignId: world.id, createdBy: U.gm, title: "Livro", folder: "", category: "adventure", categoryBy: "master", priority: "normal", priorityBy: "master", current: 1, latest: 1, revision: 1, createdAt: now, updatedAt: now } as MaterialDoc)
    await versions().insertOne({ _id: version, instance: instance(), campaignId: world.id, material: id, version: 1, kind: "pdf", mime: "application/pdf", key: `books/${version}`, size: body.length, hash: createHash("sha256").update(body).digest("hex"), state: "ready", total: descriptions.length, counts: { total: descriptions.length, done: descriptions.length }, createdAt: now, updatedAt: now } as unknown as VersionDoc)
    await parts().insertMany(descriptions.map((description, i) => ({ _id: `${version}:${i + 1}`, campaignId: world.id, version, n: i + 1, kind: "page", label: `Página ${i + 1}`, text: "", fold: "", names: [], headings: [], tables: [], visual: { description, map: true }, state: "done", attempts: 0, next: 0, updatedAt: now }) as unknown as PartDoc))
    return id
}

/** Costa → Phandalin → Estalagem, e a caverna ligada só por viagem, com uma sala dentro. */
async function buildCoast() {
    const bodies = { "Costa da Espada": "Região do norte.", Phandalin: "Fica na Costa da Espada.", "Estalagem Stonehill": "Fica em Phandalin.", "Wave Echo Cave": "A um dia de viagem de Phandalin.", "Twin Pools Cave": "Área 4, dentro de Wave Echo Cave." }
    const entries: Record<string, { id: string; revision: number }> = {}
    for (const [title, body] of Object.entries(bodies)) entries[title] = await addLocation(title, { body })
    known.links = { Phandalin: [["Costa da Espada", "inside", "Fica na Costa da Espada"]], "Estalagem Stonehill": [["Phandalin", "inside", "Fica em Phandalin"]], "Wave Echo Cave": [["Phandalin", "near", "A um dia de viagem de Phandalin"]], "Twin Pools Cave": [["Wave Echo Cave", "inside", "dentro de Wave Echo Cave"], ["Cidade inventada", "inside", "Área 4"]] }
    known.numbers = { "Twin Pools Cave": "4" }
    return entries as Record<keyof typeof bodies, { id: string; revision: number }>
}
const TREE = { "Costa da Espada": null, Phandalin: "Costa da Espada", "Estalagem Stonehill": "Phandalin", "Wave Echo Cave": null, "Twin Pools Cave": "Wave Echo Cave" }

describe("lugares", () => {
    it("monta a hierarquia do que já foi aprovado, tudo só do mestre, e repetir não cobra nem duplica", async () => {
        await buildCoast()
        expect(await estimate()).toMatchObject({ places: 5, maps: 0, calls: 1 })
        expect(await assemble()).toMatchObject({ state: "ready", review: [], failure: null, left: { places: 0, maps: 0 } })
        expect(await tree()).toEqual(TREE)
        expect((await overview()).places.every((place) => place.master!.visibility.mode === "master")).toBe(true)
        expect(await tree(U.A)).toEqual({})
        expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(5)
        await assemble()
        expect(calls()).toEqual(["places"])
        expect(await tree()).toEqual(TREE)
        expect(await estimate()).toMatchObject({ places: 0, calls: 0, usd: 0 })
    })

    it("um trecho que não está no texto deixa o lugar no topo, para o mestre situar", async () => {
        const entries = await buildCoast()
        known.links["Wave Echo Cave"] = [["Costa da Espada", "inside", "Fica dentro da Costa da Espada"]]
        const { review } = await assemble()
        expect(review).toEqual([expect.objectContaining({ kind: "parent", title: "Wave Echo Cave", reason: "uncertain", options: [{ entryId: entries["Costa da Espada"].id, title: "Costa da Espada" }] })])
        await decide(review[0]!, { action: "accept", target: entries["Costa da Espada"].id })
        expect(await tree()).toEqual({ ...TREE, "Wave Echo Cave": "Costa da Espada" })
        expect((await status()).review).toEqual([])
        await decide(review[0]!, { action: "dismiss" }, 409)
        await assemble()
        expect((await status()).review).toEqual([])
    })

    it("um lugar aprovado depois entra no atlas que já existe, lido sozinho", async () => {
        await buildCoast()
        await assemble()
        await addLocation("Templo de Tymora", { body: "Fica em Phandalin." })
        known.links["Templo de Tymora"] = [["Phandalin", "inside", "Fica em Phandalin"]]
        await assemble()
        expect(await tree()).toEqual({ ...TREE, "Templo de Tymora": "Phandalin" })
        const last = (ai.generate.mock.calls.at(-1) as unknown as [Call])[0]
        expect(block(last.prompt, "lugares")).toContain("Templo de Tymora")
        expect(block(last.prompt, "lugares")).not.toContain("Estalagem")
    })
})

describe("mapas", () => {
    it("liga cada página ao lugar que ela mostra e marca só quem foi lido com clareza", async () => {
        const entries = await buildCoast()
        await addBook("Mapa da região", "Planta da caverna")
        known.pages = { "Mapa da região": { place: "Costa da Espada" }, "Planta da caverna": { place: "Wave Echo Cave" } }
        known.readings = [[label("PHANDALIN", 250, 500), label("Wave Echo Cave", 750, 100, false)], [label("4", 500, 500), label("Legenda", 10, 10)]]
        expect(await estimate()).toMatchObject({ pages: 2, maps: 2, calls: 4 })
        const { review } = await assemble()
        expect(calls()).toEqual(["places", "maps", "reading", "reading"])
        const coast = await placeNamed("Costa da Espada")
        const map = await mapOf(coast.id)
        expect(map.marks).toEqual([at("Phandalin", map.image!.width * 0.25, map.image!.height * 0.5)])
        const cave = await mapOf((await placeNamed("Wave Echo Cave")).id)
        expect(cave.marks).toEqual([at("Twin Pools Cave", cave.image!.width / 2, cave.image!.height / 2)])
        // A posição duvidosa não vira ponto: espera o mestre, já com a sugestão.
        expect(review).toEqual([expect.objectContaining({ kind: "point", title: "Wave Echo Cave", placeId: coast.id, read: "Wave Echo Cave", point: { x: expect.any(Number), y: expect.any(Number) } })])
        await decide(review[0]!, { action: "accept" })
        expect((await mapOf(coast.id)).marks.map((mark) => mark.entryId)).toContain(entries["Wave Echo Cave"].id)
        // Nada muda para os jogadores: a imagem nasce sem conferência e sem versão para eles.
        expect(await tree(U.A)).toEqual({})
        expect(await MapAssets.countDocuments({ exposure: "players" })).toBe(0)
        await assemble()
        expect(calls("reading")).toHaveLength(2)
        expect([await Maps.countDocuments(), await AtlasMarks.countDocuments()]).toEqual([2, 3])
    })

    it("um mapa sem lugar certo espera o mestre dizer de onde ele é", async () => {
        const entries = await buildCoast()
        await addBook("Planta sem nome")
        const { review } = await assemble()
        expect(review).toEqual([expect.objectContaining({ kind: "map", title: "Livro, Página 1", options: [], failure: null, charged: false })])
        expect(calls("reading")).toEqual([])
        await decide(review[0]!, { action: "accept", target: entries.Phandalin.id })
        known.readings = [[label("Estalagem Stonehill", 100, 100)]]
        await work()
        expect((await mapOf((await placeNamed("Phandalin")).id)).marks).toEqual([expect.objectContaining({ title: "Estalagem Stonehill" })])
        expect((await status()).review).toEqual([])
    })

    it("cria o lugar que só o mapa conhece quando ele mostra dois lugares da campanha, e avisa", async () => {
        await buildCoast()
        await addBook("Mapa do vale")
        known.pages = { "Mapa do vale": { name: "Vale de Tresendar" } }
        known.readings = [[label("Phandalin", 200, 200), label("Wave Echo Cave", 700, 700)]]
        const { review } = await assemble()
        const valley = await placeNamed("Vale de Tresendar")
        expect(valley).toMatchObject({ parentId: null, hasMap: true, master: { visibility: { mode: "master" } } })
        expect((await mapOf(valley.id)).marks).toHaveLength(2)
        expect(review).toContainEqual(expect.objectContaining({ kind: "new", title: "Vale de Tresendar" }))
    })

    it("a falha de um mapa não afeta o outro, e o que já foi enviado só se repete a pedido", async () => {
        await buildCoast()
        await addBook("Mapa da região", "Planta da caverna")
        known.pages = { "Mapa da região": { place: "Costa da Espada" }, "Planta da caverna": { place: "Wave Echo Cave" } }
        known.readings = [new Error("segredo do provedor"), [label("4", 500, 500)]]
        const { state, review } = await assemble()
        expect(state).toBe("ready")
        expect(await placeNamed("Wave Echo Cave")).toMatchObject({ hasMap: true })
        expect(review).toEqual([expect.objectContaining({ kind: "map", failure: expect.stringContaining("pode ter sido cobrada"), charged: true })])
        expect(JSON.stringify(review)).not.toContain("segredo")
        await assemble()
        expect(calls("reading")).toHaveLength(2)
        known.readings = [[label("Phandalin", 500, 500)]]
        await decide(review[0]!, { action: "retry" })
        await work()
        expect(await placeNamed("Costa da Espada")).toMatchObject({ hasMap: true })
        expect(calls("reading")).toHaveLength(3)
    })

    it("sem a leitura de imagens, os lugares entram e os mapas ficam para depois", async () => {
        await buildCoast()
        await addBook("Mapa da região")
        known.pages = { "Mapa da região": { place: "Costa da Espada" } }
        vision.available = false
        expect(await assemble()).toMatchObject({ state: "ready", left: { maps: 1 }, ai: { text: true, vision: false } })
        vision.available = true
        expect(await assemble()).toMatchObject({ state: "ready", left: { maps: 0 } })
        expect(await placeNamed("Costa da Espada")).toMatchObject({ hasMap: true })
        expect(calls()).toEqual(["places", "maps", "reading"])
    })
})

describe("o mestre vence", () => {
    it("mover, remover, trocar o mapa e apagar um ponto continuam valendo numa nova montagem", async () => {
        const entries = await buildCoast()
        await addBook("Mapa da região")
        known.pages = { "Mapa da região": { place: "Costa da Espada" } }
        known.readings = [[label("Phandalin", 250, 500)]]
        await assemble()
        const [coast, inn, room] = await Promise.all(["Costa da Espada", "Estalagem Stonehill", "Twin Pools Cave"].map(placeNamed))
        await patchPlace(inn!.id, { parentId: coast!.id })
        const [mark] = (await mapOf(coast!.id)).marks
        await read(atlas(`marks/${mark!.id}`, "DELETE", undefined, { rev: 1 }))
        const other = await addMap({ name: "Minha costa" })
        await patchPlace(coast!.id, { map: imageOf(other) })
        await read(atlas(`nodes/${room!.id}`, "DELETE", undefined, { rev: room!.master!.revision }))
        // O texto mudou: os lugares são lidos de novo, e as decisões continuam.
        await editEntry(entries["Twin Pools Cave"].id, entries["Twin Pools Cave"].revision, { kind: "location", title: "Twin Pools Cave", body: "Área 4, dentro de Wave Echo Cave. Tem dois lagos." })
        await editEntry(entries["Estalagem Stonehill"].id, entries["Estalagem Stonehill"].revision, { kind: "location", title: "Estalagem Stonehill", body: "Fica em Phandalin, na praça." })
        await assemble()
        const { "Twin Pools Cave": _gone, ...rest } = TREE
        expect(await tree()).toEqual({ ...rest, "Estalagem Stonehill": "Costa da Espada" })
        expect((await mapOf(coast!.id)).marks).toEqual([])
        expect((await AtlasNodes.findById(coast!.id).lean())!.mapId).toBe(other.mapId)
        expect((await status()).review).toEqual([])
        expect(await placements().countDocuments({ "corrected.0": { $exists: true } })).toBeGreaterThanOrEqual(3)
    })

    it("num lugar posto à mão, a IA só preenche o mapa que falta e sugere a hierarquia", async () => {
        const entries = await buildCoast()
        const city = await addPlace({ entryId: entries.Phandalin.id })
        await addBook("Planta da cidade")
        known.pages = { "Planta da cidade": { place: "Phandalin" } }
        const { review } = await assemble()
        expect(await placeNamed("Phandalin")).toMatchObject({ id: city.id, parentId: null, hasMap: true })
        expect(review).toContainEqual(expect.objectContaining({ kind: "parent", title: "Phandalin", reason: "manual", options: [{ entryId: entries["Costa da Espada"].id, title: "Costa da Espada" }] }))
    })
})

describe("privacidade", () => {
    it("nada muda para os jogadores, nem no que já foi liberado", async () => {
        const { entries, places } = await buildRegion()
        await addLocation("Igreja", { body: "Fica em Vallaki." })
        known.links = { Igreja: [["Vallaki", "inside", "Fica em Vallaki"]], Vallaki: [["Porão das Pedras", "inside", "Vallaki"]] }
        const views = () => Promise.all([overview(U.A), overview(U.B), ...Object.values(places).map((id) => mapOf(id, U.A))])
        const before = await views()
        expect((await assemble()).state).toBe("ready")
        expect(await views()).toEqual(before)
        expect((await tree()).Igreja).toBe("Vallaki")
        expect(entries.city.id).toBeTruthy()
    })

    it("um local que os jogadores já veem fora do atlas vai para a revisão, e o mapa dele espera junto", async () => {
        const { places } = await buildRegion()
        const church = await addLocation("Igreja", { visibility: party })
        await addMark(places.city, { entryId: church.id, visibility: party })
        await addBook("Planta da igreja")
        known.pages = { "Planta da igreja": { place: "Igreja" } }
        const { review } = await assemble()
        expect(await placeNamed("Igreja")).toBeUndefined()
        expect(calls("reading")).toEqual([])
        expect(review.map((row) => row.kind).sort()).toEqual(["hidden", "map"])
        await decide(review.find((row) => row.kind === "hidden")!, { action: "accept" })
        expect(await placeNamed("Igreja")).toMatchObject({ master: { visibility: { mode: "master" } } })
        expect((await status()).review.map((row) => row.kind)).toEqual(["map"])
    })

    it("só o dono vê e comanda a montagem, e só com a campanha ativa e a IA ligada", async () => {
        await buildCoast()
        for (const [path, method, body] of [["assembly", "GET"], ["assembly/estimate", "GET"], ["assembly", "POST"], ["assembly", "DELETE"], ["assembly/review", "POST", { id: "x", action: "dismiss" }]] as const) await read(atlas(path, method, body, { as: U.A }), 403)
        ai.available = false
        expect(await read(atlas("assembly", "POST"), 409)).toMatchObject({ code: "AI_UNAVAILABLE" })
        await requestAssembly(world.id, U.gm, "structure")
        expect(await assemblies().countDocuments()).toBe(0)
        ai.available = true
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        await read(atlas("assembly", "POST"), 409)
        expect(await status()).toMatchObject({ canEdit: false, state: null })
    })

    it("o registro de conclusão só leva ids e números", async () => {
        await buildCoast()
        const info = vi.spyOn(logger, "info")
        await assemble()
        const rows = info.mock.calls.filter(([data]) => (data as { module?: string }).module === "campaign-atlas")
        expect(rows).toHaveLength(1)
        expect(rows[0]![0]).toMatchObject({ campaignId: world.id, trigger: "master", placed: 5, review: 0, corrected: 0, maps: 0, failed: 0 })
        expect(JSON.stringify(rows)).not.toMatch(/Phandalin|Costa|Cave/)
    })
})

describe("fila e retomada", () => {
    it("dois pedidos ao mesmo tempo são uma montagem só, e um pedido no meio dela pede outra conferência", async () => {
        await buildCoast()
        await Promise.all([requestAssembly(world.id, U.gm, "structure"), requestAssembly(world.id, U.gm, "chapter")])
        expect(await assemblies().findOne({ _id: world.id })).toMatchObject({ round: 1, state: "running" })
        let late = false
        ai.before = async () => {
            if (late) return
            late = true
            await addLocation("Ruínas", { body: "Ficam longe." })
            await requestAssembly(world.id, U.gm, "session")
        }
        await work()
        expect(await assemblies().findOne({ _id: world.id })).toMatchObject({ round: 1, state: "ready" })
        expect(Object.keys(await tree())).toContain("Ruínas")
    })

    it("uma falha preserva o que já entrou, e a retomada não paga de novo", async () => {
        await buildCoast()
        await addBook("Mapa da região")
        known.pages = { "Mapa da região": { place: "Costa da Espada" } }
        ai.before = (stage) => {
            if ((stage as string) === "maps") throw new Error("fora do ar")
        }
        await begin()
        await work()
        expect((await status()).state).toBe("running")
        expect(await tree()).toEqual(TREE)
        await work()
        expect(await status()).toMatchObject({ state: "failed", failure: expect.any(String) })
        ai.before = null
        expect(await assemble()).toMatchObject({ state: "ready", failure: null })
        expect(calls("places")).toHaveLength(1)
        expect(await placeNamed("Costa da Espada")).toMatchObject({ hasMap: true })
    })

    it("uma queda durante a leitura não repete a cobrança, e o mapa espera o mestre", async () => {
        await buildCoast()
        await addBook("Mapa da região")
        known.pages = { "Mapa da região": { place: "Costa da Espada" } }
        await assemble()
        await atlasPages().updateMany({}, { $set: { state: "sent" }, $unset: { map: 1, reading: 1 } })
        await assemblies().updateOne({ _id: world.id }, { $set: { state: "running", claim: "morto", until: Date.now() - 1 } })
        await work()
        expect(calls("reading")).toHaveLength(1)
        expect((await status()).review).toContainEqual(expect.objectContaining({ kind: "map", charged: true }))
    })

    it("parar no meio não grava mais nada", async () => {
        await buildCoast()
        ai.before = () => read(atlas("assembly", "DELETE"))
        await assemble()
        expect((await status()).state).toBe("canceled")
        expect(await tree()).toEqual({})
    })

    it("a rotina acha a aprovação recente cujo pedido se perdeu, e só ela", async () => {
        const approved = (_id: string, ago: number) => ({ _id, instance: instance(), ownerId: U.gm, state: "ready", approvedAt: Date.now() - ago }) as unknown as StructureDoc
        await structures().insertMany([approved(world.id, 60_000), approved(world.other, 2 * 3_600_000)])
        expect(await recoverAssemblies()).toBeGreaterThan(0)
        expect(await assemblies().find().toArray()).toEqual([expect.objectContaining({ _id: world.id, trigger: "structure" })])
        await vi.waitFor(async () => expect((await assemblies().findOne({ _id: world.id }))!.requestedAt).toBeGreaterThan(Date.now() - 60_000))
    })
})

describe("itinerário", () => {
    const story = async () => {
        const entries = await buildCoast()
        const content = plan(add("Capítulo", "chapter"), add("Noite", "session", "Capítulo"), add("Chegada", "scene", "Noite", { involved: [entries.Phandalin.id] }), add("Os lagos", "scene", "Noite", { summary: "O grupo desce até os lagos gêmeos." }))
        await CampaignPlans.create({ campaignId: world.id, ...content, revision: 1, editedAt: new Date(), updatedBy: U.gm })
        known.scenes = { "Os lagos": ["Twin Pools Cave", "desce até os lagos gêmeos"] }
        return entries
    }
    it("propõe a rota do roteiro, com a cena sem lugar situada pela IA, e não cria a percorrida", async () => {
        const entries = await story()
        await assemble()
        expect((await AtlasJourneys.find().lean()).map((row) => [row.kind, row.visibility.mode, row.stops.map((item) => item.entryId)])).toEqual([["planned", "master", [entries.Phandalin.id, entries["Twin Pools Cave"].id]]])
        expect((await overview(U.A)).journeys).toEqual([])
        await assemble()
        expect(await AtlasJourneys.countDocuments()).toBe(1)
    })
    it("editado ou apagado pelo mestre, a IA não mexe mais", async () => {
        const entries = await story()
        await assemble()
        const [journey] = await AtlasJourneys.find().lean()
        await read(atlas(`journeys/${journey!._id}`, "DELETE", undefined, { rev: journey!.revision }))
        await assemble()
        expect(await AtlasJourneys.countDocuments()).toBe(0)
        await addJourney({ kind: "planned", name: "Minha", stops: [stop(entries.Phandalin.id)] })
        await assemble()
        expect((await AtlasJourneys.find().lean()).map((row) => row.name)).toEqual(["Minha"])
    })
})

it("uma campanha já estruturada, com 40 lugares e 7 mapas, é montada sem ler nem estruturar de novo", async () => {
    const names = Array.from({ length: 40 }, (_, i) => `Lugar ${String.fromCharCode(65 + (i % 26))}${i}`)
    for (const [i, name] of names.entries()) await addLocation(name, { body: i % 5 ? `Fica em ${names[i - (i % 5)]}.` : "" })
    known.links = Object.fromEntries(names.flatMap((name, i) => (i % 5 ? [[name, [[names[i - (i % 5)]!, "inside", `Fica em ${names[i - (i % 5)]}`]]]] : []))) as typeof known.links
    const pages = Array.from({ length: 7 }, (_, i) => `Planta ${i} do livro`)
    await addBook(...pages)
    known.pages = Object.fromEntries(pages.map((page, i) => [page, { place: names[i * 5]! }]))
    known.readings = pages.map((_, i) => [label(names[i * 5 + 1]!, 300, 300)])
    const before = await parts().find().toArray()
    const { calls: planned } = await estimate()
    await assemble()
    expect(calls()).toEqual(["places", "places", "maps", ...pages.map(() => "reading")])
    expect(planned).toBe(calls().length)
    const { places } = await overview()
    expect([places.length, places.filter((place) => place.hasMap).length, places.filter((place) => place.parentId).length]).toEqual([40, 7, 32])
    expect(await AtlasMarks.countDocuments()).toBe(7)
    expect(await parts().find().toArray()).toEqual(before)
    expect(await structures().countDocuments()).toBe(0)
})
