import { randomUUID } from "node:crypto"
import { describe, expect, it, vi } from "vitest"
import { CampaignModel } from "@/features/campaigns/models"
import { AtlasMarks, AtlasNodes } from "@/features/campaigns/models/atlas"
import { JournalEntries } from "@/features/campaigns/models/journal"
import { Maps } from "@/features/campaigns/models/maps"
import { plays } from "@/features/campaigns/models/plays"
import { CampaignPlans } from "@/features/campaigns/models/plan"
import { Scenes } from "@/features/campaigns/models/scenes"
import { sessionVersions } from "@/features/campaigns/models/session-prep"
import { applyPlan, EMPTY_PLAN } from "@/features/campaigns/plan/commands"
import { entryLink } from "@/features/campaigns/journal/links"
import type { AtlasSuggestionDto } from "@/features/campaigns/atlas/types"
import { addEntry, happen, journal, op, read, setupWorld, world } from "../world/fixture"
import { audit, publish, U } from "../world/mocks"
import { addJourney, addLocation, addMap, addMark, addPlace, atlas, buildRegion, card, imageOf, mapOf, overview, party, patchPlace, stop } from "./fixture"

vi.mock("@/lib/db", async () => (await import("../world/mocks")).db)
vi.mock("@/core/database/db", async () => (await import("../world/mocks")).coreDb)
vi.mock("@/lib/pusher/channels", async () => (await import("../world/mocks")).pusher)
vi.mock("@/lib/storage/s3", async () => (await import("../world/mocks")).storage)
vi.mock("@/features/auth/server/actor", async () => (await import("../world/mocks")).actor)
vi.mock("@/features/campaigns/server/table-realtime", async (original) => ({ ...(await original<object>()), authorizedUsers: async () => [U.gm, U.A, U.B] }))

setupWorld()

const revisionOf = async (id: string) => (await AtlasNodes.findById(id).lean())!.revision

describe("lugares", () => {
    it("vincula um local do diário uma vez só, e repetir o pedido não duplica", async () => {
        const entry = await addLocation("Vallaki")
        const operation = op()
        const first = await read(atlas("nodes", "POST", { entryId: entry.id }, { operation }), 201)
        expect(await read(atlas("nodes", "POST", { entryId: entry.id }, { operation }), 201)).toEqual(first)
        expect(await read(atlas("nodes", "POST", { entryId: entry.id }), 409)).toMatchObject({ code: "PLACE_EXISTS", details: { placeId: first.id } })
        const npc = await addEntry({ title: "Izek" })
        await read(atlas("nodes", "POST", { entryId: npc.id }), 400)
        expect((await overview()).places).toEqual([expect.objectContaining({ title: "Vallaki", level: null, parentId: null, hasMap: false })])
    })

    it("cria o local no diário junto com o lugar e o ponto, tudo só do mestre", async () => {
        const region = await addPlace({ title: "Baróvia", map: imageOf(await addMap()) })
        const operation = op()
        const body = { title: "Vallaki", parentId: region.id, level: "city", point: { x: 10, y: 20 } }
        const city = await read(atlas("nodes", "POST", body, { operation }), 201)
        expect(await read(atlas("nodes", "POST", body, { operation }), 201)).toEqual(city)
        expect(await JournalEntries.countDocuments({ campaignId: world.id, kind: "location", "visibility.mode": "master" })).toBe(2)
        expect((await mapOf(region.id)).marks).toEqual([expect.objectContaining({ title: "Vallaki", points: [{ x: 10, y: 20 }], master: expect.objectContaining({ visibility: { mode: "master", memberIds: [] } }) })])
        expect((await overview(U.A)).places).toEqual([])
    })

    it("um ponto fora da imagem desfaz a criação inteira", async () => {
        const region = await addPlace({ title: "Baróvia", map: imageOf(await addMap()) })
        await read(atlas("nodes", "POST", { title: "Longe", parentId: region.id, point: { x: 1001, y: 1 } }), 400)
        expect((await overview()).places).toHaveLength(1)
        expect(await JournalEntries.countDocuments({ campaignId: world.id })).toBe(1)
    })

    it("renomear muda a entrada do diário e todos os mapas", async () => {
        const { places, entries } = await buildRegion()
        await addMark(places.city, { entryId: entries.tavern.id, points: [{ x: 5, y: 5 }] })
        await patchPlace(places.tavern, { title: "Água Azul" })
        expect((await mapOf(places.city)).marks.map((mark) => mark.title)).toEqual(["Água Azul", "Água Azul"])
        expect((await JournalEntries.findById(entries.tavern.id).lean())!.publication!.title).toBe("Água Azul")
        expect((await overview(U.A)).places.map((place) => place.title)).toContain("Água Azul")
    })

    it("move e reordena, e recusa ciclo", async () => {
        const { places } = await buildRegion()
        expect(await patchPlace(places.region, { parentId: places.cellar }, 400)).toMatchObject({ code: "PLACE_CYCLE" })
        expect(await patchPlace(places.city, { parentId: places.city }, 400)).toMatchObject({ code: "PLACE_CYCLE" })
        await patchPlace(places.cellar, { parentId: places.region, index: 0 })
        expect((await overview()).places.map((place) => place.id)).toEqual([places.region, places.cellar, places.city, places.tavern])
    })

    it("duas movimentações simultâneas não fecham um círculo", async () => {
        const [a, b] = [await addPlace({ title: "A" }), await addPlace({ title: "B" })]
        const moves = await Promise.all([atlas(`nodes/${a.id}`, "PATCH", { parentId: b.id }), atlas(`nodes/${b.id}`, "PATCH", { parentId: a.id })])
        expect(moves.map((move) => move.status).sort()).toEqual([200, 400])
        expect((await overview()).places).toHaveLength(2)
    })

    it("remover sobe os filhos, apaga só os itens daquele mapa e mantém o diário", async () => {
        const { places, entries } = await buildRegion()
        await addMark(places.city, { label: "Poço" })
        const revision = await revisionOf(places.city)
        const remove = () => read(atlas(`nodes/${places.city}`, "DELETE", { marks: 2, traces: 0 }, { rev: revision }))
        await remove()
        await remove()
        const { places: left } = await overview()
        expect(left.map((place) => [place.title, place.parentId])).toEqual([["Baróvia", null], ["Estalagem Água Azul", places.region], ["Porão das Pedras", places.tavern]])
        expect(await AtlasMarks.countDocuments({ nodeId: places.city })).toBe(0)
        expect((await mapOf(places.region)).marks.map((mark) => mark.entryId)).toEqual([entries.city.id])
        expect(await JournalEntries.countDocuments({ _id: entries.city.id, deletedAt: null })).toBe(1)
    })

    it("só apaga os itens e os traçados que a confirmação mostrou", async () => {
        const { places, entries } = await buildRegion()
        const [from, to] = [stop(entries.tavern.id), stop(entries.cellar.id)]
        const trace = (nodeId: string) => ({ nodeId, from: from.id, to: to.id, points: [{ x: 5, y: 5 }] })
        const lost = async (id: string) => {
            const { marks, traces, revision } = (await overview()).places.find((place) => place.id === id)!.master!
            return { marks, traces, revision }
        }
        const seen = await lost(places.city)
        expect(seen).toMatchObject({ marks: 1, traces: 0 })
        // Em outra aba, a viagem ganha um traçado neste mapa: a revisão do lugar não muda.
        const journey = await addJourney({ stops: [from, to] })
        await read(atlas(`journeys/${journey.id}`, "PATCH", { traces: [trace(places.city), trace(places.cellar)] }))
        const now = await lost(places.city)
        expect(now).toEqual({ ...seen, traces: 1 })
        const remove = ({ revision, ...body }: typeof seen, status: number) => read(atlas(`nodes/${places.city}`, "DELETE", body, { rev: revision }), status)
        expect(await remove(seen, 409)).toMatchObject({ code: "PLACE_LOSS_CHANGED" })
        const mark = await addMark(places.city, { label: "Poço" })
        expect(await remove(now, 409)).toMatchObject({ code: "PLACE_LOSS_CHANGED" })
        await read(atlas(`marks/${mark.id}`, "DELETE"))
        const traces = async () => (await overview()).journeys[0]!.master!.traces.map((row) => row.nodeId)
        expect(await traces()).toEqual([places.city, places.cellar])
        await remove(now, 200)
        expect(await traces()).toEqual([places.cellar])
        // Tirar só a imagem apaga os mesmos traçados.
        expect(await patchPlace(places.cellar, { map: null, traces: 0 }, 409)).toMatchObject({ code: "PLACE_LOSS_CHANGED" })
        expect(await traces()).toEqual([places.cellar])
        await patchPlace(places.cellar, { map: null, traces: 1 })
        expect((await overview()).journeys[0]).toMatchObject({ stops: { length: 2 }, master: { traces: [] } })
    })

    it("revisão antiga é recusada, e repetir a mesma edição devolve o resultado dela", async () => {
        const place = await addPlace({ title: "Vila" })
        const operation = op()
        const saved = await read(atlas(`nodes/${place.id}`, "PATCH", { level: "city" }, { operation }))
        expect(await read(atlas(`nodes/${place.id}`, "PATCH", { level: "city" }, { operation }))).toEqual(saved)
        expect(await read(atlas(`nodes/${place.id}`, "PATCH", { level: "world" }), 409)).toMatchObject({ code: "REVISION_CONFLICT" })
    })

    it("só o dono escreve, e a campanha arquivada fica para leitura", async () => {
        const { places } = await buildRegion()
        await read(atlas("nodes", "POST", { title: "Vila" }, { as: U.A }), 403)
        await read(atlas(`nodes/${places.city}`, "PATCH", { level: null }, { as: U.A }), 403)
        await read(atlas("suggestions", "GET", undefined, { as: U.A }), 403)
        await CampaignModel.updateOne({ _id: world.id }, { $set: { status: "archived" } })
        await read(atlas("nodes", "POST", { title: "Vila" }), 409)
        expect(await overview()).toMatchObject({ canEdit: false, places: { length: 4 } })
    })
})

describe("imagem e destinos", () => {
    it("trocar o mapa do lugar vale para todos os pontos dele", async () => {
        const { places, entries, maps } = await buildRegion()
        const wide = await addMap({ width: 2000, height: 400, exposure: "players" })
        expect(await patchPlace(places.tavern, { map: imageOf(wide) }, 409)).toMatchObject({ code: "MAP_RESIZED" })
        await patchPlace(places.tavern, { map: { ...imageOf(wide), adjust: true } })
        const map = await mapOf(places.tavern)
        expect(map.image).toMatchObject({ width: 2000, height: 400 })
        expect(map.marks[0]!.points).toEqual([{ x: 600, y: 100 }])
        // A imagem dos jogadores era de outro enquadramento.
        expect((await overview()).places.find((place) => place.entryId === entries.tavern.id)).toMatchObject({ master: { playerImage: "none", map: { id: wide.mapId } } })
        expect(await patchPlace(places.tavern, { playerVersionId: maps.tavern.versionId }, 400)).toMatchObject({ code: "INVALID_REFERENCE" })
    })

    it("a versão coberta mantém as marcas no lugar", async () => {
        const { places, maps } = await buildRegion()
        const covered = await addMap({ mapId: maps.city.mapId, covers: maps.city.versionId, exposure: "players" })
        await patchPlace(places.city, { map: imageOf(covered) })
        expect((await mapOf(places.city)).marks[0]!.points).toEqual([{ x: 300, y: 200 }])
        expect((await overview()).places.find((place) => place.id === places.city)!.master!.playerImage).toBe("players")
    })

    it("não tira a imagem com itens marcados nem aceita mapa de outra campanha", async () => {
        const { places } = await buildRegion()
        expect(await patchPlace(places.city, { map: null }, 409)).toMatchObject({ code: "MAP_HAS_MARKS" })
        await patchPlace(places.cellar, { map: null })
        expect((await mapOf(places.cellar)).image).toBeNull()
        const foreign = await addMap({ campaignId: world.other })
        await patchPlace(places.cellar, { map: imageOf(foreign) }, 400)
    })

    it("entrada, cena e mapa removidos não derrubam o atlas", async () => {
        const { places, entries, maps } = await buildRegion()
        const { sceneId } = await read(atlas(`nodes/${places.cellar}/scenes`, "POST", { name: "Luta no porão", ...imageOf(maps.cellar) }, { rev: await revisionOf(places.cellar) }), 201)
        await Scenes.deleteOne({ _id: sceneId })
        await Maps.updateOne({ _id: maps.city.mapId }, { $set: { status: "archived" } })
        await read(journal(`entries/${entries.tavern.id}`, "DELETE", undefined, { rev: entries.tavern.revision }))
        const { places: list } = await overview()
        expect(list.find((place) => place.id === places.tavern)).toMatchObject({ title: "Estalagem Água Azul", master: { missing: true } })
        expect(list.find((place) => place.id === places.cellar)!.master!.scenes).toBe(0)
        expect(list.find((place) => place.id === places.city)!.master!.map).toMatchObject({ archived: true })
        expect((await card(entries.cellar.id)).master!.scenes).toEqual([])
        expect((await overview(U.A)).places.map((place) => place.parentId)).toEqual([null, places.region, places.city])
    })

    it("oferece o mapa que a entrada já cita", async () => {
        const map = await addMap({ name: "Planta da cripta" })
        const entry = await addLocation("Cripta", { details: { map: map.mapId } })
        const place = await addPlace({ entryId: entry.id })
        expect((await card(entry.id)).master!.suggestedMap).toEqual({ id: map.mapId, versionId: map.versionId, name: "Planta da cripta" })
        await patchPlace(place.id, { map: imageOf(map) })
        expect((await card(entry.id)).master!.suggestedMap).toBeNull()
    })
})

describe("marcas", () => {
    it("move, vincula, revela e apaga, com as coordenadas conferidas", async () => {
        const { places, entries } = await buildRegion()
        await addMark(places.region, { points: [{ x: 1000.5, y: 1 }] }, 400)
        const mark = await addMark(places.region, { label: "Ruína" })
        const edit = (rev: number, body: object, status = 200) => read(atlas(`marks/${mark.id}`, "PATCH", body, { rev }), status)
        await edit(1, { points: [{ x: 5, y: 900 }] }, 400)
        await edit(1, { points: [{ x: 5, y: 6 }], entryId: entries.cellar.id, visibility: party })
        await edit(1, { label: "Outra" }, 409)
        await edit(2, { entryId: null, label: "" }, 400)
        expect((await mapOf(places.region, U.A)).marks).toContainEqual(expect.objectContaining({ id: mark.id, title: "Porão das Pedras", points: [{ x: 5, y: 6 }] }))
        await read(atlas(`marks/${mark.id}`, "DELETE", undefined, { rev: 2 }))
        await read(atlas(`marks/${mark.id}`, "DELETE", undefined, { rev: 2 }))
        expect((await mapOf(places.region)).marks).toHaveLength(1)
        const foreign = await JournalEntries.create({ campaignId: world.other, kind: "location", draft: { title: "Outra" }, visibility: { mode: "party" as const, memberIds: [] }, revision: 1, createdBy: U.gm, updatedBy: U.gm, operation: op() })
        await addMark(places.region, { entryId: String(foreign._id) }, 400)
    })

    it("a auditoria registra só ids e ações", async () => {
        const { places } = await buildRegion()
        audit.mockClear()
        await addMark(places.region, { label: "Passagem secreta", points: [{ x: 612.25, y: 613.75 }] })
        const text = JSON.stringify(audit.mock.calls)
        expect(text).toContain("MarcaAtlas")
        for (const leak of ["Passagem", "612.25", "613.75"]) expect(text).not.toContain(leak)
    })
})

describe("cenas", () => {
    it("cria a cena privada uma vez e a mesa não muda", async () => {
        const { places, entries, maps } = await buildRegion()
        const before = (await CampaignModel.findById(world.id).lean())!.table
        const [rev, operation] = [await revisionOf(places.cellar), op()]
        publish.mockClear()
        const create = (seen = rev) => read(atlas(`nodes/${places.cellar}/scenes`, "POST", { name: "Luta no porão", ...imageOf(maps.cellar) }, { rev: seen, operation }), 201)
        const first = await create()
        // A resposta se perdeu: repetir devolve a mesma cena, que a tela abre.
        expect(first.sceneId).toBeTruthy()
        expect(await create()).toEqual(first)
        // O mesmo pedido, enviado depois que o cartão recarregou com a revisão nova.
        expect(await create(rev + 1)).toEqual(first)
        expect((await AtlasNodes.findById(places.cellar).lean())!.sceneIds).toEqual([first.sceneId])
        expect(await Scenes.countDocuments({ campaignId: world.id })).toBe(1)
        expect((await CampaignModel.findById(world.id).lean())!.table).toEqual(before)
        expect(publish.mock.calls.map(([, event]) => event)).not.toContain("campaigns.table.changed")
        expect((await card(entries.cellar.id)).master!.scenes).toEqual([expect.objectContaining({ name: "Luta no porão", from: "atlas" })])
        await patchPlace(places.cellar, { sceneIds: [] })
        expect((await card(entries.cellar.id)).master!.scenes).toEqual([])
        expect(await Scenes.countDocuments({ campaignId: world.id })).toBe(1)
    })

    it("se o lugar muda enquanto a cena é criada, nenhuma cena solta fica para trás", async () => {
        const { places, maps } = await buildRegion()
        const rev = await revisionOf(places.cellar)
        const save = Scenes.prototype.save
        const spy = vi.spyOn(Scenes.prototype, "save").mockImplementationOnce(async function (this: InstanceType<typeof Scenes>, options) {
            await AtlasNodes.updateOne({ _id: places.cellar }, { $inc: { revision: 1 } })
            return save.call(this, options)
        })
        const create = (revision: number, status: number) => read(atlas(`nodes/${places.cellar}/scenes`, "POST", { name: "Luta no porão", ...imageOf(maps.cellar) }, { rev: revision }), status)
        expect(await create(rev, 409)).toMatchObject({ code: "REVISION_CONFLICT" })
        spy.mockRestore()
        expect(await Scenes.countDocuments({ campaignId: world.id })).toBe(0)
        const { sceneId } = await create(rev + 1, 201)
        expect((await Scenes.find({ campaignId: world.id }).lean()).map((scene) => String(scene._id))).toEqual([sceneId])
        expect((await AtlasNodes.findById(places.cellar).lean())!.sceneIds).toEqual([sceneId])
    })

    it("recusa mapa sem calibração e cena de outra campanha", async () => {
        const { places } = await buildRegion()
        const raw = await addMap({ calibrated: false })
        const rev = await revisionOf(places.cellar)
        await read(atlas(`nodes/${places.cellar}/scenes`, "POST", { name: "Luta", ...imageOf(raw) }, { rev }), 400)
        await read(atlas(`nodes/${places.cellar}/scenes`, "POST", { sceneId: "f".repeat(24) }, { rev }), 400)
        expect(await revisionOf(places.cellar)).toBe(rev)
    })
})

describe("pessoas do lugar", () => {
    it("grava o papel na entrada do local, sem duplicar", async () => {
        const { entries } = await buildRegion()
        const npc = await addEntry({ title: "Urwin" })
        const link = (label: string, entryId = npc.id, status = 200) => read(atlas(`places/${entries.tavern.id}/people`, "POST", { entryId, label }), status)
        await link("Dono")
        await link("Dono")
        await link("Dono da estalagem")
        await link("Vizinho", entries.city.id, 400)
        expect((await card(entries.tavern.id)).npcs).toEqual([expect.objectContaining({ title: "Urwin", role: "Dono da estalagem" })])
        expect((await JournalEntries.findById(entries.tavern.id).lean())!.draft.relations).toHaveLength(1)
        // O NPC é só do mestre: o jogador não fica sabendo dele.
        expect((await card(entries.tavern.id, U.A)).npcs).toEqual([])
    })

    it("o papel não toca nos outros vínculos do par, e o papel antigo continua editável", async () => {
        const { entries } = await buildRegion()
        const npc = await addEntry({ title: "Urwin" })
        const relations = async () => (await JournalEntries.findById(entries.tavern.id).lean())!.draft.relations
        const set = (rows: object[]) => JournalEntries.updateOne({ _id: entries.tavern.id }, { $set: { "draft.relations": rows } })
        const link = (label: string) => read(atlas(`places/${entries.tavern.id}/people`, "POST", { entryId: npc.id, label }))
        const debt = { entryId: npc.id, label: "deve ouro a", type: "debt" }
        // Um vínculo escrito à mão, mesmo sem natureza, tem identidade e também não é o papel.
        const loose = { entryId: npc.id, id: "00000000-0000-4000-8000-000000000001", label: "desconfia de" }
        await set([debt, loose])
        await link("Guardião")
        await link("Guardião da ponte")
        expect(await relations()).toEqual([debt, loose, { entryId: npc.id, id: `papel-${npc.id}`, label: "Guardião da ponte" }])
        expect((await card(entries.tavern.id)).npcs).toEqual([expect.objectContaining({ role: "Guardião da ponte" })])
        // O gravado antes de o papel ter identidade.
        await set([{ entryId: npc.id, label: "Dono" }])
        await link("Dono da estalagem")
        expect(await relations()).toEqual([{ entryId: npc.id, label: "Dono da estalagem" }])
        // O papel que terminou fica na história, e o novo começa ao lado.
        const ended = { entryId: npc.id, id: `papel-${npc.id}`, label: "Dono", until: { kind: "play", playId: "p1", at: null, lineId: null } }
        await set([ended])
        await link("Hóspede")
        expect(await relations()).toEqual([ended, { entryId: npc.id, id: `papel-${npc.id}-2`, label: "Hóspede" }])
    })
})

describe("viagens", () => {
    it("percorrida e planejada ficam separadas, e um itinerário pode virar rota", async () => {
        const { entries, places } = await buildRegion()
        const planned = await addJourney({ kind: "planned", name: "Rumo ao castelo", stops: [stop(entries.city.id)] })
        expect((await mapOf(places.region)).routes).toHaveLength(1)
        await read(atlas(`journeys/${planned.id}`, "PATCH", { kind: "traveled" }))
        await read(atlas(`journeys/${planned.id}`, "PATCH", { kind: "planned" }), 409)
        expect((await overview()).journeys).toEqual([expect.objectContaining({ kind: "traveled", stops: [expect.objectContaining({ title: "Vallaki" })] })])
        await addJourney({ stops: [stop((await addEntry({ title: "Izek" })).id)] }, 400)
    })

    it("sugere os locais do que foi jogado e do que aconteceu, sem repetir o que já foi aceito ou dispensado", async () => {
        const { entries } = await buildRegion()
        const event = await addEntry({ kind: "event", title: "Chegada", body: `[Vallaki](${entryLink("location", entries.city.id)})` })
        await addEntry({ kind: "event", title: "Boato", body: `[Porão](${entryLink("location", entries.cellar.id)})` })
        await happen(event.id, event.revision)
        const [chapter, session, done, skipped] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
        const node = (id: string, kind: "chapter" | "session" | "scene", parentId: string | null, title: string, involved: string[] = []) => ({ type: "add" as const, id, kind, parentId, index: null, changes: { title, involved } })
        const scene = (id: string, title: string, involved: string[]) => node(id, "scene", session, title, involved)
        const content = applyPlan(EMPTY_PLAN, [node(chapter, "chapter", null, "Capítulo 1"), node(session, "session", chapter, "Sessão 1"), scene(done, "Jantar", [entries.tavern.id, event.id]), scene(skipped, "Porão", [entries.cellar.id])])
        await CampaignPlans.create({ campaignId: world.id, ...content, revision: 1, editedAt: new Date(), updatedBy: U.gm })
        const script = (version: number, place: string) => ({ _id: randomUUID(), campaignId: world.id, sessionId: session, version, kind: "play" as const, name: "", blocks: [], createdAt: version, scenes: [{ id: done, title: "Jantar", summary: "", involved: [place, event.id] }, { id: skipped, title: "Porão", summary: "", involved: [entries.cellar.id] }] })
        await sessionVersions().insertMany([script(1, entries.tavern.id), script(2, entries.region.id)])
        // A cena foi marcada com a versão 1; a 2 entrou em uso depois.
        const versions = [{ version: 1, at: 1, summary: "" }, { version: 2, at: 1500, summary: "" }]
        await plays().insertOne({ _id: randomUUID(), campaignId: world.id, sessionId: session, title: "Sessão 1", chapter: "", status: "closed", current: { sceneId: null, revision: 0 }, scenes: { [done]: { mark: "done", at: 1000, revision: 1 }, [skipped]: { mark: "skipped", at: 2000, revision: 1 } }, clues: {}, versions, recordings: [], operations: [], revision: 1, startedAt: 1, endedAt: 2, createdBy: U.gm })
        const suggestions = (journey = "") => read(atlas(`suggestions${journey && `?journey=${journey}`}`)) as Promise<AtlasSuggestionDto[]>
        const all = await suggestions()
        expect(all.map((item) => [item.source, item.title, item.reason])).toEqual([["play", "Estalagem Água Azul", "Jantar"], ["entry", "Vallaki", "Chegada"]])
        // Mudar o local da cena no plano, ou tirá-la dele, não reescreve o que foi jogado.
        const moved = applyPlan(content, [{ type: "update", id: done, changes: { title: "Outro jantar", involved: [entries.cellar.id] } }])
        for (const { nodes } of [moved, applyPlan(content, [{ type: "remove", id: done }])]) {
            await CampaignPlans.updateOne({ campaignId: world.id }, { $set: { nodes } })
            expect(await suggestions()).toEqual(all)
        }
        const journey = await addJourney({ stops: [{ ...stop(entries.tavern.id), source: { kind: "play", key: all[0]!.key } }], dismissed: [all[1]!.key] })
        expect(await suggestions(journey.id)).toEqual([])
    })
})
