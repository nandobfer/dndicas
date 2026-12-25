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
import { structureItems, structures, structureStages, type StructureDoc } from "@/features/campaigns/models/structure"
import { Scenes } from "@/features/campaigns/models/scenes"
import { requestAssembly } from "@/features/campaigns/server/atlas/assembly/request"
import { recoverAssemblies } from "@/features/campaigns/server/atlas/assembly/recovery"
import { sweepAssemblies } from "@/features/campaigns/server/atlas/assembly/worker"
import { instance } from "@/features/campaigns/server/materials/uploads"
import { logger } from "@/lib/logger"
import { telemetry } from "@/features/telemetry/server/telemetry"
import { fresh, preparation, results } from "../../telemetry/signals"
import { pdf } from "../materials/files"
import { files, store } from "../materials/mocks"
import { add, plan } from "../plan/build"
import { ai, resetStructurer } from "../structure/mocks"
import { editEntry, read, setupWorld, world } from "../world/fixture"
import { U } from "../world/mocks"
import { addJourney, addLocation, addMap, addMark, addPlace, atlas, buildRegion, card, imageOf, mapOf, overview, party, patchPlace, stop } from "./fixture"

const vision = vi.hoisted(() => ({ available: true, model: "olho" }))
vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => ({ ...(await import("../world/mocks")).storage, ...(await import("../materials/mocks")).store }))
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/lib/ai/stream", async () => (await import("../structure/mocks")).stream)
vi.mock("@/features/ai/server/campaign-structurer", async () => (await import("../structure/mocks")).structurer)
vi.mock("@/features/ai/server/battlemaps", () => ({ loadBattlemap: async () => ({ settings: { vision: { enabled: true, provider: "openai", model: vision.model, instructions: "Confira.", maxOutputTokens: 2000 } } }) }))
vi.mock("@/features/ai/server/settings", async (original) => ({ ...(await original<object>()), availability: async () => ({ available: vision.available, reason: null }) }))
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => [U.gm, U.A, U.B] }))

setupWorld()
beforeAll(() => {
    process.env.MATERIAL_READER_INLINE = "1"
})

/** O que a IA simulada sabe: o vínculo de cada lugar, de que lugar é cada página e o que está escrito nos mapas, na ordem lida. */
type Link = [to: string, type: string, quote: string]
const known = { links: {} as Record<string, Link[]>, numbers: {} as Record<string, string>, tops: {} as Record<string, string>, scenes: {} as Record<string, [string, string]>, pages: {} as Record<string, { place?: string; name?: string; sure?: boolean }>, readings: [] as (unknown[] | Error)[] }
type Call = { instructions: string; prompt: string; messages?: unknown; dispatch: () => Promise<void> }
const block = (prompt: string, tag: string) => new RegExp(`<${tag}>\\n([\\s\\S]*?)\\n</${tag}>`).exec(prompt)?.[1] ?? ""
const kind = (call: Call) => (call.messages ? "reading" : call.instructions.includes("Organize os lugares") ? "places" : "maps")
const calls = (only?: string) => (ai.generate.mock.calls as unknown as [Call][]).map(([call]) => kind(call)).filter((row) => !only || row === only)
/** Pedidos que saíram de fato: um barrado antes do envio não conta. */
let sent = 0
/** Algo que acontece depois da cobrança de um mapa e antes da resposta. */
let seen: (() => Promise<unknown>) | null = null
const label = (text: string, x: number, y: number, sure = true) => ({ text, area: [x - 20, y - 10, x + 20, y + 10], point: [x, y], sure })

beforeEach(async () => {
    files.clear()
    resetStructurer()
    Object.assign(vision, { available: true, model: "olho" })
    seen = null
    sent = 0
    Object.assign(known, { links: {}, numbers: {}, tops: {}, scenes: {}, pages: {}, readings: [] })
    ai.generate.mockImplementation((async (call: Call) => {
        await ai.before?.(kind(call) as never)
        await call.dispatch()
        sent++
        if (kind(call) === "reading") {
            const labels = known.readings.shift() ?? []
            if (labels instanceof Error) throw labels
            await seen?.()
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
            places: items("lugares").map(({ code, title }) => ({ code, level: null, number: known.numbers[title] ?? "", top: known.tops[title] ?? "", links: (known.links[title] ?? []).map(([to, type, quote]) => ({ to: codes.get(to) ?? "L999", type, quote })) })),
            scenes: items("cenas").map(({ code, title }) => ({ code, place: codes.get(known.scenes[title]?.[0] ?? "") ?? null, quote: known.scenes[title]?.[1] ?? "" })),
        }) }
    }) as never)
    await Promise.all([assemblies().deleteMany({}), placements().deleteMany({}), atlasPages().deleteMany({}), structureStages().deleteMany({}), structureItems().deleteMany({}), structures().deleteMany({}), materials().deleteMany({}), versions().deleteMany({}), parts().deleteMany({}), CampaignPlans.deleteMany({}), Atlases.deleteMany({}), AtlasNodes.deleteMany({}), AtlasMarks.deleteMany({}), AtlasJourneys.deleteMany({}), Maps.deleteMany({}), MapAssets.deleteMany({})])
})

const status = () => read(atlas("assembly")) as Promise<AssemblyDto>
const estimate = () => read(atlas("assembly/estimate")) as Promise<AssemblyEstimateDto>
const work = async () => {
    await assemblies().updateMany({}, { $set: { next: 0 } })
    await sweepAssemblies({ schedule: false })
}
const begin = async () => read(atlas("assembly", "POST", { estimate: (await estimate()).reference }, { rev: (await status()).revision }))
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
    known.tops = { "Costa da Espada": "Região do norte" }
    return entries as Record<keyof typeof bodies, { id: string; revision: number }>
}
const TREE = { "Costa da Espada": null, Phandalin: "Costa da Espada", "Estalagem Stonehill": "Phandalin", "Wave Echo Cave": null, "Twin Pools Cave": "Wave Echo Cave" }
/** Uma viagem até Phandalin não diz onde a caverna fica. */
const LOOSE = expect.objectContaining({ kind: "parent", title: "Wave Echo Cave", reason: "unplaced", options: [] })

describe("lugares", () => {
    it("monta a hierarquia do que já foi aprovado, tudo só do mestre, e repetir não cobra nem duplica", async () => {
        await buildCoast()
        expect(await estimate()).toMatchObject({ places: 5, maps: 0, calls: 1 })
        expect(await assemble()).toMatchObject({ state: "ready", review: [LOOSE], failure: null, left: { places: 0, maps: 0 } })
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

    it("sem nada que diga onde ele fica, o lugar espera a conferência, e confirmar o topo vale para sempre", async () => {
        const entries = await buildCoast()
        // A IA esqueceu dele: também não é uma posição resolvida.
        delete known.links["Estalagem Stonehill"]
        const { review } = await assemble()
        expect(review.map((row) => [row.title, (row as { reason?: string }).reason]).sort()).toEqual([["Estalagem Stonehill", "unplaced"], ["Wave Echo Cave", "unplaced"]])
        const cave = review.find((row) => row.title === "Wave Echo Cave")!
        const order = (await overview()).places.map((place) => place.title)
        await decide(cave, { action: "accept", target: null })
        expect((await overview()).places.map((place) => place.title)).toEqual(order)
        await decide((await status()).review[0]!, { action: "accept", target: entries.Phandalin.id })
        await editEntry(entries["Wave Echo Cave"].id, entries["Wave Echo Cave"].revision, { kind: "location", title: "Wave Echo Cave", body: "A um dia de viagem de Phandalin, ao leste." })
        expect((await assemble()).review).toEqual([])
        expect(await tree()).toEqual(TREE)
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
        expect(review.filter((row) => row.kind !== "parent")).toEqual([expect.objectContaining({ kind: "point", title: "Wave Echo Cave", placeId: coast.id, read: "Wave Echo Cave", point: { x: expect.any(Number), y: expect.any(Number) } })])
        await decide(review.find((row) => row.kind === "point")!, { action: "accept" })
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
        const review = (await assemble()).review.filter((row) => row.kind === "map")
        expect(review).toEqual([expect.objectContaining({ title: "Livro, Página 1", options: [], failure: null, charged: false })])
        expect(calls("reading")).toEqual([])
        await decide(review[0]!, { action: "accept", target: entries.Phandalin.id })
        known.readings = [[label("Estalagem Stonehill", 100, 100)]]
        await work()
        expect((await mapOf((await placeNamed("Phandalin")).id)).marks).toEqual([expect.objectContaining({ title: "Estalagem Stonehill" })])
        expect((await status()).review).toEqual([LOOSE])
    })

    it("uma página sem lugar é vista de novo quando o lugar dela é aprovado, sem ler duas vezes a mesma imagem", async () => {
        await buildCoast()
        await addBook("Planta do templo")
        expect((await assemble()).review.map((row) => row.kind)).toContain("map")
        // Nada mudou: ela não é classificada de novo.
        expect(await estimate()).toMatchObject({ pages: 0, calls: 0 })
        await assemble()
        expect(calls("maps")).toHaveLength(1)
        await addLocation("Templo de Tymora", { body: "Fica em Phandalin." })
        known.links["Templo de Tymora"] = [["Phandalin", "inside", "Fica em Phandalin"]]
        known.pages = { "Planta do templo": { place: "Templo de Tymora" } }
        expect(await estimate()).toMatchObject({ places: 1, pages: 1, maps: 1, calls: 3 })
        const { review } = await assemble()
        expect(review.map((row) => row.kind)).not.toContain("map")
        expect(await placeNamed("Templo de Tymora")).toMatchObject({ parentId: (await placeNamed("Phandalin")).id, hasMap: true })
        expect([calls("maps").length, calls("reading").length]).toEqual([2, 1])
    })

    it("uma página dispensada não volta, nem com lugares novos", async () => {
        await buildCoast()
        await addBook("Planta do templo")
        await decide((await assemble()).review.find((row) => row.kind === "map")!, { action: "dismiss" })
        await addLocation("Templo de Tymora", { body: "Fica em Phandalin." })
        known.pages = { "Planta do templo": { place: "Templo de Tymora" } }
        expect(await estimate()).toMatchObject({ pages: 0, maps: 0 })
        await assemble()
        expect([await Maps.countDocuments(), calls("reading").length]).toEqual([0, 0])
    })

    it("só o ponto apontado no mapa é gravado: onde o nome está escrito vira sugestão, e fora da página não há posição", async () => {
        await buildCoast()
        await addBook("Mapa da região")
        known.pages = { "Mapa da região": { place: "Costa da Espada" } }
        known.readings = [[{ ...label("Phandalin", 300, 300), point: null }, { text: "Wave Echo Cave", area: null, point: [-20, 500], sure: true }]]
        const points = (await assemble()).review.filter((row) => row.kind === "point")
        expect(points.map((row) => [row.title, !!(row as { point?: unknown }).point]).sort()).toEqual([["Phandalin", true], ["Wave Echo Cave", false]])
        expect(await AtlasMarks.countDocuments()).toBe(0)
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
        const [lost] = review.filter((row) => row.kind === "map")
        expect(lost).toEqual(expect.objectContaining({ kind: "map", failure: expect.stringContaining("pode ter sido cobrada"), charged: true }))
        expect(JSON.stringify(review)).not.toContain("segredo")
        await assemble()
        expect(calls("reading")).toHaveLength(2)
        known.readings = [[label("Phandalin", 500, 500)]]
        await decide(lost!, { action: "retry" })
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
        expect((await status()).review).toEqual([LOOSE])
        expect(await placements().countDocuments({ "corrected.0": { $exists: true } })).toBeGreaterThanOrEqual(3)
    })

    it("o mapa que ele confirmou e depois tirou, ou trocou, não volta", async () => {
        const entries = await buildCoast()
        await addBook("Planta sem nome")
        const ask = (await assemble()).review.find((row) => row.kind === "map")!
        await decide(ask, { action: "accept", target: entries.Phandalin.id })
        await work()
        const city = await placeNamed("Phandalin")
        expect(city.hasMap).toBe(true)
        await patchPlace(city.id, { map: null })
        await assemble()
        expect(await placeNamed("Phandalin")).toMatchObject({ hasMap: false })
        const other = await addMap({ name: "Minha cidade" })
        await patchPlace(city.id, { map: imageOf(other) })
        await patchPlace(city.id, { map: null })
        await assemble()
        expect(await placeNamed("Phandalin")).toMatchObject({ hasMap: false })
        expect(calls("reading")).toHaveLength(1)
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
        for (const [path, method, body] of [["assembly", "GET"], ["assembly/estimate", "GET"], ["assembly", "POST", { estimate: null }], ["assembly", "DELETE"], ["assembly/review", "POST", { id: "x", action: "dismiss" }]] as const) await read(atlas(path, method, body, { as: U.A }), 403)
        ai.available = false
        expect(await read(atlas("assembly", "POST", { estimate: null }), 409)).toMatchObject({ code: "AI_UNAVAILABLE" })
        await requestAssembly(world.id, U.gm, "structure")
        expect(await assemblies().countDocuments()).toBe(0)
        ai.available = true
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        await read(atlas("assembly", "POST", { estimate: null }), 409)
        expect(await status()).toMatchObject({ canEdit: false, state: null })
    })

    it("arquivada no meio da montagem, a campanha também não aceita a parada", async () => {
        await buildCoast()
        await begin()
        const before = await assemblies().findOne({ _id: world.id })
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        await read(atlas("assembly", "DELETE"), 409)
        expect(await assemblies().findOne({ _id: world.id })).toEqual(before)
    })

    it("o custo confirmado é o do trabalho: se ele mudou, nada começa e a estimativa nova volta", async () => {
        await buildCoast()
        const { reference } = await estimate()
        await read(atlas("assembly", "POST", {}), 400)
        await addLocation("Ruínas", { body: "Ficam longe." })
        const refused = await read(atlas("assembly", "POST", { estimate: reference }), 409)
        expect(refused).toMatchObject({ code: "ESTIMATE_CHANGED" })
        expect(await assemblies().countDocuments()).toBe(0)
        const now = await estimate()
        expect(now).toMatchObject({ places: 6 })
        expect(now.reference).not.toBe(reference)
        // Uma página nova também muda o que seria pago.
        await addBook("Mapa da região")
        expect(await read(atlas("assembly", "POST", { estimate: now.reference }), 409)).toMatchObject({ code: "ESTIMATE_CHANGED" })
        await begin()
    })

    it("o que muda depois da confirmação não é pago: espera outra, sem tirar nada do lugar", async () => {
        const entries = await buildCoast()
        await assemble()
        expect(await estimate()).toMatchObject({ calls: 0, usd: 0 })
        const paid = sent
        await begin()
        // Outra aba edita e cria locais antes de o trabalho começar: Wave Echo Cave contém um lugar, e Phandalin está dentro de outro.
        await editEntry(entries["Wave Echo Cave"].id, entries["Wave Echo Cave"].revision, { kind: "location", title: "Wave Echo Cave", body: "Uma mina antiga, longe da cidade." })
        await editEntry(entries.Phandalin.id, entries.Phandalin.revision, { kind: "location", title: "Phandalin", body: "Uma cidade pequena." })
        await addLocation("Ruínas", { body: "Ficam longe." })
        await work()
        expect(sent).toBe(paid)
        expect(await status()).toMatchObject({ state: "ready", left: { texts: 3 }, review: [LOOSE] })
        expect(await tree()).toEqual(TREE)
        // O que já existia continua valendo; só o novo é pago, depois da confirmação.
        expect(await estimate()).toMatchObject({ places: 3, calls: 1 })
        known.links.Phandalin = [["Costa da Espada", "inside", "Uma cidade pequena"]]
        expect(await assemble()).toMatchObject({ state: "ready", left: { texts: 0 } })
        expect(sent).toBe(paid + 1)
        expect(await tree()).toEqual({ ...TREE, "Ruínas": null })
    })

    it("com outro modelo depois da confirmação, nem o mapa nem o texto são pagos", async () => {
        await buildCoast()
        await addBook("Mapa da região")
        known.pages = { "Mapa da região": { place: "Costa da Espada" } }
        await begin()
        vision.model = "olho caro"
        await work()
        expect(calls()).toEqual(["places", "maps"])
        expect(await status()).toMatchObject({ state: "ready", left: { maps: 1, texts: 0 } })
        expect(await assemble()).toMatchObject({ left: { maps: 0 } })
        expect(calls("reading")).toHaveLength(1)
        await addLocation("Ruínas", { body: "Ficam longe." })
        await begin()
        const { model } = ai.settings.structurer
        ai.settings.structurer.model = "texto caro"
        const paid = sent
        await work()
        ai.settings.structurer.model = model
        expect(sent).toBe(paid)
        expect((await status()).left.texts).toBeGreaterThan(0)
    })

    it.each<[string, (book: string, place: string) => Promise<unknown>]>([
        ["o título do material", (book) => materials().updateOne({ _id: book }, { $set: { title: "Livro renomeado" } })],
        ["o texto da página", () => parts().updateMany({}, { $set: { text: "Um texto lido de novo." } })],
        ["a descrição da imagem", () => parts().updateMany({}, { $set: { "visual.description": "Outra planta" } })],
        ["a página de origem de um lugar", (book, place) => structureItems().insertOne({ _id: randomUUID(), campaignId: world.id, kind: "location", applied: { entryId: place }, machine: { segments: [{ sources: [{ materialId: book, version: 1, part: 1 }] }] } } as never)],
    ])("mudar %s depois da confirmação segura a classificação dos mapas", async (_, change) => {
        const entries = await buildCoast()
        await assemble()
        const book = await addBook("Planta A", "Planta B")
        const { reference } = await estimate()
        await begin()
        const paid = sent
        await change(book, entries.Phandalin.id)
        await work()
        expect(sent).toBe(paid)
        expect(calls("maps")).toEqual([])
        expect(await status()).toMatchObject({ state: "ready", left: { texts: 2 } })
        // A estimativa que ele viu não serve mais, e a de agora libera o envio.
        const refused = await read(atlas("assembly", "POST", { estimate: reference }, { rev: (await status()).revision }), 409)
        expect(refused).toMatchObject({ code: "ESTIMATE_CHANGED" })
        expect(await assemble()).toMatchObject({ state: "ready", left: { texts: 0 } })
        expect(sent).toBe(paid + 1)
    })

    it("renomear o material não libera sozinho um envio que ficou sem resposta", async () => {
        await buildCoast()
        await assemble()
        const book = await addBook("Planta A")
        await begin()
        const answer = ai.generate.getMockImplementation()!
        ai.generate.mockImplementation((async (call: Call) => {
            await call.dispatch()
            sent++
            throw new Error("queda")
        }) as never)
        await work()
        expect((await status()).state).toBe("failed")
        ai.generate.mockImplementation(answer)
        const paid = sent
        await materials().updateOne({ _id: book }, { $set: { title: "Livro renomeado" } })
        await requestAssembly(world.id, U.gm, "chapter")
        await work()
        expect(sent).toBe(paid)
        expect((await status()).state).toBe("failed")
        expect(await assemble()).toMatchObject({ state: "ready", left: { texts: 0 } })
        expect(sent).toBe(paid + 1)
    })

    it("uma aprovação durante a montagem confirmada libera o que ela trouxe", async () => {
        await buildCoast()
        await assemble()
        await begin()
        await addLocation("Templo de Tymora", { body: "Fica em Phandalin." })
        known.links["Templo de Tymora"] = [["Phandalin", "inside", "Fica em Phandalin"]]
        await requestAssembly(world.id, U.gm, "chapter")
        await work()
        expect(await status()).toMatchObject({ state: "ready", left: { texts: 0 } })
        expect(await tree()).toEqual({ ...TREE, "Templo de Tymora": "Phandalin" })
    })

    it("dizer de onde é um mapa só paga a leitura dele", async () => {
        const entries = await buildCoast()
        await addBook("Planta sem nome")
        const page = (await assemble()).review.find((row) => row.kind === "map")!
        await addLocation("Ruínas", { body: "Ficam longe." })
        const paid = sent
        await decide(page, { action: "accept", target: entries.Phandalin.id })
        await work()
        expect(sent).toBe(paid + 1)
        expect(calls("reading")).toHaveLength(1)
        expect(await placeNamed("Phandalin")).toMatchObject({ hasMap: true })
        // O local novo e nada mais espera a estimativa.
        expect(await status()).toMatchObject({ state: "ready", left: { texts: 1 } })
    })

    it("um mapa decidido com a montagem sem custo já pedida é lido, e só ele", async () => {
        const entries = await buildCoast()
        await addBook("Planta sem nome")
        const page = (await assemble()).review.find((row) => row.kind === "map")!
        await begin()
        await addLocation("Ruínas", { body: "Ficam longe." })
        const paid = sent
        await decide(page, { action: "accept", target: entries.Phandalin.id })
        await work()
        expect(sent).toBe(paid + 1)
        expect(await placeNamed("Phandalin")).toMatchObject({ hasMap: true })
        expect(await status()).toMatchObject({ state: "ready", left: { maps: 0, texts: 1 } })
    })

    it("um mapa decidido enquanto outro é lido também é lido, na volta seguinte", async () => {
        const entries = await buildCoast()
        await addBook("Mapa da região", "Planta sem nome")
        known.pages = { "Mapa da região": { place: "Costa da Espada" } }
        vision.available = false
        const page = (await assemble()).review.find((row) => row.kind === "map")!
        vision.available = true
        expect(await estimate()).toMatchObject({ maps: 1, calls: 1 })
        let decided = false
        seen = async () => {
            if (decided) return
            decided = true
            await decide(page, { action: "accept", target: entries.Phandalin.id })
        }
        expect(await assemble()).toMatchObject({ state: "ready", left: { maps: 0 } })
        expect(calls("reading")).toHaveLength(2)
        expect([await placeNamed("Costa da Espada"), await placeNamed("Phandalin")]).toMatchObject([{ hasMap: true }, { hasMap: true }])
    })

    it("o registro de conclusão só leva ids e números", async () => {
        await buildCoast()
        const info = vi.spyOn(logger, "info")
        await assemble()
        const rows = info.mock.calls.filter(([data]) => (data as { module?: string }).module === "campaign-atlas")
        expect(rows).toHaveLength(1)
        expect(rows[0]![0]).toMatchObject({ campaignId: world.id, trigger: "master", placed: 5, review: 1, corrected: 0, maps: 0, failed: 0 })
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
            // Antes do envio: nada foi cobrado, e a etapa se repete sozinha.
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

    it("um pedido de texto que pode ter sido cobrado só sai de novo quando o mestre manda", async () => {
        await buildCoast()
        const answer = ai.generate.getMockImplementation()!
        // Resposta que não dá para usar: já foi paga.
        ai.generate.mockImplementation((async (call: Call) => {
            await call.dispatch()
            sent++
            return { text: "não sei" }
        }) as never)
        await begin()
        await work()
        await work()
        expect(await status()).toMatchObject({ state: "failed", failure: expect.stringContaining("pode ter sido cobrado") })
        // Uma aprovação nova não o manda de novo sozinha.
        await requestAssembly(world.id, U.gm, "structure")
        await work()
        expect((await status()).state).toBe("failed")
        expect(sent).toBe(1)
        ai.generate.mockImplementation(answer)
        expect(await assemble()).toMatchObject({ state: "ready" })
        expect(sent).toBe(2)
    })

    it("uma queda entre o envio e a gravação do texto não o manda de novo", async () => {
        await buildCoast()
        await begin()
        const answer = ai.generate.getMockImplementation()!
        ai.generate.mockImplementation((async (call: Call) => {
            await call.dispatch()
            sent++
            // Outra passada assume no lugar desta, que caiu.
            await assemblies().updateOne({ _id: world.id }, { $set: { claim: "outra", until: Date.now() - 1 } })
            throw new Error("queda")
        }) as never)
        await work()
        ai.generate.mockImplementation(answer)
        await work()
        expect(sent).toBe(1)
        expect(await status()).toMatchObject({ state: "failed", failure: expect.stringContaining("pode ter sido cobrado") })
    })

    it("a queda no segundo lote de páginas, com o primeiro gravado, não o manda de novo com outra numeração", async () => {
        await buildCoast()
        await addBook(...Array.from({ length: 41 }, (_, i) => `Planta ${i + 1}`))
        await begin()
        const answer = ai.generate.getMockImplementation()!
        const batches: string[] = []
        ai.generate.mockImplementation((async (call: Call) => {
            if (kind(call) !== "maps") return answer(call as never)
            batches.push(call.prompt)
            if (batches.length === 1) return answer(call as never)
            await call.dispatch()
            sent++
            await assemblies().updateOne({ _id: world.id }, { $set: { claim: "outra", until: Date.now() - 1 } })
            throw new Error("queda")
        }) as never)
        await work()
        expect(await atlasPages().countDocuments()).toBe(40)
        expect(block(batches[1]!, "paginas")).toMatch(/^\[P41\]/)
        const paid = sent
        await work()
        expect(sent).toBe(paid)
        expect(await status()).toMatchObject({ state: "failed", failure: expect.stringContaining("pode ter sido cobrado") })
        // Com um local novo o pedido é outro, mas a página é a mesma: uma aprovação relê as que tiveram resposta e não reenvia esta.
        ai.generate.mockImplementation(answer)
        await addLocation("Ruínas", { body: "Ficam longe." })
        await requestAssembly(world.id, U.gm, "chapter")
        await work()
        expect((await status()).state).toBe("failed")
        expect(calls("places")).toHaveLength(2)
        expect(await atlasPages().countDocuments()).toBe(40)
        expect(await assemble()).toMatchObject({ state: "ready" })
        expect(await atlasPages().countDocuments()).toBe(41)
        expect((await assemblies().findOne({ _id: world.id }))!.asked).toEqual([])
    })

    it("uma queda com a resposta do segundo lote já guardada a aproveita", async () => {
        await buildCoast()
        await addBook(...Array.from({ length: 41 }, (_, i) => `Planta ${i + 1}`))
        await assemble()
        const paid = sent
        // Como se a gravação da página 41 não tivesse acontecido.
        await atlasPages().deleteOne({ page: 41 })
        await assemblies().updateOne({ _id: world.id }, { $set: { state: "running", next: 0 } })
        await work()
        expect(sent).toBe(paid)
        expect(await atlasPages().countDocuments()).toBe(41)
    })

    it("parar durante o envio da imagem não deixa um mapa na biblioteca nem muda a página", async () => {
        await buildCoast()
        await addBook("Mapa da região")
        known.pages = { "Mapa da região": { place: "Costa da Espada" } }
        const upload = store.uploadFile.getMockImplementation()!
        let stopped = false
        store.uploadFile.mockImplementation(async (key, body) => {
            await upload(key, body)
            if (stopped) return
            stopped = true
            await read(atlas("assembly", "DELETE"))
        })
        try {
            await assemble()
        } finally {
            store.uploadFile.mockImplementation(upload)
        }
        expect(stopped).toBe(true)
        expect((await status()).state).toBe("canceled")
        expect(await Maps.countDocuments()).toBe(0)
        expect((await atlasPages().findOne({}))!).toMatchObject({ state: "read" })
        expect((await atlasPages().findOne({}))!.map).toBeUndefined()
        expect(await placeNamed("Costa da Espada")).toMatchObject({ hasMap: false })
        // A leitura já paga vale na próxima.
        await assemble()
        expect(await placeNamed("Costa da Espada")).toMatchObject({ hasMap: true })
        expect(calls("reading")).toHaveLength(1)
    })

    it("parar durante a leitura de um mapa guarda só a leitura paga", async () => {
        await buildCoast()
        await addBook("Mapa da região")
        known.pages = { "Mapa da região": { place: "Costa da Espada" } }
        seen = () => read(atlas("assembly", "DELETE"))
        await assemble()
        seen = null
        expect((await status()).state).toBe("canceled")
        expect(await Maps.countDocuments()).toBe(0)
        await assemble()
        expect(calls("reading")).toHaveLength(1)
        expect(await placeNamed("Costa da Espada")).toMatchObject({ hasMap: true })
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
    it("o cartão do lugar continua com a cena depois que ela vai para a mesa, até o roteiro ou o mestre dizer outra coisa", async () => {
        const entries = await story()
        await assemble()
        const twin = entries["Twin Pools Cave"].id
        expect((await card(twin)).master).toMatchObject({ planned: [{ title: "Os lagos", guess: true }], scenes: [] })
        const map = await addMap()
        const scene = await Scenes.create({ campaignId: world.id, name: "Lagos gêmeos", mapId: map.mapId, mapVersionId: map.versionId, revision: 1, createdBy: U.gm, updatedBy: U.gm })
        const sceneId = String(scene._id)
        const change = (set: object) => CampaignPlans.updateOne({ campaignId: world.id, "nodes.title": "Os lagos" }, { $set: set })
        await change({ "nodes.$.sceneId": sceneId })
        expect((await card(twin)).master).toMatchObject({ planned: [], scenes: [{ id: sceneId, from: "plan", guess: true }] })
        // O mestre ligou a cena a outro lugar: o palpite não vale mais.
        const cave = await placeNamed("Wave Echo Cave")
        await AtlasNodes.updateOne({ _id: cave.id }, { $set: { sceneIds: [sceneId] } })
        expect((await card(twin)).master!.scenes).toEqual([])
        await AtlasNodes.updateOne({ _id: cave.id }, { $set: { sceneIds: [] } })
        // O roteiro passou a citar um local.
        await change({ "nodes.$.involved": [entries.Phandalin.id] })
        expect((await card(twin)).master!.scenes).toEqual([])
        expect((await card(entries.Phandalin.id)).master!.scenes).toEqual([expect.objectContaining({ id: sceneId, from: "plan" })])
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

/** Nomes de Phandelver and Below: o que cada lugar diz de si, e o que a IA entendeu. */
const inside = (to: string, body = `Fica em ${to}.`): { body: string; links: Link[] } => ({ body, links: [[to, "inside", body.replace(/\.$/, "")]] })
const PHANDELVER: Record<string, { body: string; links?: Link[]; top?: string; number?: string }> = {
    "Costa da Espada": { body: "A região onde toda a aventura se passa.", top: "região onde toda a aventura se passa" },
    ...Object.fromEntries(["Neverwinter", "Phandalin", "Thundertree", "Cragmaw Castle", "Wave Echo Cave", "Trilha Triboar", "Conyberry", "Gibbet Crossing", "Zorzula's Rest"].map((name) => [name, inside("Costa da Espada")])),
    ...Object.fromEntries(["Estalagem Stonehill", "Santuário da Sorte", "Mansão Tresendar", "Casa da Prefeitura", "Provisões Barthen", "Escudo de Leão", "Alojamento dos Mineiros", "Pomar Edermath", "Gigante Adormecido"].map((name) => [name, inside("Phandalin")])),
    "Esconderijo dos Redbrand": inside("Mansão Tresendar", "Debaixo da Mansão Tresendar."),
    ...Object.fromEntries(["Adega", "Barracão", "Cripta de Tresendar"].map((name, i) => [name, { ...inside("Esconderijo dos Redbrand"), number: String(i + 1) }])),
    "Esconderijo Cragmaw": inside("Trilha Triboar", "Perto do fim da trilha, na Trilha Triboar."),
    ...Object.fromEntries(["Twin Pools Cave", "Caverna de Klarg"].map((name, i) => [name, { ...inside("Esconderijo Cragmaw"), number: String(i + 7) }])),
    ...Object.fromEntries(["Salão do Trono", "Capela de Maglubiyet"].map((name, i) => [name, { ...inside("Cragmaw Castle"), number: String(i + 1) }])),
    ...Object.fromEntries(["Forja das Magias", "Templo de Dumathoin", "Caverna Estrelada"].map((name, i) => [name, { ...inside("Wave Echo Cave"), number: String(i + 1) }])),
    ...Object.fromEntries(["Torre do Dragão", "Cabana do Druida"].map((name) => [name, inside("Thundertree")])),
    Underdark: { body: "O mundo subterrâneo, uma região à parte da superfície.", top: "uma região à parte da superfície" },
    Gibbous: { body: "Fica em Underdark. Um portal leva a Wave Echo Cave.", links: [["Underdark", "inside", "Fica em Underdark"], ["Wave Echo Cave", "portal", "Um portal leva a Wave Echo Cave"]] },
    ...Object.fromEntries(["Illithinoch", "Fane of the Crystal"].map((name) => [name, inside("Underdark")])),
    ...Object.fromEntries(["Câmara do Obelisco", "Laboratório Mental"].map((name, i) => [name, { ...inside("Illithinoch"), number: String(i + 1) }])),
    "Santuário Distante": { body: "Destino do portal de Gibbous.", links: [["Gibbous", "portal", "Destino do portal de Gibbous"]] },
}
const learn = async (book: typeof PHANDELVER) => {
    for (const [title, { body, number }] of Object.entries(book)) await addLocation(title, { body: number ? `Área ${number}. ${body}` : body })
    for (const [title, { links, top, number }] of Object.entries(book)) {
        if (links) known.links[title] = links
        if (top) known.tops[title] = top
        if (number) known.numbers[title] = number
    }
}
const parentOf = (book: typeof PHANDELVER) => Object.fromEntries(Object.entries(book).map(([title, { links }]) => [title, links?.find(([, type]) => type === "inside")?.[0] ?? null]))
/** Quem fica direto num lugar com mapa e não está escrito nele: o mestre posiciona, nada é inventado. */
const unwritten = (book: typeof PHANDELVER, shown: Record<string, string[]>) => Object.entries(parentOf(book)).flatMap(([title, parent]) => (parent && shown[parent] && !shown[parent].includes(title) && !shown[parent].includes(book[title]!.number ?? "") ? [title] : [])).sort()
const unsettled = (review: AssemblyReviewDto[]) => ({ points: review.filter((row) => row.kind === "point").map((row) => row.title).sort(), rest: review.filter((row) => row.kind !== "point") })
const marksOn = async (title: string) => (await mapOf((await placeNamed(title)).id)).marks

it("Phandelver, já estruturada: 40 locais, Underdark à parte e 7 mapas, sem ler nem estruturar de novo", async () => {
    expect(Object.keys(PHANDELVER)).toHaveLength(40)
    await learn(PHANDELVER)
    /** Página → o lugar que ela mostra e tudo o que está escrito nela. */
    const book: [string, string, ReturnType<typeof label>[]][] = [
        ["Região, página 10", "Costa da Espada", [label("Neverwinter", 200, 150), label("PHANDALIN", 620, 540), label("Thundertree", 420, 300), label("Mar das Espadas", 60, 500)]],
        ["Vila, página 26", "Phandalin", [label("Estalagem Stonehill", 400, 400), label("Mansão Tresendar", 800, 300)]],
        ["Masmorra, página 69", "Esconderijo dos Redbrand", [label("1", 100, 100), label("2", 500, 200), label("3", 800, 800)]],
        ["Masmorra, página 91", "Esconderijo Cragmaw", [label("7", 300, 300), label("8", 700, 300)]],
        ["Masmorra, página 111", "Cragmaw Castle", [label("1", 300, 300), label("2", 700, 300)]],
        ["Masmorra, página 130", "Wave Echo Cave", [label("1", 300, 300), label("2", 700, 300), label("3", 500, 700)]],
        ["Masmorra, página 151", "Illithinoch", [label("1", 300, 300), label("2", 700, 300)]],
    ]
    await addBook(...book.map(([page]) => page))
    known.pages = Object.fromEntries(book.map(([page, place]) => [page, { place }]))
    known.readings = book.map(([, , labels]) => labels)
    const before = await parts().find().toArray()
    const { calls: planned } = await estimate()
    const { review } = await assemble()
    expect(calls()).toEqual(["places", "places", "maps", ...book.map(() => "reading")])
    expect(planned).toBe(calls().length)
    expect(await tree()).toEqual(parentOf(PHANDELVER))
    // Só o destino do portal ficou sem lugar: o portal não o põe dentro de Gibbous.
    const { points, rest } = unsettled(review)
    expect(rest).toEqual([expect.objectContaining({ kind: "parent", title: "Santuário Distante", reason: "unplaced" })])
    const shown = Object.fromEntries(book.map(([, place, labels]) => [place, labels.map(({ text }) => (text === "PHANDALIN" ? "Phandalin" : text))]))
    expect(points).toEqual(unwritten(PHANDELVER, shown))
    expect(points).toContain("Cragmaw Castle")
    for (const [, place, labels] of book) expect(await marksOn(place)).toHaveLength(labels.filter(({ text }) => text !== "Mar das Espadas").length)
    const region = await mapOf((await placeNamed("Costa da Espada")).id)
    const { width, height } = region.image!
    expect(region.marks).toHaveLength(3)
    expect(region.marks).toEqual(expect.arrayContaining([at("Neverwinter", width * 0.2, height * 0.15), at("Phandalin", width * 0.62, height * 0.54)]))
    expect((await marksOn("Illithinoch")).map((mark) => mark.title).sort()).toEqual(["Câmara do Obelisco", "Laboratório Mental"])
    expect((await overview()).places.filter((place) => place.hasMap)).toHaveLength(7)
    expect(await tree(U.A)).toEqual({})
    expect(await parts().find().toArray()).toEqual(before)
    expect(await structures().countDocuments()).toBe(0)
})

it("A Most Potent Brew: da cidade à cervejaria, com o bar, a entrada do porão e as salas de baixo", async () => {
    const brewery = "Cervejaria Wizard's Tower"
    const BREW: typeof PHANDELVER = {
        "Baldur's Gate": { body: "A cidade onde a aventura inteira se passa.", top: "cidade onde a aventura inteira se passa" },
        [brewery]: inside("Baldur's Gate"),
        Bar: { ...inside(brewery), number: "1" },
        "Entrada do porão": { body: `Fica em ${brewery}. A escada leva a Porão da cervejaria.`, links: [[brewery, "inside", `Fica em ${brewery}`], ["Porão da cervejaria", "path", "A escada leva a Porão da cervejaria"]], number: "2" },
        "Porão da cervejaria": inside(brewery),
        "Laboratório do mago": { ...inside("Porão da cervejaria"), number: "3" },
        "Sala das centopeias": { ...inside("Porão da cervejaria"), number: "4" },
        "Sala do enigma": { ...inside("Porão da cervejaria"), number: "5" },
        "Estrada dos Vinhedos": { body: "Leva a Baldur's Gate.", links: [["Baldur's Gate", "path", "Leva a Baldur's Gate"]] },
    }
    await learn(BREW)
    await addBook("Térreo da cervejaria", "Porão e ruínas")
    known.pages = { "Térreo da cervejaria": { place: brewery }, "Porão e ruínas": { place: "Porão da cervejaria" } }
    known.readings = [[label("1", 300, 400), label("2", 800, 700)], [label("3", 200, 200), label("4", 500, 500), label("5", 800, 800)]]
    const { review } = await assemble()
    expect(await tree()).toEqual(parentOf(BREW))
    const ground = await mapOf((await placeNamed(brewery)).id)
    expect(ground.marks).toHaveLength(2)
    expect(ground.marks).toEqual(expect.arrayContaining([at("Bar", ground.image!.width * 0.3, ground.image!.height * 0.4), at("Entrada do porão", ground.image!.width * 0.8, ground.image!.height * 0.7)]))
    expect((await marksOn("Porão da cervejaria")).map((mark) => mark.title).sort()).toEqual(["Laboratório do mago", "Sala das centopeias", "Sala do enigma"])
    expect(unsettled(review)).toEqual({ points: ["Porão da cervejaria"], rest: [expect.objectContaining({ kind: "parent", title: "Estrada dos Vinhedos", reason: "unplaced" })] })
    expect(calls()).toEqual(["places", "maps", "reading", "reading"])
})

describe("a coleta para o Prognóstico (DND-147)", () => {
    beforeEach(() => fresh())
    const breakMaps = async () => {
        await buildCoast()
        await addBook("Mapa da região")
        known.pages = { "Mapa da região": { place: "Costa da Espada" } }
        ai.before = (stage) => {
            if ((stage as string) === "maps") throw new Error("fora do ar")
        }
        await begin()
    }

    it("a montagem conta uma vez, mesmo com outra volta pedida no meio, e sem a pausa das aprovações na espera", async () => {
        await buildCoast()
        await requestAssembly(world.id, U.gm, "structure")
        const now = Date.now()
        await assemblies().updateMany({}, { $set: { startedAt: now - 600_000, next: now - 2000 } })
        let late = false
        ai.before = async () => {
            if (late) return
            late = true
            await addLocation("Ruínas", { body: "Ficam longe." })
            await requestAssembly(world.id, U.gm, "session")
        }
        await sweepAssemblies({ schedule: false })
        expect((await status()).state).toBe("ready")
        expect(results("atlas.build")).toEqual({ ok: 1 })
        expect(preparation("operation_duration_seconds_count", "atlas.build")).toEqual({ "": 1 })
        const waited = preparation("wait_seconds_sum")["atlas.build"]!
        expect(waited).toBeGreaterThanOrEqual(2)
        expect(waited).toBeLessThan(300)
        expect(preparation("resumes_total")).toEqual({})
    })

    it("só a última tentativa encerra, e a que o mestre manda de novo é outra medição", async () => {
        await breakMaps()
        await work()
        expect(results("atlas.build")).toEqual({})
        await work()
        expect((await status()).state).toBe("failed")
        expect(results("atlas.build")).toEqual({ error: 1 })
        expect(preparation("failures_total")).toEqual({ "atlas.build/provider": 1 })
        expect(preparation("resumes_total")).toEqual({ "atlas.build/automatic": 1 })
        await assemblies().updateMany({}, { $set: { "metered.at": Date.now() - 7_200_000 } })
        ai.before = null
        expect((await assemble()).state).toBe("ready")
        expect(results("atlas.build")).toEqual({ error: 1, ok: 1 })
        expect(preparation("operation_duration_seconds_sum")["atlas.build"]).toBeLessThan(3600)
    })

    it("a que caiu no meio é retomada e continua a mesma conta", async () => {
        await buildCoast()
        await begin()
        const { round } = (await assemblies().findOne({}))!
        await assemblies().updateMany({}, { $set: { claim: "morto", until: Date.now() - 1, metered: { round, at: Date.now() - 600_000 } } })
        await work()
        expect(results("atlas.build")).toEqual({ ok: 1 })
        expect(preparation("resumes_total")).toEqual({ "atlas.build/interrupted": 1 })
        expect(preparation("operation_duration_seconds_sum")["atlas.build"]).toBeGreaterThanOrEqual(600)
    })

    it("parar conta uma vez, e a passada que estava no meio não conta outro desfecho", async () => {
        await buildCoast()
        await begin()
        ai.before = async () => {
            for (let i = 0; i < 2; i++) await read(atlas("assembly", "DELETE"))
        }
        await work()
        expect((await status()).state).toBe("canceled")
        expect(results("atlas.build")).toEqual({ cancelled: 1 })
        expect(preparation("operation_duration_seconds_count")).toEqual({})
    })

    it("desligada, monta igual e nada é gravado para ela; ligada, nenhum nome sai", async () => {
        telemetry.configure({ enabled: false })
        await buildCoast()
        expect((await assemble()).state).toBe("ready")
        expect((await assemblies().findOne({}))!.metered).toBeUndefined()
        expect(telemetry.render()).not.toContain("dndicas_preparation")
        fresh()
        await addLocation("Ruínas", { body: "Ficam longe." })
        await assemble()
        expect(results("atlas.build")).toEqual({ ok: 1 })
        expect(telemetry.render()).not.toMatch(new RegExp(`Phandalin|Costa|Ruínas|${world.id}|${U.gm}`))
    })
})
